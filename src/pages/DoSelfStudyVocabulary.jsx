import SelfStudyAttempt from '../components/selfStudy/SelfStudyAttempt'
import VocabularyExam from '../components/vocabulary/VocabularyExam'

const Screen = ({ source, draft, change, submitStatus, navNotice, exam }) => (
  <VocabularyExam
    {...exam}
    test={source}
    answers={draft.answers}
    setAnswers={value => change('answers', value)}
    onSubmit={() => {
      if (window.confirm('Submit this vocabulary attempt? You cannot change your answers after submission.')) exam.onSubmit()
    }}
    submitDisabled={exam.locked}
    status={<div className="mb-5 space-y-3">{submitStatus}{navNotice}</div>}
  />
)

export default function DoSelfStudyVocabulary() {
  return <SelfStudyAttempt type="vocabulary" Screen={Screen} />
}
