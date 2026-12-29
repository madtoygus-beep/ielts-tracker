import { useEffect, useState } from 'react'
import { EXAMS, EXAM_TYPES, describeResult } from '../../services/selfStudyExams'

const REASON_LIMIT = 500
const when = ms => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

function describe(attempt, type) {
  const { unscored } = EXAMS[type]
  if (attempt.status === 'active' && attempt.progress) return `In progress · ${attempt.progress.done} of ${attempt.progress.total} questions finished`
  if (attempt.status === 'active') return attempt.deadlineMs ? `In progress until ${when(attempt.deadlineMs)}` : 'In progress'
  if (attempt.status === 'expired') return `Time ended ${when(attempt.deadlineMs)}. It is ${unscored ? 'submitted' : 'scored'} when the learner opens it.`
  if (attempt.status === 'refunded') return `Returned ${when(attempt.refund.refundedAtMs)}${attempt.result ? ` · Earlier ${unscored ? 'submission' : 'score'} ${describeResult(type, attempt.result)}` : ''}`
  return `${describeResult(type, attempt.result)}${attempt.timedOut ? ' · Time ended' : ''}`
}

function problem(error) {
  const code = String(error?.code || '').replace('functions/', '')
  if (code === 'permission-denied') return 'This account cannot manage individual attempts.'
  if (code === 'unauthenticated') return 'Your session ended. Please sign in again.'
  if (code === 'failed-precondition') return 'This attempt changed. Refresh the list before trying again.'
  return 'Check your connection and try again.'
}

const lostAccess = error => /(permission-denied|unauthenticated)$/.test(String(error?.code || ''))

function ReturnForm({ type, request, attempt, onDone, onCancel, onLostAccess }) {
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const submit = async event => {
    event.preventDefault()
    if (saving || !reason.trim()) return
    setSaving(true)
    setError('')
    try {
      await request({ action: 'refund', attemptId: attempt.attemptId, reason: reason.trim() })
      onDone()
    } catch (err) {
      if (lostAccess(err)) return onLostAccess(err)
      // Safe to repeat: the server records one return per attempt.
      setError(`The return was not confirmed. ${problem(err)}`)
      setSaving(false)
    }
  }
  const id = `reason-${attempt.attemptId}`
  return (
    <form onSubmit={submit} className="mt-4 border-t border-gray-100 pt-4">
      <p className="text-sm text-gray-700 mb-3">
        {attempt.status === 'submitted'
          ? 'The learner can take this exam again from the start and can no longer review these answers. The ' + (type === 'speaking' ? 'number of recorded answers stays' : EXAMS[type].unscored ? 'word count and band stay' : 'score stays') + ' on record here.'
          : 'This stops the exam. The learner can take it again from the start, with blank answers and full time.'} This cannot be undone.
      </p>
      <label htmlFor={id} className="block text-sm font-medium text-gray-800 mb-1">Technical reason</label>
      <textarea id={id} value={reason} onChange={event => setReason(event.target.value)} maxLength={REASON_LIMIT} rows={2} required
        disabled={saving} className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm" />
      {error && <p role="alert" className="text-sm text-red-700 mt-2">{error}</p>}
      <div className="flex flex-wrap gap-3 mt-3">
        <button type="submit" disabled={saving || !reason.trim()}
          className="rounded-xl bg-purple-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {saving ? 'Returning…' : 'Return attempt'}
        </button>
        <button type="button" onClick={onCancel} disabled={saving}
          className="rounded-xl border border-gray-200 px-4 py-2 text-sm text-gray-700 disabled:opacity-50">Cancel</button>
      </div>
    </form>
  )
}

