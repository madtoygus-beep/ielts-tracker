import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import ExamConfirmDialog from '../components/ExamConfirmDialog'

// Asks a question during a timed exam. A browser confirm() stops the whole page:
// the clock stands still and the last answers are not saved, while the server's
// time runs on. When `scope` changes (time is up, submitting, another section)
// the question no longer applies: it closes and counts as "no".
export function useExamConfirm(scope, time = '') {
  const [question, setQuestion] = useState(null)
  const waiting = useRef(null)
  const answer = useCallback(value => {
    const resolve = waiting.current
    waiting.current = null
    setQuestion(null)
    resolve?.(value)
  }, [])
  useLayoutEffect(() => () => answer(false), [scope, answer])
  const ask = useCallback((text, yes = 'Yes', no = 'Cancel') => new Promise(resolve => {
    waiting.current?.(false)
    waiting.current = resolve
    setQuestion({ text, yes, no })
  }), [])
  return [ask, question && <ExamConfirmDialog key={question.text} question={question} time={time} answer={answer} />]
}
