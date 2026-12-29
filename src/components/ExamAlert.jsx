// A problem during a timed exam, shown without alert(): a browser message would
// stop the clock and the saving of answers until it is closed. It stays in view
// wherever the student has scrolled.
export default function ExamAlert({ message, onRetry, onClose }) {
  if (!message) return null
  return (
    <div role="alert" className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-2xl flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900 shadow-lg">
      <span className="min-w-0 flex-1 basis-60">{message}</span>
      {onRetry && <button type="button" onClick={onRetry}
        className="min-h-11 rounded-xl bg-purple-700 px-4 py-2 font-semibold text-white hover:bg-purple-800">Retry submission</button>}
      <button type="button" onClick={onClose}
        className="min-h-11 rounded-xl border border-amber-300 bg-white px-4 py-2 font-medium text-gray-700 hover:bg-gray-50">Close</button>
    </div>
  )
}
