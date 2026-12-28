export default function SelfStudyMessage({ title, children, action, onAction, onExit }) {
  return (
    <div className="min-h-screen bg-[#faf9f6] flex items-center justify-center px-4">
      <div className="bg-white border border-gray-100 rounded-2xl p-8 max-w-xl w-full shadow-sm">
        <h1 className="text-2xl font-bold text-gray-900 mb-3">{title}</h1>
        <div className="text-sm text-gray-600 leading-6 mb-6">{children}</div>
        <div className="flex flex-wrap gap-3">
          {action && <button type="button" onClick={onAction}
            className="bg-purple-700 text-white px-5 py-3 rounded-xl text-sm font-semibold hover:bg-purple-800">{action}</button>}
          {onExit && <button type="button" onClick={onExit}
            className="border border-gray-200 text-gray-700 px-5 py-3 rounded-xl text-sm font-medium hover:bg-gray-50">Back to Self-Study</button>}
        </div>
      </div>
    </div>
  )
}
