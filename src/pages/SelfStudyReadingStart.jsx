import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import ReadingMessage from '../components/reading/ReadingMessage'
import { useSignedInUid } from '../hooks/useSignedInUid'
import { readingWriterId } from '../services/readingWriter'
import { readingProblem, selfStudyReading } from '../services/selfStudyReadingApi'

// Checks the connection and access first. Opening this page never uses the attempt.
function Prepare({ packageId, masterId }) {
  const navigate = useNavigate()
  const [ready, setReady] = useState(null)
  const [error, setError] = useState(null)
  const [starting, setStarting] = useState(false)
  const [round, setRound] = useState(0)
  const exit = () => navigate('/self-study')

  useEffect(() => {
    let active = true
    selfStudyReading({ action: 'prepare', packageId, masterId }).then(data => {
      if (!active) return
      // Already started, perhaps because an earlier reply was lost.
      if (data.attemptId) navigate(`/self-study/reading/${data.attemptId}`, { replace: true })
      else setReady(data)
    }).catch(err => { if (active) setError(err) })
    return () => { active = false }
  }, [packageId, masterId, round, navigate])

  const retry = () => { setError(null); setReady(null); setRound(value => value + 1) }
  const start = async () => {
    if (starting) return
    setStarting(true)
    try {
      const { attemptId } = await selfStudyReading({
        action: 'start', packageId, masterId, generation: ready.generation, writerId: await readingWriterId()
      })
      navigate(`/self-study/reading/${attemptId}`, { replace: true })
    } catch (err) {
      setError(err)
      setStarting(false)
    }
  }

  if (error) return (
    <ReadingMessage title="Reading could not be opened" action="Check again" onAction={retry} onExit={exit}>
      <p role="alert">{readingProblem(error)} If your exam already started, checking again will take you back to it.</p>
    </ReadingMessage>
  )
  if (!ready) return <ReadingMessage title="Checking your exam">Please wait a moment.</ReadingMessage>
  const minutes = Math.max(1, Math.round(ready.durationMs / 60000))
  return (
    <ReadingMessage title={ready.title || 'Reading'} action={starting ? 'Starting…' : 'Start exam'} onAction={start} onExit={exit}>
      <ul className="list-disc pl-5 space-y-2">
        <li>You have {minutes} {minutes === 1 ? 'minute' : 'minutes'} and one attempt.</li>
        <li>The timer starts when you press Start exam. It keeps running if you close the page or lose your connection.</li>
        <li>Your answers are saved as you work. When time ends, the saved answers are scored.</li>
      </ul>
    </ReadingMessage>
  )
}

export default function SelfStudyReadingStart() {
  const uid = useSignedInUid()
  const { packageId, masterId } = useParams()
  if (!uid) return <ReadingMessage title="Checking your account">Please wait a moment.</ReadingMessage>
  return <Prepare key={`${uid}:${packageId}:${masterId}`} packageId={packageId} masterId={masterId} />
}
