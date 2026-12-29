import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import SelfStudyMessage from '../components/selfStudy/SelfStudyMessage'
import SelfStudySpeakingResult from '../components/selfStudy/SelfStudySpeakingResult'
import SpeakingSession from '../components/speaking/SpeakingSession'
import { useExamConfirm } from '../hooks/useExamConfirm'
import { useSignedInUid } from '../hooks/useSignedInUid'
import { readingWriterId } from '../services/readingWriter'
import { examProblem, forgetSpeakingRecordings, speakingRequest } from '../services/selfStudyExams'
import { createSpeakingAdapter } from '../services/selfStudySpeakingAdapter'
import { outbox } from '../services/speakingAudio'

// A recording tells the server nothing until it ends, so ask now and then
// whether this tab still holds the exam.
const CHECK_MS = 15000

// The exam is being answered in another tab or device.
function Elsewhere({ uid, attempt, onTakeOver, onRefresh, onExit }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [kept, setKept] = useState(false)
  const { id, nextIndex, questions, current, writerEpoch } = attempt
  const [ask, confirmDialog] = useExamConfirm(`${writerEpoch}|${nextIndex}`)
  useEffect(() => {
    let active = true
    outbox(`${uid}:${id}:${nextIndex}`).then(saved => { if (active) setKept(Boolean(saved)) }, () => {})
    return () => { active = false }
  }, [uid, id, nextIndex])
  const run = async (task, message) => {
    setBusy(true)
    setError('')
    try { await task() } catch { setError(message) } finally { setBusy(false) }
  }
  const continueHere = async () => {
    if (busy || !await ask('Continue the exam here? The other tab or device will stop accepting answers, and a recording still in progress there may be lost.', 'Continue here')) return
    void run(onTakeOver, 'Could not continue here. Check your connection and try again.')
  }
  return (
    <SelfStudyMessage title="This exam is open in another tab or device" action="Continue here" onAction={continueHere} onExit={onExit}>
      {confirmDialog}
      <p>{nextIndex} of {questions.length} questions {questions.length === 1 ? 'is' : 'are'} finished.{' '}
        {current ? `Question ${nextIndex + 1} has started, and its timer keeps running.` : 'No question is running now.'}</p>
      {kept && <p className="mt-3">This device has an unsaved recording for question {nextIndex + 1}. If no other tab is recording it now, continue here to save it.</p>}
      <button type="button" disabled={busy} onClick={() => void run(onRefresh, 'Could not refresh. Check your connection.')}
        className="mt-4 min-h-11 rounded-xl border border-gray-300 bg-white px-4 py-2 font-medium text-gray-700 disabled:opacity-60">Refresh</button>
      {error && <p role="alert" className="mt-3 text-red-700">{error}</p>}
    </SelfStudyMessage>
  )
}

function Attempt({ uid, attemptId }) {
  const navigate = useNavigate()
  // round: each new view of the attempt gets a fresh recording screen.
  const [state, setState] = useState({ attempt: null, round: 0 })
  const show = attempt => setState(({ round }) => ({ attempt, round: round + 1 }))
  const [api] = useState(() => createSpeakingAdapter(attemptId, speakingRequest, { writerId: readingWriterId, onView: show }))
  const { attempt } = state
  const [error, setError] = useState(null)
  const [tries, setTries] = useState(0)
  const [ask, confirmDialog] = useExamConfirm(`${attempt?.status}|${state.round}`)
  const exit = () => navigate('/self-study')

  useEffect(() => { api.setShown(true); return () => api.setShown(false) }, [api])
  useEffect(() => {
    let active = true
    api.open().then(value => { if (active) show(value) }).catch(err => { if (active) setError(err) })
    return () => { active = false }
  }, [api, tries])
  const recording = attempt?.status === 'recording'
  const mine = recording && attempt.canWrite
  useEffect(() => {
    if (!recording) return
    // While another tab holds the exam, its progress is only read when this page is looked at.
    const look = () => { (mine ? api.check() : api.open().then(show)).catch(() => {}) }
    const wake = () => { if (document.visibilityState === 'visible') look() }
    const timer = mine && setInterval(look, CHECK_MS)
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
    }
  }, [api, recording, mine])
  const submitted = attempt?.status === 'submitted'
  const closed = submitted || attempt?.status === 'refunded'
  // Nothing more can be sent for this attempt: leave no copy of the voice on this device.
  useEffect(() => { if (closed) forgetSpeakingRecordings(uid, [attemptId]).catch(() => {}) }, [closed, uid, attemptId])

  if (!attempt && error) return (
    <SelfStudyMessage title="Speaking could not be opened" action="Try again" onExit={exit}
      onAction={() => { setError(null); setTries(value => value + 1) }}>
      <p role="alert">{examProblem(error, 'speaking')}</p>
    </SelfStudyMessage>
  )
  if (!attempt) return <SelfStudyMessage title="Opening your exam">Please wait a moment.</SelfStudyMessage>
  if (attempt.status === 'refunded') return (
    <SelfStudyMessage title="This attempt was cancelled" onExit={exit}>
      A technical problem was recorded and the attempt was given back to you. You can start again from Self-Study.
    </SelfStudyMessage>
  )
  if (submitted) return <div className="min-h-screen bg-[#faf9f6]"><SelfStudySpeakingResult attempt={attempt} onExit={exit} /></div>
  if (!mine) return <Elsewhere uid={uid} attempt={attempt} onExit={exit}
    onTakeOver={async () => show(await api.takeOver())} onRefresh={async () => show(await api.open())} />

  const leave = async () => {
    if (await ask('Leave Speaking? Your saved answers are kept and you can come back. The timer of a question you have started keeps running.', 'Leave', 'Stay')) exit()
  }
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-100 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <h1 className="min-w-0 break-words font-bold text-gray-900">{attempt.title || 'Speaking'}</h1>
          <button type="button" onClick={leave} className="min-h-11 shrink-0 rounded-xl bg-gray-100 px-4 py-2 text-sm text-gray-700 hover:bg-gray-200">Exit</button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <SpeakingSession key={state.round} taskId={attemptId} title={attempt.title} config={{ questions: attempt.questions }} mode="mock"
          api={api} teacherReview={false} onComplete={show} />
      </main>
      {confirmDialog}
    </div>
  )
}

export default function DoSelfStudySpeaking() {
  const uid = useSignedInUid()
  const { attemptId } = useParams()
  if (!uid) return <SelfStudyMessage title="Checking your account">Please wait a moment.</SelfStudyMessage>
  return <Attempt key={`${uid}:${attemptId}`} uid={uid} attemptId={attemptId} />
}
