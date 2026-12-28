import { useState } from 'react'
import SelfStudyAttempt from '../components/selfStudy/SelfStudyAttempt'
import SelfStudyWritingFeedback from '../components/selfStudy/SelfStudyWritingFeedback'
import WritingExam from '../components/writing/WritingExam'
import WritingResult from '../components/writing/WritingResult'
import { countWords, writingTasks } from '../components/writing/writingTasks'

// The server refuses longer answers.
const ANSWER_LIMITS = { task1: 50000, task2: 80000 }

function Screen({ attemptId, source, draft, change, submitStatus, navNotice, exam }) {
  const { hasTask1, hasTask2, isFullWriting } = writingTasks(source)
  const [currentTask, setCurrentTask] = useState(hasTask1 ? 1 : 2)
  const [confirming, setConfirming] = useState(false)
  const { task1 = '', task2 = '' } = draft.answers

  if (exam.submitted) return (
    <WritingResult writing={source} task1Answer={task1} task2Answer={task2} banner={exam.banner} onExit={exam.onExit}
      intro={exam.completedMessage || 'Your text is saved. You can read it below.'}>
      {exam.showingDevice
        ? <p className="mb-6 text-sm text-gray-700">AI feedback is about the text you submitted. Show the saved answers to see it.</p>
        : <SelfStudyWritingFeedback attemptId={attemptId} />}
    </WritingResult>
  )

  const write = task => value => change('answers', answers => ({ ...answers, [task]: value }))
  const empty = [hasTask1 && !countWords(task1) && 'Task 1', hasTask2 && !countWords(task2) && 'Task 2'].filter(Boolean)
  const closed = exam.locked || exam.submitting

  return (
    <WritingExam
      writing={source}
      timeLeft={exam.timeLeft}
      task1Answer={task1}
      task2Answer={task2}
      setTask1Answer={write('task1')}
      setTask2Answer={write('task2')}
      answerLimits={ANSWER_LIMITS}
      currentTask={currentTask}
      setCurrentTask={setCurrentTask}
      locked={exam.locked}
      submitting={exam.submitting}
      headerStatus={<button type="button" onClick={exam.onExit} disabled={exam.submitting}
        className="text-xs bg-gray-100 text-gray-600 px-3 py-2 rounded-xl hover:bg-gray-200 disabled:opacity-50">Exit</button>}
      notices={<>
        {exam.banner}
        {(submitStatus || navNotice) && <div className="px-4 sm:px-8 pt-4 space-y-3">{submitStatus}{navNotice}</div>}
      </>}
      actions={<div className="mt-5">
        {isFullWriting && <p className="mb-3 text-xs text-slate-600">This submits both tasks.</p>}
        {/* Asked on the page: a browser dialog would stop the timer and the saving of the last words. */}
        {confirming && !closed ? (
          <div role="group" aria-label="Confirm submission" className="rounded-xl border border-purple-200 bg-purple-50 p-4">
            <p role="alert" className="text-sm leading-6 text-gray-800">
              {empty.length > 0 && <strong>{empty.join(' and ')} {empty.length > 1 ? 'are' : 'is'} empty. </strong>}
              Submit this Writing? You cannot change your text after submission.
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <button type="button" onClick={() => { setConfirming(false); exam.onSubmit() }}
                className="min-h-11 rounded-xl bg-purple-700 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-800">Yes, submit</button>
              <button type="button" onClick={() => setConfirming(false)}
                className="min-h-11 rounded-xl border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700">Keep writing</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirming(true)} disabled={closed}
            className="min-h-12 w-full rounded-xl bg-purple-700 px-4 py-3 text-sm font-semibold text-white hover:bg-purple-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500">
            {exam.submitting ? 'Submitting…' : 'Submit Writing'}
          </button>
        )}
      </div>}
    />
  )
}

export default function DoSelfStudyWriting() {
  return <SelfStudyAttempt type="writing" Screen={Screen} />
}
