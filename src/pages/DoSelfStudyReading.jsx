import ReadingExam from '../components/reading/ReadingExam'
import SelfStudyAttempt from '../components/selfStudy/SelfStudyAttempt'

const Screen = ({ source, draft, change, submitError, navNotice, exam }) => (
  <ReadingExam
    {...exam}
    reading={source}
    answers={draft.answers}
    setAnswers={value => change('answers', value)}
    flaggedQuestions={draft.flaggedQuestions}
    setFlaggedQuestions={value => change('flaggedQuestions', value)}
    studentNote={draft.studentNote}
    setStudentNote={value => change('studentNote', value)}
    highlights={draft.highlights}
    setHighlights={value => change('highlights', value)}
    submitError={submitError}
    submitWarning="Submit this attempt? You cannot change your answers after submission."
    navNotice={navNotice}
    noteLimit={18000}
  />
)

export default function DoSelfStudyReading() {
  return <SelfStudyAttempt type="reading" Screen={Screen} />
}
