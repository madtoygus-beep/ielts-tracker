import { useAttemptGeneration, vocabularyDraftId } from '../hooks/useAttemptGeneration'
import { useEffect, useRef, useState } from 'react'
import { auth, db, functions } from '../firebase'
import { doc, getDoc, getDocFromServer, setDoc } from 'firebase/firestore'
import { onAuthStateChanged, signOut } from 'firebase/auth'
import { httpsCallable } from 'firebase/functions'
import { useNavigate, useParams } from 'react-router-dom'
import VocabularyExam from '../components/vocabulary/VocabularyExam'
import { getStudentVisibleResultSnapshot } from '../services/studentResultService'

const submitVocabularySecure = httpsCallable(functions, 'submitVocabularySecure')
const getCompletedObjectiveReview = httpsCallable(functions, 'getCompletedObjectiveReview')
const getStudentSubmissionAttemptState = httpsCallable(
  functions,
  'getStudentSubmissionAttemptState'
)

function normalizeValue(value) {
  return value === undefined || value === null
    ? ''
    : value.toString().trim().toLowerCase()
}

function uniqueCleanValues(values) {
  return Array.from(
    new Set(
      values
        .filter(value => value !== undefined && value !== null)
        .map(value => value.toString().trim())
        .filter(Boolean)
    )
  )
}

function getSourceTeacherIds(source) {
  const explicitTeacherIds = Array.isArray(source?.teacherIds)
    ? source.teacherIds
    : []

  if (explicitTeacherIds.length > 0) {
    return uniqueCleanValues(explicitTeacherIds)
  }

  return uniqueCleanValues([
    source?.teacherId,
    source?.createdBy
  ])
}

function isSubmissionForVocabularyTest(submission, vocabularyTestId) {
  const target = normalizeValue(vocabularyTestId)

  return [
    submission?.vocabularyTestId,
    submission?.vocabularyId,
    submission?.testId,
    submission?.homeworkId
  ]
    .map(normalizeValue)
    .includes(target)
}

