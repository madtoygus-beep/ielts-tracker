import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import ReadingExam from '../components/reading/ReadingExam'
import ReadingMessage from '../components/reading/ReadingMessage'
import { useIndividualReading } from '../hooks/useIndividualReading'
import { useSignedInUid } from '../hooks/useSignedInUid'
import { readingProblem } from '../services/selfStudyReadingApi'

const strong = 'rounded-xl bg-purple-700 px-4 py-2 font-semibold text-white disabled:opacity-60'
const quiet = 'rounded-xl border border-gray-300 bg-white px-4 py-2 font-medium text-gray-700'
const bar = 'w-full flex flex-wrap items-center gap-3 text-sm text-gray-800'

function Attempt({ uid, attemptId }) {
  const navigate = useNavigate()
  const { snapshot, openError, timeLeft, change, reopen, submit, takeOver, refresh, resolve } = useIndividualReading(uid, attemptId)
  const [showDevice, setShowDevice] = useState(false)
  const [submitFailed, setSubmitFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const exit = () => navigate('/self-study')

  if (!snapshot) return openError ? (
    <ReadingMessage title="Reading could not be opened" action="Try again" onAction={reopen} onExit={exit}>
      <p role="alert">{readingProblem(openError)}</p>
    </ReadingMessage>
  ) : <ReadingMessage title="Opening your exam">Please wait a moment.</ReadingMessage>

  const { server, local, error, finishing, needsReview, unsent, recoverable, editable } = snapshot
  if (server.status === 'refunded') return (
    <ReadingMessage title="This attempt was cancelled" onExit={exit}>
      A technical problem was recorded and the attempt was given back to you. You can start again from Self-Study.
    </ReadingMessage>
  )

  const active = server.status === 'active'
  const expired = active && timeLeft <= 0
  const readOnly = active && !expired && !server.canWrite
  const choosing = needsReview && !expired && !readOnly
  const comparing = choosing || (readOnly && unsent)
  const draft = (comparing ? (showDevice ? local : server.draft) : active && !readOnly ? local : null) || server.draft
  const conflict = String(error || '').endsWith('failed-precondition')
  const run = async (task, message) => {
    setBusy(true)
    setActionError('')
    try { await task() } catch { setActionError(message) } finally { setBusy(false) }
  }
  const send = async () => {
    setSubmitFailed(false)
    try { await submit() } catch { setSubmitFailed(true) }
  }

  let message = null
  if (readOnly) message = (
    <div role="status" className={bar}>
      <span>This exam is open in another tab or device. You are viewing {unsent && showDevice ? 'answers from this device that were not saved' : 'the saved answers'}.</span>
      {unsent && (
        <button type="button" className={quiet} onClick={() => setShowDevice(value => !value)}>
          {showDevice ? 'Show saved answers' : 'Show this device’s unsaved answers'}
        </button>
      )}
      <button type="button" disabled={busy} className={strong} onClick={() => {
        if (window.confirm('Continue the exam here? The other tab or device will stop accepting answers.')) {
          void run(takeOver, 'Could not continue here. Check your connection and try again.')
        }
      }}>Continue here</button>
      <button type="button" disabled={busy} className={quiet}
        onClick={() => void run(refresh, 'Could not refresh. Check your connection.')}>Refresh answers</button>
    </div>
  )
  else if (choosing) message = (
    <div role="alert" className={bar}>
      <span>{active
        ? 'This device has answers that differ from the saved ones. Compare them, then choose which to keep.'
        : 'Some answers on this device were not included in your score.'}
      {' '}Showing: <strong>{showDevice ? 'this device' : 'saved answers'}</strong>.</span>
      <button type="button" className={quiet} onClick={() => setShowDevice(value => !value)}>
        {showDevice ? 'Show saved answers' : 'Show this device'}
      </button>
      {active
        ? <button type="button" className={strong} onClick={() => { resolve(showDevice ? 'local' : 'server'); setShowDevice(false) }}>
            {showDevice ? 'Keep this device’s answers' : 'Keep saved answers'}
          </button>
        : <button type="button" className={strong} onClick={() => { resolve('server'); setShowDevice(false) }}>Remove from this device</button>}
    </div>
  )

  const banner = (message || actionError) && (
    <div className="bg-amber-50 border-b border-amber-100 px-5 md:px-8 py-4 space-y-2">
      {message}
      {actionError && <p role="alert" className="text-sm text-red-700">{actionError}</p>}
    </div>
  )
  const navNotice = <>
    {active && !expired && !readOnly && !choosing && (
      <p role="status" className={`text-xs ${unsent && error ? 'text-amber-800' : 'text-gray-500'}`}>
        {unsent ? (conflict ? 'Checking the latest saved answers…' : error ? `Not saved yet. ${readingProblem(error)}` : 'Saving…') : 'All answers saved'}
        {!recoverable && ' This browser cannot keep a backup copy, so stay on this page.'}
      </p>
    )}
  </>

  return (
    <ReadingExam
      reading={server.source}
      answers={draft.answers}
      setAnswers={value => change('answers', value)}
      flaggedQuestions={draft.flaggedQuestions}
      setFlaggedQuestions={value => change('flaggedQuestions', value)}
      studentNote={draft.studentNote}
      setStudentNote={value => change('studentNote', value)}
      highlights={draft.highlights}
      setHighlights={value => change('highlights', value)}
      timeLeft={timeLeft}
      submitted={!active}
      result={server.result}
      submitting={finishing || (expired && !error)}
      submitError={(submitFailed || expired) && error
        ? `${expired ? 'Your saved answers will be scored. ' : 'Submission unconfirmed. '}${readingProblem(error)}` : ''}
      onSubmit={send}
      onExit={exit}
      submitWarning="Submit this attempt? You cannot change your answers after submission."
      completedMessage={server.timedOut ? 'Time ended. Your last saved answers were scored. Review them below.' : ''}
      navNotice={navNotice}
      noteLimit={18000}
      banner={banner}
      locked={active && !editable}
    />
  )
}

export default function DoSelfStudyReading() {
  const uid = useSignedInUid()
  const { attemptId } = useParams()
  if (!uid) return <ReadingMessage title="Checking your account">Please wait a moment.</ReadingMessage>
  return <Attempt key={`${uid}:${attemptId}`} uid={uid} attemptId={attemptId} />
}
