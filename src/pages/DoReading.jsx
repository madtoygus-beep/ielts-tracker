import { useAttemptGeneration, generationSuffix } from '../hooks/useAttemptGeneration'
import { useCallback, useState, useEffect, useRef } from 'react'
import { auth, db, functions } from '../firebase'
import { doc, getDoc, getDocFromServer } from 'firebase/firestore'
import { onAuthStateChanged, signOut } from 'firebase/auth'
import { httpsCallable } from 'firebase/functions'
import { useNavigate, useParams } from 'react-router-dom'
import { getStudentVisibleResultSnapshot } from '../services/studentResultService'
import ReadingExam from '../components/reading/ReadingExam'

const submitReadingSecure = httpsCallable(functions, 'submitReadingSecure')
const getCompletedObjectiveReview = httpsCallable(functions, 'getCompletedObjectiveReview')
const getStudentSubmissionAttemptState = httpsCallable(
  functions,
  'getStudentSubmissionAttemptState'
)

function getAttemptStorageSuffix(attemptNumber, mode = '') {
  const number = Number(attemptNumber)
  if (!Number.isInteger(number) || number < 2) return ''

  const modeSuffix = mode === 'reopen_answers'
    ? ':reopen'
    : mode === 'start_fresh'
      ? ':fresh'
      : ''

  return `:attempt-${number}${modeSuffix}`
}

function baseGetHighlightStorageKey(userId, readingId, attemptNumber = 1, mode = '') {
  return `reading-highlights:${userId}:${readingId}${getAttemptStorageSuffix(attemptNumber, mode)}`
}

function baseGetReadingProgressStorageKey(userId, readingId, attemptNumber = 1, mode = '') {
  return `reading_progress_${readingId}_${userId}${getAttemptStorageSuffix(attemptNumber, mode)}`
}

function getSavedReadingState(storageKey) {
  try {
    const saved = localStorage.getItem(storageKey)
    return saved ? JSON.parse(saved) : null
  } catch {
    return null
  }
}

