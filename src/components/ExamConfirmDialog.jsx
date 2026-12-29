import { useEffect, useRef } from 'react'
import { useEscapeDismiss } from '../hooks/useEscapeDismiss'

export default function ExamConfirmDialog({ question, time, answer }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    // Closing it before it is removed gives the focus back to the exam.
    return () => dialog.close()
  }, [])
  useEscapeDismiss(() => { answer(false); return true }, 1000)
  return (
    <dialog ref={ref} aria-labelledby="exam-confirm-text"
      onCancel={event => { event.preventDefault(); answer(false) }}
      className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-2xl border border-purple-100 bg-white p-5 text-left shadow-xl backdrop:bg-black/30">
      <p id="exam-confirm-text" className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap text-sm leading-6 text-gray-800">{question.text}</p>
      {time && <p className="mt-3 text-sm text-gray-600">Time left: <strong className="font-mono">{time}</strong>. The timer is still running.</p>}
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" onClick={() => answer(true)}
          className="min-h-11 rounded-xl bg-purple-700 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-800">{question.yes}</button>
        <button type="button" onClick={() => answer(false)}
          className="min-h-11 rounded-xl border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">{question.no}</button>
      </div>
    </dialog>
  )
}