function AttemptList({ type }) {
  const { label, request } = EXAMS[type]
  const [state, setState] = useState({ round: -1, data: null, error: '' })
  const [round, setRound] = useState(0)
  const [search, setSearch] = useState('')
  const [openId, setOpenId] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    let active = true
    request({ action: 'attempts' })
      .then(data => { if (active) setState({ round, data, error: '' }) })
      .catch(err => {
        if (!active) return
        // Learner details must not outlive the permission to see them.
        if (lostAccess(err)) setMessage('')
        setState(previous => ({ round, data: lostAccess(err) ? null : previous.data, error: problem(err) }))
      })
    return () => { active = false }
  }, [request, round])

  const loading = state.round !== round
  const refresh = () => { setMessage(''); setOpenId(''); setRound(value => value + 1) }
  const words = search.trim().toLowerCase()
  const attempts = (state.data?.attempts || []).filter(({ learner, title }) =>
    `${learner.name} ${learner.email} ${title}`.toLowerCase().includes(words))

  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-4 mb-5">
        <label className="text-sm font-medium text-gray-800">
          Find an attempt
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Name, email or exam"
            className="block mt-1 w-72 max-w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm font-normal" />
        </label>
        <button type="button" onClick={refresh} disabled={loading}
          className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm text-gray-700 disabled:opacity-50">
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>
      {message && <p role="status" className="text-sm text-green-800 bg-green-50 border border-green-100 rounded-xl p-3 mb-4">{message}</p>}
      {state.error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-100 rounded-xl p-3 mb-4">Attempts could not be loaded. {state.error}</p>}
      {state.data?.limited && <p className="text-sm text-amber-800 mb-4">Only the most recent {label} attempts are shown.</p>}
      {state.data && attempts.length === 0 && (
        <p className="text-sm text-gray-600 bg-white border border-gray-200 rounded-2xl p-6">
          {words ? 'No attempt matches your search.' : `No individual ${label} attempts yet.`}
        </p>
      )}
      <ul className="space-y-3">
        {attempts.map(attempt => (
          <li key={attempt.attemptId} className="bg-white border border-gray-200 rounded-2xl p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="font-semibold text-gray-900 break-words">{attempt.learner.name || attempt.learner.email || 'Deleted learner'}</p>
                {attempt.learner.name && <p className="text-xs text-gray-500 break-all">{attempt.learner.email}</p>}
                <p className="text-sm text-gray-800 mt-2 break-words">{attempt.title || label}</p>
                <p className="text-sm text-gray-600 mt-1">{describe(attempt, type)}</p>
                {attempt.refund && <p className="text-sm text-gray-600 mt-1 break-words">Reason: {attempt.refund.reason}</p>}
                <p className="text-xs text-gray-500 mt-1">Started {when(attempt.startedAtMs)}</p>
              </div>
              {attempt.status !== 'refunded' && openId !== attempt.attemptId && (
                <button type="button" onClick={() => { setMessage(''); setOpenId(attempt.attemptId) }}
                  className="shrink-0 rounded-xl border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
                  Return attempt…
                </button>
              )}
            </div>
            {attempt.status !== 'refunded' && openId === attempt.attemptId && (
              <ReturnForm type={type} request={request} attempt={attempt} onCancel={() => setOpenId('')} onLostAccess={err => {
                setMessage('')
                setState({ round, data: null, error: problem(err) })
              }} onDone={() => {
                refresh()
                setMessage(`The attempt was returned to ${attempt.learner.name || attempt.learner.email || 'the learner'}.`)
              }} />
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

// Each module keeps its own list, so a busy one never pushes another out.
export default function SelfStudyAttempts() {
  const [type, setType] = useState(EXAM_TYPES[0])
  return (
    <>
      <div className="flex flex-wrap gap-2 mb-5" role="group" aria-label="Exam type">
        {EXAM_TYPES.map(item => (
          <button key={item} type="button" aria-pressed={type === item} onClick={() => setType(item)}
            className={`rounded-xl border px-4 py-2 text-sm font-medium ${type === item
              ? 'border-purple-300 bg-purple-50 text-purple-800' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}>
            {EXAMS[item].label}
          </button>
        ))}
      </div>
      <AttemptList key={type} type={type} />
    </>
  )
}
