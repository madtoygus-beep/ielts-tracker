import { useAttemptGeneration, generationSuffix } from '../hooks/useAttemptGeneration'
import { useCallback, useState, useEffect, useRef } from 'react'
import { auth, db, functions } from '../firebase'
import { doc, getDoc, getDocFromServer } from 'firebase/firestore'
import { onAuthStateChanged, signOut } from 'firebase/auth'
import { httpsCallable } from 'firebase/functions'
import { useNavigate, useParams } from 'react-router-dom'
import { getStudentVisibleResultSnapshot } from '../services/studentResultService'
import ListeningExam from '../components/listening/ListeningExam'
import { normalizeListeningParts } from '../components/listening/listeningParts'
import { useListeningMedia } from '../hooks/useListeningMedia'

const submitListeningSecure = httpsCallable(functions, 'submitListeningSecure')
const getCompletedObjectiveReview = httpsCallable(functions, 'getCompletedObjectiveReview')
const getStudentSubmissionAttemptState = httpsCallable(
  functions,
  'getStudentSubmissionAttemptState'
)

function getSavedListeningState(storageKey) {
  try {
    const saved = localStorage.getItem(storageKey)
    return saved ? JSON.parse(saved) : null
  } catch {
    return null
  }
}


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

function baseGetListeningProgressStorageKey(userId, listeningId, attemptNumber = 1, mode = '') {
  return `listening_progress_${listeningId}_${userId}${getAttemptStorageSuffix(attemptNumber, mode)}`
}

function submittedAtMillis(value) {
  if (!value) return 0
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  if (typeof value?.toMillis === 'function') return value.toMillis()
  if (typeof value?.toDate === 'function') return value.toDate().getTime()
  return 0
}

function hasMeaningfulValue(value) {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (typeof value === 'number' || typeof value === 'boolean') return true
  if (Array.isArray(value)) return value.some(hasMeaningfulValue)
  if (typeof value === 'object') return Object.values(value).some(hasMeaningfulValue)
  return false
}

function selectCurrentListeningSubmission(documents, deterministicId = '') {
  const records = (documents || []).map(item => {
    const data = item?.data ? item.data() : item?.data || item || {}
    return {
      id: item?.id || '',
      data,
      meaningful: hasMeaningfulValue(data.answers),
      submittedAtMillis: submittedAtMillis(data.submittedAt)
    }
  })

  const deterministic = deterministicId
    ? records.find(record => record.id === deterministicId)
    : null

  if (deterministic) return deterministic.data

  return [...records].sort((a, b) => {
    const attemptDifference =
      (Number(b.data?.attemptNumber) || 1) - (Number(a.data?.attemptNumber) || 1)
    if (attemptDifference !== 0) return attemptDifference
    if (a.meaningful !== b.meaningful) return a.meaningful ? -1 : 1
    if (a.submittedAtMillis !== b.submittedAtMillis) {
      return b.submittedAtMillis - a.submittedAtMillis
    }
    if ((a.data?.autoSubmitted === true) !== (b.data?.autoSubmitted === true)) {
      return a.data?.autoSubmitted === true ? 1 : -1
    }
    return a.id.localeCompare(b.id)
  })[0]?.data || null
}


