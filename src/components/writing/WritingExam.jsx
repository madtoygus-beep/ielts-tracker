import { useState } from 'react'
import KeyboardTimer from '../KeyboardTimer'
import { useEscapeDismiss } from '../../hooks/useEscapeDismiss'
import { countWords, formatTime, writingTasks } from './writingTasks'

// The Writing exam on screen, for school and individual learners. The page that
// uses it loads the tasks, keeps the draft and the clock, and submits.
export default function WritingExam({
  writing, timeLeft, task1Answer, task2Answer, setTask1Answer, setTask2Answer, currentTask, setCurrentTask,
  locked, submitting, headerStatus, notices, actions, answerLimits = {}
}) {
  const [imageZoomOpen, setImageZoomOpen] = useState(false)
  const { hasTask1, hasTask2, isFullWriting } = writingTasks(writing)
  const activeTaskLabel = hasTask1 && !hasTask2
    ? 'Task 1'
    : hasTask2 && !hasTask1
      ? 'Task 2'
      : `Task ${currentTask}`

  useEscapeDismiss(() => {
    if (!imageZoomOpen) return false
    setImageZoomOpen(false)
    return true
  })

  const task1Words = countWords(task1Answer)
  const task2Words = countWords(task2Answer)

  return (
    <div className="min-h-screen bg-[#faf9f6] flex flex-col">
      <nav className="flex flex-wrap justify-between items-center gap-2 px-3 sm:px-8 py-3 sm:py-4 bg-white border-b border-gray-100 sm:sticky sm:top-0 z-20">
        <img src="/1.png" alt="Maxima" className="h-10 object-contain" />

        <div className="flex min-w-0 items-center gap-2 sm:gap-4">
          <span className="hidden lg:block max-w-64 truncate text-sm font-medium text-gray-700 uppercase tracking-wide">
            {writing.title}
          </span>

          {headerStatus}

          <div
            className={`font-mono text-lg font-bold px-4 py-1.5 rounded-xl ${
              timeLeft <= 60
                ? 'bg-red-50 text-red-600'
                : timeLeft <= 300
                  ? 'bg-amber-50 text-amber-600'
                  : 'bg-green-50 text-green-600'
            }`}
          >
            ⏱ {formatTime(timeLeft)}
          </div>
        </div>
      </nav>
      {/* On a phone this header scrolls away with the page. */}
      <KeyboardTimer time={formatTime(timeLeft)} urgent={timeLeft <= 60} />

      {notices}

      {isFullWriting ? (
        <div className="flex border-b border-gray-100 bg-white sm:sticky sm:top-[73px] z-10">
          <button
            onClick={() => setCurrentTask(1)}
            className={`flex-1 py-4 text-sm font-semibold ${
              currentTask === 1
                ? 'text-purple-600 border-b-2 border-purple-600'
                : 'text-gray-400'
            }`}
          >
            Task 1
            <span className="ml-2 text-xs font-normal">
              {task1Words} words
            </span>
          </button>

          <button
            onClick={() => setCurrentTask(2)}
            className={`flex-1 py-4 text-sm font-semibold ${
              currentTask === 2
                ? 'text-purple-600 border-b-2 border-purple-600'
                : 'text-gray-400'
            }`}
          >
            Task 2
            <span className="ml-2 text-xs font-normal">
              {task2Words} words
            </span>
          </button>
        </div>
      ) : (
        <div className="border-b border-gray-100 bg-white sm:sticky sm:top-[73px] z-10 px-4 sm:px-8 py-3">
          <span className="inline-flex items-center gap-2 text-sm font-semibold text-purple-600 bg-purple-50 px-4 py-2 rounded-xl">
            {activeTaskLabel} only · {hasTask1 ? task1Words : task2Words} words
          </span>
        </div>
      )}

      {hasTask1 && currentTask === 1 && (
        <div className="grid min-w-0 grid-cols-1 lg:grid-cols-2 flex-1 lg:overflow-hidden">
          <div className="min-w-0 p-4 sm:p-6 lg:p-8 lg:overflow-y-auto lg:border-r border-gray-100">
            <div className="min-w-0 rounded-2xl border border-gray-100 bg-white p-4 sm:p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-bold text-gray-900">
                  {writing.task1?.title || 'Writing Task 1'}
                </h2>

                <span className="text-xs bg-purple-50 text-purple-600 px-3 py-1 rounded-full">
                  Suggested 20 min
                </span>
              </div>

              <p className="text-sm text-gray-700 leading-7 whitespace-pre-wrap mb-6">
                {writing.task1?.prompt}
              </p>

              {writing.task1?.image && (
                <div>
                  <button
                    type="button"
                    onClick={() => setImageZoomOpen(true)}
                    className="group w-full block"
                  >
                    <img
                      src={writing.task1.image}
                      alt="Writing Task 1"
                      className="w-full max-h-[600px] object-contain bg-gray-50 rounded-xl border border-gray-100 cursor-zoom-in transition-all group-hover:border-purple-300"
                    />
                  </button>

                  <div className="flex items-center justify-between mt-3">
                    <p className="text-xs text-gray-400">
                      Click the image to enlarge.
                    </p>

                    <button
                      type="button"
                      onClick={() => setImageZoomOpen(true)}
                      className="text-xs bg-purple-50 text-purple-600 px-3 py-2 rounded-xl hover:bg-purple-100"
                    >
                      🔍 Open full size
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="min-w-0 p-4 sm:p-6 lg:p-8 lg:overflow-y-auto">
            <div className="min-w-0 rounded-2xl border border-gray-100 bg-white p-4 sm:p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-semibold text-gray-800">
                  Your Task 1 Answer
                </h3>

                <span
                  className={`text-xs px-3 py-1 rounded-full ${
                    task1Words >= 150
                      ? 'bg-green-50 text-green-600'
                      : 'bg-amber-50 text-amber-600'
                  }`}
                >
                  {task1Words} / 150+ words
                </span>
              </div>

              <textarea
                value={task1Answer}
                disabled={locked}
                onChange={e => setTask1Answer(e.target.value)}
                maxLength={answerLimits.task1}
                placeholder="Write your Task 1 response here..."
                className="w-full min-h-[360px] sm:min-h-[520px] border border-gray-200 rounded-xl px-4 py-4 text-sm exam-answer leading-7 outline-none focus:border-purple-400 resize-y"
              />

              {hasTask2 ? (
                <button type="button" onClick={() => setCurrentTask(2)} disabled={submitting}
                  className="mt-5 w-full rounded-xl bg-purple-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-purple-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Next → Task 2
                </button>
              ) : (
                actions
              )}
            </div>
          </div>
        </div>
      )}

      {hasTask2 && currentTask === 2 && (
        <div className="grid min-w-0 grid-cols-1 lg:grid-cols-2 flex-1 lg:overflow-hidden">
          <div className="min-w-0 p-4 sm:p-6 lg:p-8 lg:overflow-y-auto lg:border-r border-gray-100">
            <div className="min-w-0 rounded-2xl border border-gray-100 bg-white p-4 sm:p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-bold text-gray-900">
                  {writing.task2?.title || 'Writing Task 2'}
                </h2>

                <span className="text-xs bg-indigo-50 text-indigo-600 px-3 py-1 rounded-full">
                  Suggested 40 min
                </span>
              </div>

              <p className="text-sm text-gray-700 leading-7 whitespace-pre-wrap">
                {writing.task2?.prompt}
              </p>
            </div>
          </div>

          <div className="min-w-0 p-4 sm:p-6 lg:p-8 lg:overflow-y-auto">
            <div className="min-w-0 rounded-2xl border border-gray-100 bg-white p-4 sm:p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-semibold text-gray-800">
                  Your Task 2 Answer
                </h3>

                <span
                  className={`text-xs px-3 py-1 rounded-full ${
                    task2Words >= 250
                      ? 'bg-green-50 text-green-600'
                      : 'bg-amber-50 text-amber-600'
                  }`}
                >
                  {task2Words} / 250+ words
                </span>
              </div>

              <textarea
                value={task2Answer}
                disabled={locked}
                onChange={e => setTask2Answer(e.target.value)}
                maxLength={answerLimits.task2}
                placeholder="Write your Task 2 essay here..."
                className="w-full min-h-[360px] sm:min-h-[520px] border border-gray-200 rounded-xl px-4 py-4 text-sm exam-answer leading-7 outline-none focus:border-purple-400 resize-y"
              />

              {hasTask1 && (
                <div className="mt-5 flex justify-start">
                  <button type="button" onClick={() => setCurrentTask(1)} disabled={submitting}
                    className="inline-flex min-h-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50">
                    ← Back to Task 1
                  </button>
                </div>
              )}
              {actions}
            </div>
          </div>
        </div>
      )}

      {hasTask1 && imageZoomOpen && writing.task1?.image && (
        <div className="fixed inset-0 z-50 bg-black/80 flex flex-col">
          <div className="flex items-center justify-between px-6 py-4 bg-black/40 text-white">
            <div>
              <p className="text-sm font-semibold">
                {writing.task1?.title || 'Writing Task 1 Image'}
              </p>

              <p className="text-xs text-white/60">
                Press ESC or click close to return.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setImageZoomOpen(false)}
              className="bg-white/10 hover:bg-white/20 text-white px-4 py-2 rounded-xl text-sm"
            >
              Close ✕
            </button>
          </div>

          <div
            className="flex-1 overflow-auto p-6 flex items-center justify-center"
            onClick={() => setImageZoomOpen(false)}
          >
            <img
              src={writing.task1.image}
              alt="Writing Task 1 enlarged"
              onClick={event => event.stopPropagation()}
              className="max-w-none max-h-none object-contain bg-white rounded-xl shadow-2xl"
              style={{ maxWidth: '95vw', maxHeight: '85vh' }}
            />
          </div>
        </div>
      )}
    </div>
  )
}