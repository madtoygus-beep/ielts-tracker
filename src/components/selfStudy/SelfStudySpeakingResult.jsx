import { useEffect, useRef, useState } from 'react'
import { speakingRequest } from '../../services/selfStudyExams'

const length = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

// The learner's own recordings. Each one is fetched when asked for and lives only
// in this page: there is no link that could be shared or opened later.
function Recording({ attemptId, answer, name }) {
  const [url, setUrl] = useState('')
  const [state, setState] = useState('')
  const active = useRef(true)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  const load = async () => {
    setState('loading')
    try {
      const { audio, mimeType } = await speakingRequest({ action: 'audio', attemptId, questionId: answer.questionId })
      if (!active.current) return
      setUrl(URL.createObjectURL(new Blob([Uint8Array.from(atob(audio), c => c.charCodeAt(0))], { type: mimeType })))
      setState('')
    } catch { if (active.current) setState('failed') }
  }
  if (url) return <audio controls autoPlay src={url} aria-label={`Recording for ${name}`} className="w-full" />
  return <>
    <button type="button" onClick={load} disabled={state === 'loading'} aria-label={`Listen to ${name}`}
      className="min-h-11 rounded-xl border border-purple-200 bg-purple-50 px-4 py-2 text-sm font-semibold text-purple-800 hover:bg-purple-100 disabled:opacity-60">
      {state === 'loading' ? 'Loading…' : `Listen (${length(answer.duration)})`}
    </button>
    {state === 'failed' && <p role="alert" className="mt-2 text-sm text-red-700">The recording could not be loaded. Check your connection and try again.</p>}
  </>
}

export default function SelfStudySpeakingResult({ attempt, onExit }) {
  const { id, title, questions, answers } = attempt
  const recorded = answers.filter(answer => answer.duration > 0).length
  return (
    <main className="mx-auto max-w-3xl px-5 py-10 sm:px-6">
      <h1 className="text-2xl font-bold text-gray-900">Speaking submitted</h1>
      {title && <p className="mt-1 break-words text-sm text-gray-600">{title}</p>}
      <p className="mt-4 text-sm leading-6 text-gray-700">
        You recorded {recorded} of {questions.length} answers. You can listen to them below. Only you can hear them here, and no band is given for this Speaking.
      </p>
      <ol className="mt-6 space-y-4">
        {questions.map((question, index) => {
          const answer = answers.find(item => item.questionId === question.id)
          const name = `Part ${question.part}, question ${index + 1}`
          return (
            <li key={question.id} className="rounded-2xl border border-gray-200 bg-white p-5">
              <h2 className="text-sm font-semibold text-purple-800">Part {question.part} · {question.part === 2 ? 'Cue card' : `Question ${index + 1}`}</h2>
              <p className="mt-2 whitespace-pre-wrap break-words text-gray-900">{question.text}</p>
              <div className="mt-4">
                {answer?.duration > 0
                  ? <Recording attemptId={id} answer={answer} name={name} />
                  : <p className="text-sm text-gray-600">No answer was recorded.</p>}
                {answer?.interrupted && answer.duration > 0 && <p className="mt-2 text-sm text-amber-800">This recording was interrupted, so part of it may be missing.</p>}
              </div>
            </li>
          )
        })}
      </ol>
      <button type="button" onClick={onExit} className="mt-8 min-h-11 rounded-xl bg-purple-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-purple-800">Back to Self-Study</button>
    </main>
  )
}
