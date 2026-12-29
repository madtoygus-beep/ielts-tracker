import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import SelfStudyMessage from '../components/selfStudy/SelfStudyMessage'
import SelfStudySpeakingResult from '../components/selfStudy/SelfStudySpeakingResult'
import SpeakingSession from '../components/speaking/SpeakingSession'
import { useExamConfirm } from '../hooks/useExamConfirm'
import { useSignedInUid } from '../hooks/useSignedInUid'
import { examProblem, forgetSpeakingRecordings, speakingRequest } from '../services/selfStudyExams'
import { createSpeakingAdapter } from '../services/selfStudySpeakingAdapter'

function Attempt({ uid, attemptId }) {
  const navigate = useNavigate()
  const [api] = useState(() => createSpeakingAdapter(attemptId, speakingRequest))
  const [attempt, setAttempt] = useState(null)
  const [error, setError] = useState(null)
  const [round, setRound] = useState(0)
  const [ask, confirmDialog] = useExamConfirm(attempt?.status)
  const exit = () => navigate('/self-study')

  useEffect(() => { api.setShown(true); return () => api.setShown(false) }, [api])
  useEffect(() => {
    let active = true
    api('start').then(value => { if (active) setAttempt(value) }).catch(err => { if (active) setError(err) })
    return () => { active = false }
  }, [api, round])
  const submitted = attempt?.status === 'submitted'
  const closed = submitted || attempt?.status === 'refunded'
  const reached = attempt?.nextIndex
  // Nothing more can be sent for this attempt: leave no copy of the voice on this device.
  useEffect(() => { if (closed) forgetSpeakingRecordings(uid, attemptId, reached + 1) }, [closed, uid, attemptId, reached])

  if (error) return (
    <SelfStudyMessage title="Speaking could not be opened" action="Try again" onExit={exit}
      onAction={() => { setError(null); setRound(value => value + 1) }}>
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
        <SpeakingSession taskId={attemptId} title={attempt.title} config={{ questions: attempt.questions }} mode="mock"
          api={api} teacherReview={false} onComplete={setAttempt} />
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
