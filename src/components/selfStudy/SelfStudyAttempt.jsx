import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import SelfStudyMessage from './SelfStudyMessage'
import { useExamConfirm } from '../../hooks/useExamConfirm'
import { useSelfStudyAttempt } from '../../hooks/useSelfStudyAttempt'
import { useSignedInUid } from '../../hooks/useSignedInUid'
import { EXAMS, examProblem } from '../../services/selfStudyExams'

const strong = 'rounded-xl bg-purple-700 px-4 py-2 font-semibold text-white disabled:opacity-60'
const quiet = 'rounded-xl border border-gray-300 bg-white px-4 py-2 font-medium text-gray-700'
const bar = 'w-full flex flex-wrap items-center gap-3 text-sm text-gray-800'

function Attempt({ type, uid, attemptId, Screen }) {
  const navigate = useNavigate()
  const { snapshot, openError, timeLeft, change, reopen, submit, takeOver, refresh, resolve } = useSelfStudyAttempt(type, uid, attemptId)
  const [showDevice, setShowDevice] = useState(false)
  const [submitFailed, setSubmitFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [ask, confirmDialog] = useExamConfirm(`${snapshot?.server.status}|${snapshot?.server.canWrite}|${timeLeft <= 0}`)
  const exit = () => navigate('/self-study')

  if (!snapshot) return openError ? (
    <SelfStudyMessage title={`${EXAMS[type].label} could not be opened`} action="Try again" onAction={reopen} onExit={exit}>
      <p role="alert">{examProblem(openError, type)}</p>
    </SelfStudyMessage>
  ) : <SelfStudyMessage title="Opening your exam">Please wait a moment.</SelfStudyMessage>

  const { server, local, error, finishing, needsReview, unsent, recoverable, editable } = snapshot
  if (server.status === 'refunded') return (
    <SelfStudyMessage title="This attempt was cancelled" onExit={exit}>
      A technical problem was recorded and the attempt was given back to you. You can start again from Self-Study.
    </SelfStudyMessage>
  )

  const { unscored } = EXAMS[type]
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
      <button type="button" disabled={busy} className={strong} onClick={async () => {
        if (await ask('Continue the exam here? The other tab or device will stop accepting answers.', 'Continue here')) {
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
        : unscored ? 'Some text on this device was not part of your submission.'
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
      {confirmDialog}
      {message}
      {actionError && <p role="alert" className="text-sm text-red-700">{actionError}</p>}
    </div>
  )
  const navNotice = <>
    {active && !expired && !readOnly && !choosing && (
      <p role="status" className={`text-xs ${unsent && error ? 'text-amber-800' : 'text-gray-500'}`}>
        {unsent ? (conflict ? 'Checking the latest saved answers…' : error ? `Not saved yet. ${examProblem(error, type)}` : 'Saving…') : 'All answers saved'}
        {!recoverable && ' This browser cannot keep a backup copy, so stay on this page.'}
      </p>
    )}
  </>

  const submitting = finishing || (expired && !error)
  const submitError = (submitFailed || expired) && error
    ? `${expired ? (unscored ? 'Your saved text will be submitted. ' : 'Your saved answers will be scored. ') : 'Submission unconfirmed. '}${examProblem(error, type)}` : ''

  return (
    <Screen
      attemptId={attemptId}
      source={server.source}
      draft={draft}
      change={change}
      submitError={submitError}
      // For the screens that do not show submission problems themselves.
      submitStatus={active && (submitError || (expired && submitting)) && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-amber-900">
          <span>{submitting ? 'Time is up. Submitting answers…'
            : <>{expired ? 'Time is up. Answers are locked.' : 'The timer is still running.'} {submitError}</>}</span>
          {!submitting && <button type="button" onClick={send} className={strong}>Retry submission</button>}
        </div>
      )}
      navNotice={navNotice}
      exam={{
        timeLeft, submitted: !active, showingDevice: comparing && showDevice, result: server.result, submitting, onSubmit: send, onExit: exit, banner,
        locked: active && !editable,
        completedMessage: !server.timedOut ? '' : unscored
          ? 'Time ended. Your last saved text was submitted.' : 'Time ended. Your last saved answers were scored. Review them below.'
      }}
    />
  )
}

// One attempt of one module. Screen draws the exam the school also uses.
export default function SelfStudyAttempt({ type, Screen }) {
  const uid = useSignedInUid()
  const { attemptId } = useParams()
  if (!uid) return <SelfStudyMessage title="Checking your account">Please wait a moment.</SelfStudyMessage>
  return <Attempt key={`${type}:${uid}:${attemptId}`} type={type} uid={uid} attemptId={attemptId} Screen={Screen} />
}
