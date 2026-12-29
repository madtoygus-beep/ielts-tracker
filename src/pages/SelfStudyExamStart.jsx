import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import SelfStudyMessage from '../components/selfStudy/SelfStudyMessage'
import { useSignedInUid } from '../hooks/useSignedInUid'
import { readingWriterId } from '../services/readingWriter'
import { EXAMS, examProblem } from '../services/selfStudyExams'

// Checks the connection and access first. Opening this page never uses the attempt.
function Prepare({ type, packageId, masterId }) {
  const { label, request } = EXAMS[type]
  const navigate = useNavigate()
  const [ready, setReady] = useState(null)
  const [error, setError] = useState(null)
  const [starting, setStarting] = useState(false)
  const [round, setRound] = useState(0)
  const exit = () => navigate('/self-study')

  useEffect(() => {
    let active = true
    request({ action: 'prepare', packageId, masterId }).then(data => {
      if (!active) return
      // Already started, perhaps because an earlier reply was lost.
      if (data.attemptId) navigate(`/self-study/${type}/${data.attemptId}`, { replace: true })
      else setReady(data)
    }).catch(err => { if (active) setError(err) })
    return () => { active = false }
  }, [type, request, packageId, masterId, round, navigate])

  const retry = () => { setError(null); setReady(null); setRound(value => value + 1) }
  const start = async () => {
    if (starting) return
    setStarting(true)
    try {
      const { attemptId } = await request({
        action: 'start', packageId, masterId, generation: ready.generation, writerId: await readingWriterId()
      })
      navigate(`/self-study/${type}/${attemptId}`, { replace: true })
    } catch (err) {
      setError(err)
      setStarting(false)
    }
  }

  if (error) return (
    <SelfStudyMessage title={`${label} could not be opened`} action="Check again" onAction={retry} onExit={exit}>
      <p role="alert">{examProblem(error, type)} If your exam already started, checking again will take you back to it.</p>
    </SelfStudyMessage>
  )
  if (!ready) return <SelfStudyMessage title="Checking your exam">Please wait a moment.</SelfStudyMessage>
  const minutes = Math.max(1, Math.round(ready.durationMs / 60000))
  return (
    <SelfStudyMessage title={ready.title || label} action={starting ? 'Starting…' : 'Start exam'} onAction={start} onExit={exit}>
      <ul className="list-disc pl-5 space-y-2">
        {type === 'speaking' ? <>
          <li>It takes up to {minutes} minutes and you have one attempt.</li>
          <li>You need a microphone and a quiet place. You test the microphone first; no question starts before that.</li>
          <li>Each question has its own timer. It keeps running if you close the page or lose your connection.</li>
          <li>Each answer is saved when you finish it and cannot be recorded again.</li>
          <li>You can listen to your recordings after you submit. No band is given.</li>
        </> : <>
        <li>You have {minutes} {minutes === 1 ? 'minute' : 'minutes'} and one attempt.</li>
        <li>The timer starts when you press Start exam. It keeps running if you close the page or lose your connection.</li>
        {type === 'listening' && <li>Use headphones or turn your sound on before you start. The recording opens with the exam.</li>}
        <li>{type === 'writing'
          ? 'Your text is saved as you work. When time ends, the saved text is submitted.'
          : 'Your answers are saved as you work. When time ends, the saved answers are scored.'}</li>
        {type === 'writing' && <li>After you submit, you can ask for one AI feedback report with an estimated band. It is not an official IELTS score.</li>}
        </>}
      </ul>
    </SelfStudyMessage>
  )
}

export default function SelfStudyExamStart({ type }) {
  const uid = useSignedInUid()
  const { packageId, masterId } = useParams()
  if (!uid) return <SelfStudyMessage title="Checking your account">Please wait a moment.</SelfStudyMessage>
  return <Prepare key={`${type}:${uid}:${packageId}:${masterId}`} type={type} packageId={packageId} masterId={masterId} />
}
