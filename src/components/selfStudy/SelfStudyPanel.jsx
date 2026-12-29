import { useNavigate } from 'react-router-dom'
import { objectiveAccuracy } from '../../services/ieltsObjectiveScoring'
import { EXAMS, describeResult } from '../../services/selfStudyExams'

const minutes = ms => {
  const count = Math.max(1, Math.round(ms / 60000))
  return `${count} ${count === 1 ? 'minute' : 'minutes'}`
}
const day = ms => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

function describe(attempt) {
  if (attempt.status === 'active' && attempt.progress) return `In progress. ${attempt.progress.done} of ${attempt.progress.total} questions finished.`
  if (attempt.status === 'active') return attempt.deadlineMs ? 'In progress. The timer is running.' : 'In progress. Continue with the next question.'
  if (attempt.status === 'expired') return EXAMS[attempt.type].unscored
    ? 'Time ended. Open it to see your submission.' : 'Time ended. Open it to see your score.'
  if (attempt.status === 'refunded') return 'Cancelled for a technical problem. This attempt was given back to you.'
  const { correct, total } = attempt.result || {}
  const accuracy = EXAMS[attempt.type].unscored ? null : objectiveAccuracy(correct, total)
  return `${describeResult(attempt.type, attempt.result)}${accuracy === null ? '' : ` · ${accuracy}%`}${attempt.timedOut ? ' · Time ended' : ''}`
}

export default function SelfStudyPanel({ overview, name }) {
  const navigate = useNavigate()
  const { available, attempts, failed } = overview
  const open = attempts.filter(a => a.status === 'active' || a.status === 'expired')
  const past = attempts.filter(a => a.status !== 'active' && a.status !== 'expired')
  const card = 'flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white border border-gray-200 rounded-2xl p-5'
  const button = 'rounded-xl px-5 py-2.5 text-sm font-semibold shrink-0'
  const row = (attempt, label, style) => (
    <li key={attempt.attemptId} className={card}>
      <div className="min-w-0">
        <p className="font-semibold text-gray-900 break-words">{attempt.title || EXAMS[attempt.type].label}</p>
        <p className="text-sm text-gray-600 mt-1">{EXAMS[attempt.type].label} · {describe(attempt)}</p>
        <p className="text-xs text-gray-500 mt-1">Started {day(attempt.startedAtMs)}</p>
      </div>
      {label && <button type="button" onClick={() => navigate(`/self-study/${attempt.type}/${attempt.attemptId}`)}
        className={`${button} ${style}`}>{label}</button>}
    </li>
  )
  const section = (title, children) => (
    <section className="mb-10">
      <h3 className="font-semibold text-gray-800 mb-3">{title}</h3>
      <ul className="space-y-3">{children}</ul>
    </section>
  )

  return (
    <main className="max-w-3xl mx-auto px-5 sm:px-6 py-10">
      <h2 className="text-2xl font-bold tracking-tight text-gray-900 mb-8">Practice for {name}</h2>
      {failed.length > 0 && (
        <p role="alert" className="text-sm text-amber-800 mb-6">
          {failed.map(type => EXAMS[type].label).join(' and ')} could not be checked, so an exam may be missing here.{' '}
          <button type="button" onClick={overview.retry} className="font-semibold underline">Check again</button>
        </p>
      )}
      {open.length > 0 && section('Continue', open.map(a =>
        row(a, a.status === 'active' ? 'Continue' : EXAMS[a.type].unscored ? 'Open' : 'See score', 'bg-purple-700 text-white hover:bg-purple-800')))}
      {available.length > 0 && section('Ready to start', available.map(item => (
        <li key={item.masterId} className={card}>
          <div className="min-w-0">
            <p className="font-semibold text-gray-900 break-words">{item.title || EXAMS[item.type].label}</p>
            <p className="text-sm text-gray-600 mt-1">{EXAMS[item.type].label} · {item.type === 'speaking' && 'up to '}{minutes(item.durationMs)} · 1 attempt</p>
          </div>
          <button type="button" className={`${button} bg-purple-700 text-white hover:bg-purple-800`}
            onClick={() => navigate(`/self-study/${item.type}/start/${encodeURIComponent(item.packageId)}/${encodeURIComponent(item.masterId)}`)}>
            View exam
          </button>
        </li>
      )))}
      {past.length > 0 && section('Past exams', past.map(a =>
        row(a, a.status !== 'submitted' ? '' : EXAMS[a.type].unscored ? 'Open' : 'Review answers', 'border border-gray-200 text-gray-700 hover:bg-gray-50')))}
    </main>
  )
}