export default function DoVocabulary() {
  const attemptGeneration = useAttemptGeneration()

  const { id } = useParams()
  const navigate = useNavigate()

  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [test, setTest] = useState(null)
  const [answers, setAnswers] = useState({})
  const [timeLeft, setTimeLeft] = useState(null)
  const [submitted, setSubmitted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [alreadyDone, setAlreadyDone] = useState(false)
  const [result, setResult] = useState(null)
  const [draftSaving, setDraftSaving] = useState(false)
  const [draftRestored, setDraftRestored] = useState(false)
  const [matchingReviewVersion, setMatchingReviewVersion] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadCount, setReloadCount] = useState(0)
  const [operationError, setOperationError] = useState('')
  const [operationSlow, setOperationSlow] = useState(false)
  const [timerVersion, setTimerVersion] = useState(0)
  const [attemptState, setAttemptState] = useState(null)

  const timerRef = useRef(null)
  const submittingRef = useRef(false)
  const draftSavingRef = useRef(false)
  const readyRef = useRef(false)
  const submittedRef = useRef(false)
  const autoSubmitAttemptedRef = useRef(false)
  const sessionRef = useRef(0)
  const routeIdRef = useRef(id)
  routeIdRef.current = id

  useEffect(() => {
    let active = true
    readyRef.current = false
    setLoading(true)
    setLoadError('')

    const unsub = onAuthStateChanged(auth, async currentUser => {
      const generation = ++sessionRef.current
      const isCurrent = () => active && generation === sessionRef.current &&
        routeIdRef.current === id

      clearInterval(timerRef.current)
      readyRef.current = false
      submittedRef.current = false
      submittingRef.current = false
      draftSavingRef.current = false
      autoSubmitAttemptedRef.current = false
      setUser(null)
      setProfile(null)
      setTest(null)
      setAnswers({})
      setTimeLeft(null)
      setResult(null)
      setSubmitted(false)
      setAlreadyDone(false)
      setSubmitting(false)
      setDraftSaving(false)
      setDraftRestored(false)
      setMatchingReviewVersion(1)
      setOperationError('')
      setLoadError('')
      setAttemptState(null)
      setLoading(true)
      if (!currentUser) {
        navigate('/login')
        return
      }

      try {
        const profileSnap = await getDoc(doc(db, 'users', currentUser.uid))

        if (!isCurrent()) return

        if (!profileSnap.exists()) {
          await signOut(auth)
          navigate('/login')
          return
        }

        const loadedProfile = profileSnap.data()

        if (
          loadedProfile.deleted === true ||
          loadedProfile.status !== 'approved' ||
          loadedProfile.role !== 'student'
        ) {
          await signOut(auth)
          navigate('/login')
          return
        }

        setUser(currentUser)
        setProfile(loadedProfile)

        // Stage 16F-E: studentAccess is the canonical standalone entitlement.
        const accessId = `${currentUser.uid}_vocabulary_${id}`
        let accessSnap

        try {
          accessSnap = await getDocFromServer(doc(db, 'studentAccess', accessId))
        } catch (accessError) {
          if (!isCurrent()) return

          if (accessError?.code === 'permission-denied') {
            throw new Error('This Vocabulary practice is not assigned to you.')
          }

          throw accessError
        }

        if (!isCurrent()) return

        if (!accessSnap.exists()) {
          throw new Error('This Vocabulary practice is not assigned to you.')
        }

        const access = accessSnap.data() || {}

        if (
          access.uid !== currentUser.uid ||
          access.contentType !== 'vocabulary' ||
          access.contentId !== id ||
          access.status !== 'active'
        ) {
          throw new Error(
            'This Vocabulary practice is not active. Return to the dashboard and ask your teacher to check the assignment if you think this is a mistake.'
          )
        }

        // 8D-2: students load the answer-key-free projection, never the source vocabulary test.
        const testSnap = await getDocFromServer(doc(db, 'studentVocabularyTests', id))

        if (!isCurrent()) return

        if (!testSnap.exists()) {
          throw new Error(
            'The student-safe copy of this vocabulary practice is not available. Return to the dashboard and try again, or ask your teacher to refresh the assignment.'
          )
        }

        const data = {
          id: testSnap.id,
          ...testSnap.data(),
          questions: Array.isArray(testSnap.data().questions)
            ? testSnap.data().questions
            : []
        }

        setTest(data)
        setTimeLeft((data.timeLimit || 20) * 60)

        const attemptResponse = await getStudentSubmissionAttemptState({
          contentType: 'vocabulary',
          contentId: id
        })

        if (!isCurrent()) return

        const nextAttemptState = attemptResponse?.data || {
          open: false,
          currentAttemptNumber: 0,
          resume: {}
        }

        setAttemptState(nextAttemptState)

        if (nextAttemptState.open) {
          const resume = nextAttemptState.resume || {}
          const reopenAnswers = nextAttemptState.mode === 'reopen_answers'
          const fullTime = (data.timeLimit || 20) * 60

          submittedRef.current = false
          setAlreadyDone(false)
          setSubmitted(false)
          setResult(null)
          setAnswers(
            reopenAnswers && resume.answers && typeof resume.answers === 'object' &&
              !Array.isArray(resume.answers)
              ? resume.answers
              : {}
          )
          setMatchingReviewVersion(
            reopenAnswers && resume.matchingViewVersion === 0 ? 0 : 1
          )
          setTimeLeft(fullTime)

          try {
            const draftSnap = await getDocFromServer(
              doc(db, 'vocabularyDrafts', vocabularyDraftId(currentUser.uid, id, attemptGeneration))
            )

            if (!isCurrent()) return

            if (draftSnap.exists() && (draftSnap.data().attemptGeneration || '') === attemptGeneration) {
              const draft = draftSnap.data()

              if (
                draft.uid !== currentUser.uid ||
                draft.studentId !== currentUser.uid ||
                draft.vocabularyTestId !== id
              ) {
                throw new Error('The saved progress does not belong to this practice.')
              }

              const draftMatchesAttempt =
                Number(draft.attemptNumber) ===
                  (Number(nextAttemptState.nextAttemptNumber) || 2) &&
                draft.reopenMode === (nextAttemptState.mode || '')

              if (draftMatchesAttempt) {
                setAnswers(
                  draft.answers && typeof draft.answers === 'object' &&
                    !Array.isArray(draft.answers)
                    ? draft.answers
                    : {}
                )
                setTimeLeft(
                  draft.timeLeft !== null && draft.timeLeft !== '' &&
                    Number.isFinite(Number(draft.timeLeft))
                    ? Math.min(Math.max(Number(draft.timeLeft), 0), fullTime)
                    : fullTime
                )
                setDraftRestored(true)
              }
            }
          } catch (draftError) {
            console.warn('Could not restore vocabulary retake draft:', draftError)
            throw new Error(
              'Saved retake progress could not be checked. Your previous submitted attempt is safe. Check your connection and permissions, then retry.'
            )
          }

          if (!isCurrent()) return
          readyRef.current = true
          setLoading(false)
          return
        }

        const existingSnap = await getStudentVisibleResultSnapshot('vocabulary', id)

        if (!isCurrent()) return

        const submissions = existingSnap.docs
          .map(item => item.data())
          .filter(submission => isSubmissionForVocabularyTest(submission, id))
          .sort(
            (a, b) =>
              new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0)
          )

        if (submissions.length > 0) {
          const submission = submissions[0]

          // Answer keys are returned only after the server confirms this student submitted.
          const reviewResponse = await getCompletedObjectiveReview({
            type: 'vocabulary',
            assignmentId: id
          })

          if (!isCurrent()) return

          const reviewData = reviewResponse?.data || {}
          const reviewSource = reviewData.source

          if (!reviewSource || typeof reviewSource !== 'object') {
            throw new Error('Completed vocabulary review did not return the source document.')
          }

          setTest({
            ...reviewSource,
            id: reviewSource.id || id,
            questions: Array.isArray(reviewSource.questions)
              ? reviewSource.questions
              : []
          })
          setTimeLeft((data.timeLimit || 20) * 60)
          submittedRef.current = true
          setAlreadyDone(true)
          setMatchingReviewVersion(submission.matchingViewVersion === 1 ? 1 : 0)
          setAnswers(submission.answers || {})
          setResult(reviewData.result || submission.result || null)
          setSubmitted(true)
        } else {
          try {
            const draftSnap = await getDocFromServer(
              doc(
                db,
                'vocabularyDrafts',
                vocabularyDraftId(currentUser.uid, id, attemptGeneration)
              )
            )

            if (!isCurrent()) return

            if (draftSnap.exists() && (draftSnap.data().attemptGeneration || '') === attemptGeneration) {
              const draft = draftSnap.data()

              if (
                draft.uid !== currentUser.uid ||
                draft.studentId !== currentUser.uid ||
                draft.vocabularyTestId !== id
              ) {
                throw new Error('The saved progress does not belong to this practice.')
              }

              setAnswers(draft.answers && typeof draft.answers === 'object' &&
                !Array.isArray(draft.answers) ? draft.answers : {})
              setTimeLeft(
                draft.timeLeft !== null && draft.timeLeft !== '' &&
                  Number.isFinite(Number(draft.timeLeft))
                  ? Math.min(Math.max(Number(draft.timeLeft), 0), (data.timeLimit || 20) * 60)
                  : (data.timeLimit || 20) * 60
              )
              setDraftRestored(true)
            }
          } catch (draftError) {
            console.warn('Could not restore vocabulary draft:', draftError)
            // Never turn a failed draft read into a fresh blank attempt.
            throw new Error(
              'Saved progress could not be checked. Your saved answers have not been overwritten. Check your connection and permissions, then retry.'
            )
          }
        }
        if (!isCurrent()) return
        readyRef.current = true
        setLoading(false)
      } catch (error) {
        console.error(error)
        if (!isCurrent()) return
        readyRef.current = false
        setLoadError(error?.message || 'Could not load vocabulary practice.')
        setLoading(false)
      }
    })

    return () => {
      active = false
      sessionRef.current += 1
      readyRef.current = false
      clearInterval(timerRef.current)
      unsub()
    }
  }, [id, navigate, reloadCount, attemptGeneration])

  useEffect(() => {
    if (loading || loadError || !readyRef.current || timeLeft === null ||
      submitted || alreadyDone || draftSaving || submitting) return

    if (timeLeft <= 0) {
      if (!autoSubmitAttemptedRef.current) {
        autoSubmitAttemptedRef.current = true
        handleSubmit(true)
      }
      return
    }

    const deadline = Date.now() + timeLeft * 1000
    timerRef.current = setInterval(() => {
      if (draftSavingRef.current || submittingRef.current || !readyRef.current) return
      setTimeLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)))
    }, 1000)

    return () => clearInterval(timerRef.current)
  }, [timeLeft, submitted, alreadyDone, loading, loadError, draftSaving, submitting, timerVersion])

  useEffect(() => {
    setOperationSlow(false)
    if (!draftSaving && !submitting) return
    // A pending Firestore write is not a confirmed save. Do not race it with
    // a second write or tell the student it succeeded while disconnected.
    const timeout = setTimeout(() => setOperationSlow(true), 12000)
    return () => clearTimeout(timeout)
  }, [draftSaving, submitting])

  useEffect(() => {
    const warnBeforeLeaving = event => {
      if (!readyRef.current || submittedRef.current) return
      if (!Object.keys(answers).length && !draftSaving && !submitting) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeLeaving)
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving)
  }, [answers, draftSaving, submitting])

  const answersLocked = loading || Boolean(loadError) || submitted || alreadyDone ||
    draftSaving || submitting || timeLeft === null || timeLeft <= 0

  const cannotEditAnswers = () => answersLocked || !readyRef.current ||
    draftSavingRef.current || submittingRef.current || submittedRef.current ||
    routeIdRef.current !== id

  const handleSaveAndContinueLater = async () => {
    if (!test || !user || cannotEditAnswers()) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setOperationError('You are offline. Reconnect before saving. Your answers are still on this page.')
      return
    }

    const generation = sessionRef.current
    const isCurrent = () => generation === sessionRef.current && routeIdRef.current === id
    draftSavingRef.current = true
    setDraftSaving(true)
    setOperationError('')
    clearInterval(timerRef.current)

    const submissionTeacherIds = getSourceTeacherIds(test)
    const payload = {
      uid: user.uid,
      studentId: user.uid,
      studentEmail: user.email || profile?.email || '',
      studentName: profile?.name || profile?.fullName || user.email || '',
      vocabularyTestId: id,
      vocabularyId: id,
      testId: id,
      homeworkId: id,
      vocabularyTitle: test.title || '',
      teacherId: submissionTeacherIds[0] || '',
      teacherIds: submissionTeacherIds,
      schoolId: test.schoolId || profile?.schoolId || 'maxima',
      answers: { ...answers },
      timeLeft: Math.max(Number(timeLeft) || 0, 0),
      attemptNumber: attemptState?.open
        ? Number(attemptState.nextAttemptNumber) || 2
        : 1,
      reopenMode: attemptState?.open ? attemptState.mode || '' : '',
      attemptGeneration,
      updatedAt: new Date().toISOString()
    }

    try {
      await setDoc(
        doc(db, 'vocabularyDrafts', vocabularyDraftId(user.uid, id, attemptGeneration)),
        payload,
        // Replace the entire answers map, including deleted/blank choices.
        // Preserve any other top-level metadata not owned by this screen.
        { mergeFields: Object.keys(payload) }
      )
      if (!isCurrent()) return
      readyRef.current = false
      navigate('/student')
    } catch (error) {
      console.error(error)
      if (!isCurrent()) return
      draftSavingRef.current = false
      setDraftSaving(false)
      // Restart even if a fast rejection batches saving=true/false together.
      setTimerVersion(version => version + 1)
      setOperationError(
        'Could not save your progress. Your answers are still here and the timer will continue. Check your connection or permissions and try again.'
      )
    }
  }

  const handleSubmit = async (autoSubmit = false) => {
    if (submittingRef.current || draftSavingRef.current || submittedRef.current ||
      submitted || alreadyDone || loading || loadError || !readyRef.current ||
      routeIdRef.current !== id || !test || !user) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setOperationError('You are offline. Reconnect and click Submit answers to retry. Your answers have not been submitted.')
      return
    }

    if (!autoSubmit) {
      const ok = window.confirm(
        'Submit this vocabulary attempt? After submission, another attempt requires your teacher to reopen it.'
      )
      if (!ok) return
    }

    const generation = sessionRef.current
    const isCurrent = () => generation === sessionRef.current && routeIdRef.current === id
    submittingRef.current = true
    setSubmitting(true)
    setOperationError('')

    clearInterval(timerRef.current)

    try {
      // 8D-2: scoring and immutable submission creation happen on the server.
      const response = await submitVocabularySecure({
        attemptGeneration,
        vocabularyTestId: id,
        answers,
        finishedLate: timeLeft <= 0,
        autoSubmitted: autoSubmit
      })

      if (!isCurrent()) return

      const secureData = response?.data || {}
      let reviewSource = secureData.reviewSource
      let secureResult = secureData.result || null

      if (!reviewSource || typeof reviewSource !== 'object') {
        const reviewResponse = await getCompletedObjectiveReview({
          type: 'vocabulary',
          assignmentId: id
        })

        if (!isCurrent()) return

        reviewSource = reviewResponse?.data?.source
        secureResult = reviewResponse?.data?.result || secureResult
      }

      if (!reviewSource || typeof reviewSource !== 'object') {
        throw new Error('Secure Vocabulary submission did not return review data.')
      }

      // If another tab submitted first, restore the answers that are actually stored.
      if (secureData.alreadySubmitted === true) {
        const existingSnap = await getStudentVisibleResultSnapshot('vocabulary', id)

        if (!isCurrent()) return

        const storedSubmissions = existingSnap.docs
          .map(item => item.data())
          .filter(submission => isSubmissionForVocabularyTest(submission, id))
          .sort(
            (a, b) =>
              new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0)
          )

        if (storedSubmissions.length > 0) {
          const stored = storedSubmissions[0]
          setAnswers(stored.answers || {})
          setMatchingReviewVersion(stored.matchingViewVersion === 1 ? 1 : 0)
          secureResult = stored.result || secureResult
        }

        setAlreadyDone(true)
      } else {
        setMatchingReviewVersion(1)
      }

      setTest({
        ...reviewSource,
        id: reviewSource.id || id,
        questions: Array.isArray(reviewSource.questions)
          ? reviewSource.questions
          : []
      })
      submittedRef.current = true
      setResult(secureResult)
      setAttemptState(previous => ({
        ...(previous || {}),
        open: false,
        currentAttemptNumber:
          Number(secureData.attemptNumber) ||
          Number(previous?.nextAttemptNumber) ||
          Number(previous?.currentAttemptNumber) ||
          1
      }))
      setSubmitted(true)
      setDraftRestored(false)
      setSubmitting(false)
    } catch (error) {
      console.error('Secure Vocabulary submission failed:', error)
      if (!isCurrent()) return

      submittingRef.current = false
      setSubmitting(false)
      setTimerVersion(version => version + 1)
      setOperationError(
        'Could not submit your vocabulary practice. Your answers are still here. Please click Submit answers to retry.'
      )
    }
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#faf9f6] flex items-center justify-center px-6">
        <div className="bg-white border border-red-100 rounded-2xl p-6 max-w-lg">
          <h1 className="font-semibold text-gray-900 mb-3">Practice could not be loaded</h1>
          <p role="alert" className="text-sm text-red-600 mb-5">{loadError}</p>
          <div className="flex gap-3">
            <button type="button" onClick={() => setReloadCount(count => count + 1)}
              className="bg-purple-600 text-white rounded-xl px-4 py-2 text-sm">Retry</button>
            <button type="button" onClick={() => navigate('/student')}
              className="bg-gray-100 rounded-xl px-4 py-2 text-sm">Back to dashboard</button>
          </div>
        </div>
      </div>
    )
  }

  if (loading || !test || test.id !== id) {
    return (
      <div className="min-h-screen bg-[#faf9f6] flex items-center justify-center">
        <p className="text-gray-400">Loading...</p>
      </div>
    )
  }

  if (submitted && !result) {
    return (
      <div className="min-h-screen bg-[#faf9f6] flex items-center justify-center px-6">
        <div className="bg-white rounded-2xl p-6 max-w-lg text-center">
          <p className="text-gray-800 mb-4">This practice has already been submitted. Its saved score is unavailable. Please contact your teacher.</p>
          <button type="button" onClick={() => navigate('/student')}
            className="bg-purple-600 text-white px-4 py-2 rounded-xl">Back to dashboard</button>
        </div>
      </div>
    )
  }

  const reopenedNotice = attemptState?.open && (
    <div className="mb-5 bg-purple-50 border border-purple-100 rounded-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
      <div>
        <p className="text-sm font-semibold text-purple-700">
          Attempt {attemptState.nextAttemptNumber || 2} reopened
        </p>
        <p className="text-xs text-purple-600 mt-1">
          {attemptState.mode === 'reopen_answers'
            ? 'Your previous vocabulary answers were restored. You can edit them before submitting this attempt.'
            : 'This attempt starts fresh. Previous answers remain preserved in your earlier attempt history.'}
        </p>
      </div>
      <span className="text-xs bg-white text-purple-600 border border-purple-100 px-3 py-1.5 rounded-full font-semibold">
        {attemptState.mode === 'reopen_answers' ? 'Reopen Answers' : 'Start Fresh'}
      </span>
    </div>
  )

  const restoredNote = draftRestored && (
    <div className="mt-4 bg-blue-50 border border-blue-100 text-blue-700 rounded-xl px-4 py-3 text-sm">
      ✓ Your saved progress has been restored. Continue where you left off.
    </div>
  )

  const status = <>
    {operationError && (
      <p role="alert" className="bg-red-50 border border-red-100 text-red-700 rounded-xl p-4 mb-5 text-sm">
        {operationError}
      </p>
    )}
    {operationSlow && (draftSaving || submitting) && (
      <p role="status" className="bg-amber-50 text-amber-800 rounded-xl p-4 mb-5 text-sm">
        Waiting for the server to confirm. Keep this page open and check your connection. This operation has not been confirmed yet.
      </p>
    )}
    {timeLeft <= 0 && !submitting && (
      <p className="text-sm text-red-600 mb-4">Time has finished. Answers are locked; Submit answers remains available if a retry is needed.</p>
    )}
  </>

  const saveButton = (
    <button
      type="button"
      onClick={handleSaveAndContinueLater}
      disabled={
        draftSaving ||
        submitting ||
        timeLeft <= 0
      }
      className="w-full bg-white border border-purple-200 text-purple-700 rounded-xl py-4 text-sm font-medium hover:bg-purple-50 disabled:opacity-60"
    >
      {draftSaving
        ? 'Saving...'
        : 'Save & Continue Later'}
    </button>
  )

  return (
    <VocabularyExam
      test={test}
      answers={answers}
      setAnswers={update => { if (!cannotEditAnswers()) setAnswers(update) }}
      matchingReviewVersion={matchingReviewVersion}
      timeLeft={timeLeft}
      submitted={submitted}
      result={result}
      submitting={submitting}
      submitDisabled={draftSaving}
      onSubmit={handleSubmit}
      onExit={() => navigate('/student')}
      completedMessage={alreadyDone
        ? 'You already completed this vocabulary practice. You can review your answers. Your teacher can reopen another attempt if needed.'
        : ''}
      notice={reopenedNotice}
      cardNote={restoredNote}
      status={status}
      saveButton={saveButton}
      locked={answersLocked}
    />
  )
}