export default function DoListening() {
  const attemptGeneration = useAttemptGeneration()
  const getListeningProgressStorageKey = useCallback((...args) => baseGetListeningProgressStorageKey(...args) + generationSuffix(attemptGeneration), [attemptGeneration])

  const { id } = useParams()

  const [user, setUser] = useState(null)
  const [listening, setListening] = useState(null)
  const [activePartId, setActivePartId] = useState(null)
  const [answers, setAnswers] = useState({})
  const [timeLeft, setTimeLeft] = useState(null)
  const [submitted, setSubmitted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [result, setResult] = useState(null)
  const [alreadyDone, setAlreadyDone] = useState(false)
  const [flaggedQuestions, setFlaggedQuestions] = useState([])
  const [studentNote, setStudentNote] = useState('')
  const [loadError, setLoadError] = useState('')
  const [reloadCount, setReloadCount] = useState(0)
  const [attemptState, setAttemptState] = useState(null)

  const timerRef = useRef(null)
  const submittingRef = useRef(false)
  const restoredRef = useRef(false)
  const navigate = useNavigate()

  const activeDraftAttemptNumber = attemptState?.open
    ? Number(attemptState.nextAttemptNumber) || 2
    : attemptState && Number(attemptState.currentAttemptNumber) === 0
      ? 1
      : null

  const activeDraftMode = attemptState?.open ? attemptState.mode || '' : ''

  const storageKey = user?.uid && id && activeDraftAttemptNumber
    ? getListeningProgressStorageKey(
        user.uid,
        id,
        activeDraftAttemptNumber,
        activeDraftMode
      )
    : null

  const media = useListeningMedia(listening, { listeningId: id })

  useEffect(() => {
    let active = true
    let loadVersion = 0

    const unsub = onAuthStateChanged(auth, async currentUser => {
      const version = ++loadVersion
      const isCurrent = () => active && version === loadVersion

      clearInterval(timerRef.current)
      restoredRef.current = false
      submittingRef.current = false
      setLoadError('')
      setSubmitError('')
      setListening(null)
      setActivePartId(null)
      setAnswers({})
      setTimeLeft(null)
      setSubmitted(false)
      setSubmitting(false)
      setResult(null)
      setAlreadyDone(false)
      setFlaggedQuestions([])
      setStudentNote('')
      setAttemptState(null)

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

        // Stage 16F-D: studentAccess is the canonical standalone entitlement.
        // Mock-only audio access must stay inside DoMockTest, so this page checks
        // the deterministic standalone Listening access document before loading content.
        const accessId = `${currentUser.uid}_listening_${id}`
        let accessSnap

        try {
          accessSnap = await getDocFromServer(doc(db, 'studentAccess', accessId))
        } catch (accessError) {
          if (!isCurrent()) return

          if (accessError?.code === 'permission-denied') {
            throw new Error(
              'This Listening homework is not assigned to you. If it belongs to a Mock Test, open it from that Mock instead.'
            )
          }

          throw accessError
        }

        if (!isCurrent()) return

        if (!accessSnap.exists()) {
          throw new Error(
            'This Listening homework is not assigned to you. If it belongs to a Mock Test, open it from that Mock instead.'
          )
        }

        const access = accessSnap.data() || {}

        if (
          access.uid !== currentUser.uid ||
          access.contentType !== 'listening' ||
          access.contentId !== id ||
          access.status !== 'active'
        ) {
          throw new Error(
            'This Listening homework is not active. Return to the dashboard and ask your teacher to check the assignment if you think this is a mistake.'
          )
        }

        // 8D-2: students load the answer-key-free projection, never the source listening.
        const snap = await getDocFromServer(doc(db, 'studentListenings', id))
        if (!isCurrent()) return

        if (!snap.exists()) {
          throw new Error(
            'Listening homework was not found, or its student-safe copy is not available yet. Return to the dashboard and try again, or ask your teacher to refresh the assignment.'
          )
        }

        const data = {
          id: snap.id,
          ...snap.data()
        }

        const loadedParts = normalizeListeningParts(data)

        const attemptResponse = await getStudentSubmissionAttemptState({
          contentType: 'listening',
          contentId: id
        })
        if (!isCurrent()) return

        const nextAttemptState = attemptResponse?.data || {
          open: false,
          currentAttemptNumber: 0,
          resume: {}
        }

        setAttemptState(nextAttemptState)
        setListening(data)
        setActivePartId(loadedParts[0]?.id || null)
        setTimeLeft((data.timeLimit || 30) * 60)

        if (nextAttemptState.open) {
          const resume = nextAttemptState.resume || {}
          const reopenAnswers = nextAttemptState.mode === 'reopen_answers'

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

          return
        }

        const existing = await getStudentVisibleResultSnapshot('listening', id)
        if (!isCurrent()) return

        if (!existing.empty) {
          const sub = selectCurrentListeningSubmission(
            existing.docs,
            `${currentUser.uid}_${id}`
          )

          if (!sub) {
            throw new Error('Completed Listening submission could not be resolved. Please retry.')
          }

          // Answer keys are returned only after the server confirms this student submitted.
          const reviewResponse = await getCompletedObjectiveReview({
            type: 'listening',
            assignmentId: id
          })
          if (!isCurrent()) return

          const reviewData = reviewResponse?.data || {}
          const reviewSource = reviewData.source

          if (!reviewSource || typeof reviewSource !== 'object') {
            throw new Error('Completed Listening review could not be loaded. Your submission is safe; please retry.')
          }

          const reviewParts = normalizeListeningParts({
            ...reviewSource,
            id: reviewSource.id || id
          })

          setListening({
            ...reviewSource,
            id: reviewSource.id || id
          })
          setActivePartId(reviewParts[0]?.id || null)
          setAlreadyDone(true)
          setAnswers(sub.answers || {})
          setResult(reviewData.result || sub.result || null)
          setFlaggedQuestions(
            Array.isArray(sub.flaggedQuestions) ? sub.flaggedQuestions : []
          )
          setStudentNote(sub.studentNote || '')
          setSubmitted(true)

          try {
            const key = getListeningProgressStorageKey(currentUser.uid, id)
            localStorage.removeItem(key)
          } catch (storageError) {
            console.warn('Could not clear saved Listening progress:', storageError)
          }
        }
      } catch (error) {
        console.error('Could not load Listening homework:', error)
        if (!isCurrent()) return
        clearInterval(timerRef.current)
        setListening(null)
        setTimeLeft(null)
        setLoadError(
          error?.code === 'permission-denied'
            ? 'Listening access was denied. This homework may no longer be assigned to you. Open linked Listening content through your assigned Mock, or ask your teacher to check the assignment.'
            : error?.message || 'Listening could not be loaded. Check your connection and retry.'
        )
      }
    })

    return () => {
      active = false
      clearInterval(timerRef.current)
      unsub()
    }
  }, [id, navigate, reloadCount, getListeningProgressStorageKey])

  // Every change is written at once: a delay would lose the last words when the
  // page closes. This runs before the restore below, so the empty first render
  // never replaces a saved draft.
  useEffect(() => {
    if (!storageKey || !listening || submitted || alreadyDone || !restoredRef.current) return

    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          answers,
          activePartId,
          timeLeft,
          flaggedQuestions,
          studentNote,
          updatedAt: new Date().toISOString()
        })
      )
    } catch (error) {
      console.warn('Could not save Listening progress:', error)
    }
  }, [
    storageKey,
    listening,
    submitted,
    alreadyDone,
    answers,
    activePartId,
    timeLeft,
    flaggedQuestions,
    studentNote
  ])

  useEffect(() => {
    if (!storageKey || restoredRef.current || !listening) return
    if (submitted || alreadyDone) return

    const saved = getSavedListeningState(storageKey)

    if (!saved) {
      restoredRef.current = true
      return
    }

    setAnswers(saved.answers || {})
    setFlaggedQuestions(
      Array.isArray(saved.flaggedQuestions) ? saved.flaggedQuestions : []
    )
    setStudentNote(saved.studentNote || '')

    if (saved.activePartId) {
      setActivePartId(saved.activePartId)
    }

    if (typeof saved.timeLeft === 'number') {
      setTimeLeft(saved.timeLeft)
    }

    restoredRef.current = true
  }, [storageKey, listening, submitted, alreadyDone])

  useEffect(() => {
    if (submitted || alreadyDone) return

    const handleBeforeUnload = event => {
      if (!listening || Object.keys(answers || {}).length === 0) return

      event.preventDefault()
      event.returnValue = ''
    }

    window.addEventListener('beforeunload', handleBeforeUnload)

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
    }
  }, [submitted, alreadyDone, listening, answers])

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

  const handleSubmit = async (autoSubmit = false) => {
    if (submittingRef.current || submitted || alreadyDone || !listening || !user) return

    // Only a confirmed submission stops the clock. After a failure it goes on,
    // and at zero the answers stay locked until the student retries.
    submittingRef.current = true
    setSubmitting(true)
    setSubmitError('')

    try {
      // 8D-2: scoring and immutable submission creation happen on the server.
      const response = await submitListeningSecure({
        attemptGeneration,
        listeningId: id,
        answers,
        flaggedQuestions,
        studentNote: studentNote.trim(),
        finishedLate: timeLeft <= 0,
        autoSubmitted: autoSubmit
      })

      const secureData = response?.data || {}
      let reviewSource = secureData.reviewSource
      let secureResult = secureData.result || null

      if (!reviewSource || typeof reviewSource !== 'object') {
        const reviewResponse = await getCompletedObjectiveReview({
          type: 'listening',
          assignmentId: id
        })
        reviewSource = reviewResponse?.data?.source
        secureResult = reviewResponse?.data?.result || secureResult
      }

      if (!reviewSource || typeof reviewSource !== 'object') {
        throw new Error('Secure Listening submission did not return review data.')
      }

      // If another tab submitted first, restore the answers that are actually stored.
      if (secureData.alreadySubmitted === true) {
        const existing = await getStudentVisibleResultSnapshot('listening', id)

        if (!existing.empty) {
          const stored = selectCurrentListeningSubmission(
            existing.docs,
            `${user.uid}_${id}`
          )

          if (!stored) {
            throw new Error('Completed Listening submission could not be resolved.')
          }
          setAnswers(stored.answers || {})
          setFlaggedQuestions(
            Array.isArray(stored.flaggedQuestions) ? stored.flaggedQuestions : []
          )
          setStudentNote(stored.studentNote || '')
          secureResult = stored.result || secureResult
        }

        setAlreadyDone(true)
      }

      if (storageKey) {
        localStorage.removeItem(storageKey)
      }

      const reviewListening = {
        ...reviewSource,
        id: reviewSource.id || id
      }
      const reviewParts = normalizeListeningParts(reviewListening)

      setListening(reviewListening)
      setActivePartId(reviewParts[0]?.id || null)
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
      console.error('Secure Listening submission failed:', error)
      setSubmitError('Submission unconfirmed. Your answers are still on this page. Check your connection and retry.')
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  if (!listening) {
    return (
      <div className="min-h-screen bg-[#faf9f6] flex items-center justify-center px-6">
        <div className="bg-white border border-gray-100 rounded-2xl p-7 max-w-lg w-full text-center shadow-sm">
          {loadError ? (
            <>
              <h1 className="text-xl font-semibold text-gray-900 mb-3">Listening could not be opened</h1>
              <p role="alert" className="text-sm text-red-600 leading-6 mb-5">{loadError}</p>
              <div className="flex flex-col sm:flex-row justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setReloadCount(count => count + 1)}
                  className="bg-purple-600 text-white rounded-xl px-4 py-2.5 text-sm font-medium hover:bg-purple-700"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/student')}
                  className="bg-gray-100 text-gray-700 rounded-xl px-4 py-2.5 text-sm font-medium hover:bg-gray-200"
                >
                  Back to dashboard
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-gray-500 mb-2">Loading Listening homework...</p>
              <p className="text-xs text-gray-400">Please wait while your homework is loading.</p>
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
            ? 'Your previous answers, flags and scratch note were restored. You can edit them before submitting this attempt.'
            : 'This attempt starts fresh. Previous answers, flags and notes remain preserved in your earlier attempt history.'}
        </p>
      </div>
      <span className="text-xs bg-white text-purple-600 border border-purple-100 px-3 py-1.5 rounded-full font-semibold">
        {attemptState.mode === 'reopen_answers' ? 'Reopen Answers' : 'Start Fresh'}
      </span>
    </div>
  )

  return (
    <ListeningExam
      listening={listening}
      media={media}
      answers={answers}
      setAnswers={setAnswers}
      activePartId={activePartId}
      setActivePartId={setActivePartId}
      flaggedQuestions={flaggedQuestions}
      setFlaggedQuestions={setFlaggedQuestions}
      studentNote={studentNote}
      setStudentNote={setStudentNote}
      timeLeft={timeLeft}
      submitted={submitted}
      result={result}
      submitting={submitting}
      onSubmit={handleSubmit}
      locked={submitting || timeLeft <= 0}
      status={(submitError || (submitting && timeLeft <= 0)) && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-amber-900">
          <span>{submitting ? 'Submitting answers…'
            : <>{timeLeft <= 0 ? 'Time is up. Answers are locked.' : 'The timer is still running.'} {submitError}</>}</span>
          {!submitting && (
            <button type="button" onClick={() => handleSubmit(timeLeft <= 0)}
              className="rounded-xl bg-purple-700 px-4 py-2 font-semibold text-white">Retry submission</button>
          )}
        </div>
      )}
      onExit={() => navigate('/student')}
      submitWarning="Submit this attempt? After submission, another attempt requires your teacher to reopen it."
      completedMessage={alreadyDone
        ? 'You already completed this homework. You can review your answers. Your teacher can reopen another attempt if needed.'
        : ''}
      notice={reopenedNotice}
    />
  )
}