export default function DoReading() {
  const attemptGeneration = useAttemptGeneration()
  const getReadingProgressStorageKey = useCallback((...args) => baseGetReadingProgressStorageKey(...args) + generationSuffix(attemptGeneration), [attemptGeneration])
  const getHighlightStorageKey = useCallback((...args) => baseGetHighlightStorageKey(...args) + generationSuffix(attemptGeneration), [attemptGeneration])

  const { id } = useParams()

  const [user, setUser] = useState(null)
  const [reading, setReading] = useState(null)
  const [answers, setAnswers] = useState({})
  const [timeLeft, setTimeLeft] = useState(null)
  const [submitted, setSubmitted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const expired = timeLeft !== null && timeLeft <= 0
  const [result, setResult] = useState(null)
  const [alreadyDone, setAlreadyDone] = useState(false)
  const [loadError, setLoadError] = useState(null)
  const [flaggedQuestions, setFlaggedQuestions] = useState([])
  const [studentNote, setStudentNote] = useState('')
  const [highlights, setHighlights] = useState([])
  const [attemptState, setAttemptState] = useState(null)

  const timerRef = useRef(null)
  // A late response must never close a newer attempt or recreate a cleared draft.
  const sessionRef = useRef(null)
  const restoredRef = useRef(false)
  const navigate = useNavigate()

  const activeDraftAttemptNumber = attemptState?.open
    ? Number(attemptState.nextAttemptNumber) || 2
    : attemptState && Number(attemptState.currentAttemptNumber) === 0
      ? 1
      : null

  const activeDraftMode = attemptState?.open ? attemptState.mode || '' : ''

  const storageKey = user?.uid && id && activeDraftAttemptNumber
    ? getReadingProgressStorageKey(
        user.uid,
        id,
        activeDraftAttemptNumber,
        activeDraftMode
      )
    : null

  const highlightStorageKey = user?.uid && id && activeDraftAttemptNumber
    ? getHighlightStorageKey(
        user.uid,
        id,
        activeDraftAttemptNumber,
        activeDraftMode
      )
    : null

  useEffect(() => {
    let active = true
    let loadVersion = 0
    const unsub = onAuthStateChanged(auth, async currentUser => {
      const version = ++loadVersion
      const isCurrent = () => active && version === loadVersion
      clearInterval(timerRef.current)
      setReading(null)
      setTimeLeft(null)
      setLoadError(null)
      setAnswers({})
      setResult(null)
      setSubmitted(false)
      setAlreadyDone(false)
      sessionRef.current = { pending: false, closed: false, expiredPayload: null }
      setSubmitError('')
      restoredRef.current = false
      setSubmitting(false)
      setFlaggedQuestions([])
      setStudentNote('')
      setHighlights([])
      setAttemptState(null)

      try {
      if (!currentUser) {
        navigate('/login')
        return
      }

      const profileSnap = await getDoc(doc(db, 'users', currentUser.uid))
      if (!isCurrent()) return

      if (!profileSnap.exists()) {
        await signOut(auth)
        navigate('/login')
        return
      }

      const profile = profileSnap.data()

      if (
        profile.deleted === true ||
        profile.status !== 'approved' ||
        profile.role !== 'student'
      ) {
        await signOut(auth)
        navigate('/login')
        return
      }

      setUser(currentUser)
      setLoadError(null)

      // Stage 16F-C: studentAccess is the canonical standalone entitlement.
      // Mock-only passage access must stay inside DoMockTest, so this page checks
      // the deterministic standalone Reading access document before loading content.
      const accessId = `${currentUser.uid}_reading_${id}`
      let accessSnap

      try {
        accessSnap = await getDocFromServer(doc(db, 'studentAccess', accessId))
      } catch (accessError) {
        if (!isCurrent()) return

        if (accessError?.code === 'permission-denied') {
          setLoadError({
            title: 'This reading is not assigned as standalone homework.',
            message: 'If this passage belongs to your mock test, open the mock from your dashboard instead.',
            readingId: id
          })
          return
        }

        throw accessError
      }

      if (!isCurrent()) return

      if (!accessSnap.exists()) {
        setLoadError({
          title: 'This reading is not assigned as standalone homework.',
          message: 'If this passage belongs to your mock test, open the mock from your dashboard instead.',
          readingId: id
        })
        return
      }

      const access = accessSnap.data() || {}

      if (
        access.uid !== currentUser.uid ||
        access.contentType !== 'reading' ||
        access.contentId !== id ||
        access.status !== 'active'
      ) {
        setLoadError({
          title: 'This reading homework is not active.',
          message: 'Return to the dashboard and ask your teacher to check the assignment if you think this is a mistake.',
          readingId: id
        })
        return
      }

      // 8D-2: students load the answer-key-free projection, never the source reading.
      const snap = await getDocFromServer(doc(db, 'studentReadings', id))
      if (!isCurrent()) return

      if (!snap.exists()) {
        setLoadError({
          title: 'Reading homework not found.',
          message: 'The student-safe copy of this reading is not available. Return to the dashboard and try again, or ask your teacher to refresh the assignment.',
          readingId: id
        })
        return
      }

      const data = {
        id: snap.id,
        ...snap.data()
      }

      const attemptResponse = await getStudentSubmissionAttemptState({
        contentType: 'reading',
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

        setReading(data)
        setTimeLeft((data.timeLimit || 60) * 60)
        setAlreadyDone(false)
        setSubmitted(false)
        setResult(null)
        setAnswers(reopenAnswers ? (resume.answers || {}) : {})
        setFlaggedQuestions(
          reopenAnswers && Array.isArray(resume.flaggedQuestions)
            ? resume.flaggedQuestions
            : []
        )
        setStudentNote(
          reopenAnswers && typeof resume.studentNote === 'string'
            ? resume.studentNote
            : ''
        )

        let retakeHighlights =
          reopenAnswers && Array.isArray(resume.highlights)
            ? resume.highlights
            : []

        try {
          const savedRetakeHighlights = localStorage.getItem(
            getHighlightStorageKey(
              currentUser.uid,
              id,
              Number(nextAttemptState.nextAttemptNumber) || 2,
              nextAttemptState.mode || ''
            )
          )

          if (savedRetakeHighlights) {
            const parsedRetakeHighlights = JSON.parse(savedRetakeHighlights)
            if (Array.isArray(parsedRetakeHighlights)) {
              retakeHighlights = parsedRetakeHighlights
            }
          }
        } catch (error) {
          console.warn('Could not restore retake reading highlights:', error)
        }

        setHighlights(retakeHighlights)

        return
      }

      let locallySavedHighlights = []

      try {
        const storedHighlights = localStorage.getItem(
          getHighlightStorageKey(currentUser.uid, id)
        )

        if (storedHighlights) {
          const parsedHighlights = JSON.parse(storedHighlights)

          if (Array.isArray(parsedHighlights)) {
            locallySavedHighlights = parsedHighlights
          }
        }
      } catch (error) {
        console.warn('Could not restore reading highlights:', error)
      }

      setHighlights(locallySavedHighlights)

      const existing = await getStudentVisibleResultSnapshot('reading', id)
      if (!isCurrent()) return

      if (!existing.empty) {
        const sub = existing.docs[0].data()

        // Answer keys are returned only after the server confirms this student submitted.
        const reviewResponse = await getCompletedObjectiveReview({
          type: 'reading',
          assignmentId: id
        })
        if (!isCurrent()) return

        const reviewData = reviewResponse?.data || {}
        const reviewSource = reviewData.source

        if (!reviewSource || typeof reviewSource !== 'object') {
          throw new Error('Completed reading review did not return the source document.')
        }

        setReading({
          ...reviewSource,
          id: reviewSource.id || id
        })
        setTimeLeft((data.timeLimit || 60) * 60)
        setAlreadyDone(true)
        setAnswers(sub.answers || {})
        setResult(reviewData.result || sub.result || null)
        setFlaggedQuestions(
          Array.isArray(sub.flaggedQuestions) ? sub.flaggedQuestions : []
        )
        setStudentNote(sub.studentNote || '')
        setHighlights(
          Array.isArray(sub.highlights)
            ? sub.highlights
            : locallySavedHighlights
        )
        setSubmitted(true)

        try {
          localStorage.removeItem(
            getReadingProgressStorageKey(currentUser.uid, id)
          )
        } catch (error) {
          console.warn('Could not clear saved reading progress:', error)
        }

        return
      }

      // Start rendering/timing only after access and submission/attempt checks succeed.
      setReading(data)
      setTimeLeft((data.timeLimit || 60) * 60)
      } catch (error) {
        console.error('Could not load reading homework:', error)
        if (!isCurrent()) return
        clearInterval(timerRef.current)
        setReading(null)
        setTimeLeft(null)
        setLoadError({
          title: error?.code === 'permission-denied'
            ? 'Reading access was denied.' : 'Reading could not be loaded.',
          message: error?.code === 'permission-denied'
            ? 'This homework may no longer be assigned to you. Open linked passages through your assigned mock, or ask your teacher to check the assignment.'
            : 'Check your connection and try again. The test has not started.',
          readingId: id
        })
      }
    })

    return () => {
      active = false
      sessionRef.current = null
      unsub()
    }
  }, [id, navigate, getReadingProgressStorageKey, getHighlightStorageKey])

  useEffect(() => {
    if (!storageKey || restoredRef.current || !reading) return
    if (submitted || alreadyDone) return

    const saved = getSavedReadingState(storageKey)

    if (!saved) {
      restoredRef.current = true
      return
    }

    setAnswers(saved.answers || {})
    setFlaggedQuestions(
      Array.isArray(saved.flaggedQuestions) ? saved.flaggedQuestions : []
    )
    setStudentNote(saved.studentNote || '')

    if (typeof saved.timeLeft === 'number' && Number.isFinite(saved.timeLeft)) {
      setTimeLeft(Math.max(0, saved.timeLeft))
    }

    restoredRef.current = true
  }, [storageKey, reading, submitted, alreadyDone])

  useEffect(() => {
    if (!storageKey || !reading || submitted || alreadyDone) return
    if (!restoredRef.current) return

    const session = sessionRef.current
    const save = () => {
      if (!session || session !== sessionRef.current || session.closed) return
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            answers,
            timeLeft,
            flaggedQuestions,
            studentNote,
            updatedAt: new Date().toISOString()
          })
        )
      } catch (error) {
        console.warn('Could not save reading progress:', error)
      }
    }
    // Persist the final answers and zero together, even if the page reloads mid-request.
    if (timeLeft === 0) return save()
    const timeout = setTimeout(save, 300)
    return () => clearTimeout(timeout)
  }, [
    storageKey,
    reading,
    submitted,
    alreadyDone,
    answers,
    timeLeft,
    flaggedQuestions,
    studentNote
  ])

  useEffect(() => {
    if (submitted || alreadyDone) return

    const handleBeforeUnload = event => {
      const hasDraft =
        Object.keys(answers || {}).length > 0 ||
        flaggedQuestions.length > 0 ||
        studentNote.trim().length > 0

      if (!reading || !hasDraft) return

      event.preventDefault()
      event.returnValue = ''
    }

    window.addEventListener('beforeunload', handleBeforeUnload)

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
    }
  }, [submitted, alreadyDone, reading, answers, flaggedQuestions, studentNote])

  useEffect(() => {
    if (timeLeft === null || submitted) return

    if (timeLeft <= 0) {
      handleSubmit(true)
      return
    }

    timerRef.current = setInterval(() => {
      setTimeLeft(prev => Math.max(prev - 1, 0))
    }, 1000)

    return () => clearInterval(timerRef.current)
  }, [timeLeft, submitted])

  useEffect(() => {
    if (!highlightStorageKey || !reading || submitted) return

    try {
      localStorage.setItem(
        highlightStorageKey,
        JSON.stringify(highlights)
      )
    } catch (error) {
      console.warn('Could not save reading highlights:', error)
    }
  }, [highlightStorageKey, highlights, reading, submitted])

  const handleSubmit = async (autoSubmit = false) => {
    const session = sessionRef.current
    if (!session || session.pending || session.closed || submitted || alreadyDone || !reading || !user) return

    // Only confirmed success stops the countdown. A failed attempt at zero
    // stays locked until an explicit retry, without starting a request loop.
    session.pending = true
    setSubmitError('')
    setSubmitting(true)

    try {
      const payload = session.expiredPayload || {
        attemptGeneration,
        readingId: id,
        answers,
        flaggedQuestions,
        studentNote: studentNote.trim(),
        highlights,
        finishedLate: timeLeft <= 0,
        autoSubmitted: autoSubmit
      }
      if (expired) session.expiredPayload = payload
      const response = await submitReadingSecure(payload)
      if (session !== sessionRef.current) return

      const secureData = response?.data || {}
      let reviewSource = secureData.reviewSource
      let secureResult = secureData.result || null

      if (!reviewSource || typeof reviewSource !== 'object') {
        const reviewResponse = await getCompletedObjectiveReview({
          type: 'reading',
          assignmentId: id
        })
        if (session !== sessionRef.current) return
        reviewSource = reviewResponse?.data?.source
        secureResult = reviewResponse?.data?.result || secureResult
      }

      if (!reviewSource || typeof reviewSource !== 'object') {
        throw new Error('Secure Reading submission did not return review data.')
      }

      // If another tab submitted first, restore the answers that are actually stored.
      if (secureData.alreadySubmitted === true) {
        const existing = await getStudentVisibleResultSnapshot('reading', id)
        if (session !== sessionRef.current) return

        if (!existing.empty) {
          const stored = existing.docs[0].data()
          setAnswers(stored.answers || {})
          setFlaggedQuestions(
            Array.isArray(stored.flaggedQuestions) ? stored.flaggedQuestions : []
          )
          setStudentNote(stored.studentNote || '')
          setHighlights(Array.isArray(stored.highlights) ? stored.highlights : [])
          secureResult = stored.result || secureResult
        }

        setAlreadyDone(true)
      }

      session.closed = true
      if (storageKey) {
        try {
          localStorage.removeItem(storageKey)
        } catch (error) {
          console.warn('Could not clear saved reading progress:', error)
        }
      }

      setReading({
        ...reviewSource,
        id: reviewSource.id || id
      })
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
      setSubmitting(false)
    } catch (error) {
      if (session !== sessionRef.current) return
      console.error('Secure Reading submission failed:', error)
      session.pending = false
      const rejected = ['functions/permission-denied', 'functions/failed-precondition',
        'functions/unauthenticated', 'functions/not-found', 'functions/invalid-argument'].includes(error?.code)
      setSubmitError(rejected
        ? 'Submission unconfirmed. Ask your teacher to check your assignment and access before retrying.'
        : 'Submission unconfirmed. Check your connection and retry.')
      setSubmitting(false)
    }
  }

  if (!reading) {
    return (
      <div className="min-h-screen bg-[#faf9f6] flex items-center justify-center px-4">
        <div className="bg-white border border-gray-100 rounded-2xl p-8 max-w-xl w-full text-center shadow-sm">
          {loadError ? (
            <>
              <h1 className="text-2xl font-bold text-gray-900 mb-3">
                {loadError.title}
              </h1>

              <p className="text-sm text-gray-500 leading-6 mb-5">
                {loadError.message}
              </p>

              <pre className="text-left text-xs bg-gray-50 border border-gray-100 rounded-xl p-4 overflow-x-auto mb-5">
                {JSON.stringify(loadError, null, 2)}
              </pre>

              <button
                onClick={() => navigate('/student')}
                className="bg-purple-600 text-white px-5 py-3 rounded-xl text-sm font-medium hover:bg-purple-700"
              >
                Back to dashboard
              </button>
            </>
          ) : (
            <>
              <p className="text-gray-400 mb-4">Loading reading homework...</p>
              <p className="text-xs text-gray-400">
                Please wait while your homework is loading.
              </p>
            </>
          )}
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
            ? 'Your previous answers, flags, notes and highlights were restored. You can edit them before submitting this attempt.'
            : 'This attempt starts fresh. Previous answers, flags, notes and highlights remain preserved in your earlier attempt history.'}
        </p>
      </div>
      <span className="text-xs bg-white text-purple-600 border border-purple-100 px-3 py-1.5 rounded-full font-semibold">
        {attemptState.mode === 'reopen_answers' ? 'Reopen Answers' : 'Start Fresh'}
      </span>
    </div>
  )

  return (
    <ReadingExam
      reading={reading}
      answers={answers}
      setAnswers={setAnswers}
      flaggedQuestions={flaggedQuestions}
      setFlaggedQuestions={setFlaggedQuestions}
      studentNote={studentNote}
      setStudentNote={setStudentNote}
      highlights={highlights}
      setHighlights={setHighlights}
      timeLeft={timeLeft}
      submitted={submitted}
      result={result}
      submitting={submitting}
      submitError={submitError}
      onSubmit={handleSubmit}
      onExit={() => navigate('/student')}
      submitWarning="Submit this attempt? After submission, another attempt requires your teacher to reopen it."
      completedMessage={alreadyDone
        ? 'You already completed this homework. You can review your answers. Your teacher can reopen another attempt if needed.'
        : ''}
      notice={reopenedNotice}
    />
  )
}
