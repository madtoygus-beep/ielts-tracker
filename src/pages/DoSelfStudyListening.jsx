import { useEffect, useMemo, useState } from 'react'
import ListeningExam from '../components/listening/ListeningExam'
import SelfStudyAttempt from '../components/selfStudy/SelfStudyAttempt'
import { useListeningMedia } from '../hooks/useListeningMedia'
import { createAudioPosition } from '../services/audioPosition'

function Screen({ attemptId, source, draft, change, submitStatus, navNotice, exam }) {
  const [activePartId, setActivePartId] = useState('')
  const media = useListeningMedia(source, { attemptId })
  // A reload or a second try at loading continues where the learner was.
  const position = useMemo(() => {
    let storage = null
    try { storage = sessionStorage } catch { /* The recording just starts over. */ }
    return createAudioPosition(storage, attemptId)
  }, [attemptId])
  useEffect(() => { if (exam.submitted) position.clear() }, [exam.submitted, position])
  return (
    <ListeningExam
      {...exam}
      listening={source}
      media={media}
      audioRef={position.follow}
      answers={draft.answers}
      setAnswers={value => change('answers', value)}
      activePartId={activePartId}
      setActivePartId={setActivePartId}
      flaggedQuestions={draft.flaggedQuestions}
      setFlaggedQuestions={value => change('flaggedQuestions', value)}
      studentNote={draft.studentNote}
      setStudentNote={value => change('studentNote', value)}
      submitWarning="Submit this attempt? You cannot change your answers after submission."
      status={<>{submitStatus}{navNotice}</>}
      noteLimit={18000}
    />
  )
}

export default function DoSelfStudyListening() {
  return <SelfStudyAttempt type="listening" Screen={Screen} />
}
