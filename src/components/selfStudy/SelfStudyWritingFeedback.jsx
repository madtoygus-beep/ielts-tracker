import { useCallback, useEffect, useRef, useState } from 'react'
import { AiWritingSavedReport } from '../AiWritingStudentPanel'
import { examProblem, requestWritingFeedback } from '../../services/selfStudyExams'

const CHECK_MS = 5000

// The AI report on one submitted Writing. Opening the page only reads it: a new
// report is made when the learner asks, and the server allows and counts it.
export default function SelfStudyWritingFeedback({ attemptId }) {
  const [feedback, setFeedback] = useState(null)
  const [error, setError] = useState(null)
  const [asking, setAsking] = useState(false)
  const mounted = useRef(false)

  const run = useCallback(async action => {
    try {
      const next = await requestWritingFeedback({ action, attemptId })
      if (!mounted.current) return
      setFeedback(next)
      setError(null)
    } catch (err) {
      if (mounted.current) setError(err)
      throw err
    }
  }, [attemptId])
  const check = useCallback(() => run('get').catch(() => {}), [run])

  useEffect(() => {
    mounted.current = true
    void check()
    return () => { mounted.current = false }
  }, [check])

  // Returned attempt or closed account: nothing is coming, so stop checking.
  const over = String(error?.code).endsWith('permission-denied')
  const preparing = feedback?.status === 'processing' && !over
  const waiting = preparing && !asking
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(check, CHECK_MS)
    return () => clearInterval(timer)
  }, [waiting, check])

  const ask = async () => {
    if (asking) return
    setAsking(true)
    // The reply may be lost after the report was made, so look before offering again.
    try { await run('request') } catch { await check() }
    if (mounted.current) setAsking(false)
  }

  if (feedback?.status === 'completed') return (
    <div className="mb-6">
      <AiWritingSavedReport aiResult={feedback} closing="This report is saved with your attempt. You can open it again at any time." />
    </div>
  )

  const working = asking || preparing
  let message
  if (working) message = 'Preparing your feedback. This can take up to two minutes. You can leave this page and come back later.'
  else if (!feedback || over) message = error ? '' : 'Checking your feedback…'
  else if (feedback.status === 'too_short') message = 'AI feedback needs at least 21 words in one task, so it is not available for this attempt.'
  else if (feedback.status === 'failed') message = feedback.canRequest
    ? 'The feedback could not be prepared. Your writing is saved. You can try once more.'
    : feedback.requestsLeft > 0
      ? 'The feedback could not be prepared and is not available right now. Your writing is saved. Please check again later.'
      : 'The feedback could not be prepared. Your writing is saved. Please contact Maxima support.'
  else message = feedback.canRequest
    ? 'Your text will be sent to an AI service, which estimates a band and suggests improvements. One report is included with this attempt.'
    : 'AI feedback is not available right now. Your writing is saved. Please check again later.'

  return (
    <section aria-label="AI Writing feedback" className="mb-6 rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 sm:p-5 text-left">
      <h2 className="text-lg font-bold text-gray-900">AI Writing Feedback</h2>
      <p className="mt-1 text-xs text-gray-600">An estimate for practice, not an official IELTS score.</p>
      {message && <p role="status" className="mt-3 text-sm leading-6 text-gray-700">{message}</p>}
      {error && !working && <p role="alert" className="mt-3 text-sm text-red-700">{examProblem(error, 'writing')}</p>}
      {!working && (feedback?.canRequest && !over
        ? <button type="button" onClick={ask} className="mt-4 rounded-xl bg-indigo-700 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-800">
            {feedback.status === 'failed' ? 'Try again' : 'Get AI feedback'}
          </button>
        : (error || (feedback && feedback.status !== 'too_short' && feedback.requestsLeft > 0)) &&
          <button type="button" onClick={check} className="mt-4 rounded-xl border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700">Check again</button>)}
    </section>
  )
}
