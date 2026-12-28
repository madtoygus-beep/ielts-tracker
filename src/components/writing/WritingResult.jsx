import { countWords, writingTasks } from './writingTasks'

// A submitted Writing with the learner's own text. A teacher's review, when
// there is one, adds bands and comments. children: AI feedback.
export default function WritingResult({ writing, task1Answer, task2Answer, review = null, intro, notice, banner, onExit, children }) {
  const { hasTask1, hasTask2, isFullWriting } = writingTasks(writing)

  return (
    <div className="min-h-screen bg-[#faf9f6]">
      <nav className="flex justify-between items-center px-8 py-4 bg-white border-b border-gray-100">
        <img src="/1.png" alt="Maxima" className="h-14 object-contain" />

        <button
          onClick={onExit}
          className="text-sm text-gray-400 hover:text-gray-600"
        >
          ← Back to dashboard
        </button>
      </nav>
      {banner}

      <div className="max-w-3xl mx-auto px-6 py-16">
        <div className="bg-white border border-gray-100 rounded-2xl p-8 text-center">
          <div className="text-4xl mb-4">{review ? '📝' : '✅'}</div>

          <h1 className="text-2xl font-bold text-gray-900 mb-2">
            {review ? 'Writing Reviewed' : 'Writing Submitted'}
          </h1>

          <p className="text-gray-500 text-sm mb-6">
            {intro}
          </p>

          {notice}

          {review ? (
            <div className={`grid grid-cols-1 ${isFullWriting ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-3 mb-6`}>
              {hasTask1 && (
                <div className="bg-purple-50 rounded-xl p-4">
                  <p className="text-xs text-gray-500 mb-1">Task 1 Band</p>
                  <p className="text-2xl font-bold text-purple-600">
                    {review.task1Band || '-'}
                  </p>
                </div>
              )}

              {hasTask2 && (
                <div className="bg-indigo-50 rounded-xl p-4">
                  <p className="text-xs text-gray-500 mb-1">Task 2 Band</p>
                  <p className="text-2xl font-bold text-indigo-600">
                    {review.task2Band || '-'}
                  </p>
                </div>
              )}

              <div className="bg-green-50 rounded-xl p-4">
                <p className="text-xs text-gray-500 mb-1">Overall Band</p>
                <p className="text-2xl font-bold text-green-600">
                  {review.overall || '-'}
                </p>
              </div>
            </div>
          ) : (
            <div className={`grid ${isFullWriting ? 'grid-cols-2' : 'grid-cols-1'} gap-3 mb-6`}>
              {hasTask1 && (
                <div className="bg-gray-50 rounded-xl p-4">
                  <p className="text-xs text-gray-400 mb-1">Task 1 words</p>
                  <p className="text-xl font-bold text-purple-600">
                    {countWords(task1Answer)}
                  </p>
                </div>
              )}

              {hasTask2 && (
                <div className="bg-gray-50 rounded-xl p-4">
                  <p className="text-xs text-gray-400 mb-1">Task 2 words</p>
                  <p className="text-xl font-bold text-purple-600">
                    {countWords(task2Answer)}
                  </p>
                </div>
              )}
            </div>
          )}

          {children}

          <div className={`grid grid-cols-1 ${isFullWriting ? 'lg:grid-cols-2' : ''} gap-4 mb-6 text-left`}>
            {hasTask1 && (
              <div className="border border-gray-100 rounded-xl p-4">
                <div className="flex items-center justify-between gap-3 mb-2">
                  <p className="font-semibold text-gray-800">Task 1</p>
                  <span className="text-xs text-gray-400">{countWords(task1Answer)} words</span>
                </div>
                <div className="bg-gray-50 rounded-lg p-3 text-sm text-gray-700 whitespace-pre-wrap max-h-56 overflow-y-auto">
                  {task1Answer || 'No Task 1 answer submitted.'}
                </div>
                {review && (
                  <div className="bg-green-50 rounded-lg p-3 mt-3">
                    <p className="text-xs font-semibold text-green-700 mb-1">Teacher feedback</p>
                    <p className="text-sm text-green-900 whitespace-pre-wrap">
                      {review.task1Feedback || 'No feedback.'}
                    </p>
                  </div>
                )}
              </div>
            )}

            {hasTask2 && (
              <div className="border border-gray-100 rounded-xl p-4">
                <div className="flex items-center justify-between gap-3 mb-2">
                  <p className="font-semibold text-gray-800">Task 2</p>
                  <span className="text-xs text-gray-400">{countWords(task2Answer)} words</span>
                </div>
                <div className="bg-gray-50 rounded-lg p-3 text-sm text-gray-700 whitespace-pre-wrap max-h-56 overflow-y-auto">
                  {task2Answer || 'No Task 2 answer submitted.'}
                </div>
                {review && (
                  <div className="bg-green-50 rounded-lg p-3 mt-3">
                    <p className="text-xs font-semibold text-green-700 mb-1">Teacher feedback</p>
                    <p className="text-sm text-green-900 whitespace-pre-wrap">
                      {review.task2Feedback || 'No feedback.'}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {review && (
            <div className="bg-purple-50 rounded-xl p-4 mb-6 text-left">
              <p className="text-xs font-semibold text-purple-700 mb-1">General Feedback</p>
              <p className="text-sm text-purple-900 whitespace-pre-wrap">
                {review.generalFeedback || 'No general feedback.'}
              </p>
            </div>
          )}

          <button
            onClick={onExit}
            className="bg-purple-600 text-white rounded-xl px-6 py-3 text-sm font-medium"
          >
            Back to dashboard
          </button>
        </div>
      </div>
    </div>
  )
}
