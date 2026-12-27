import { useAttemptGeneration, generationSuffix } from '../hooks/useAttemptGeneration'
import { useEscapeDismiss } from '../hooks/useEscapeDismiss'
import { useEffect, useRef, useState } from 'react'
import { auth, db, functions } from '../firebase'
import { doc, getDoc } from 'firebase/firestore'
import { onAuthStateChanged, signOut } from 'firebase/auth'
import { httpsCallable } from 'firebase/functions'
import { useNavigate, useParams } from 'react-router-dom'
import { getStudentVisibleResultSnapshot, watchStudentVisibleResultDetail } from '../services/studentResultService'
import KeyboardTimer from '../components/KeyboardTimer'
import AiWritingStudentPanel from '../components/AiWritingStudentPanel'
import { isInstitutionWritingStudent } from '../services/aiWritingStudentPolicy'

function countWords(text) {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean).length
}

// Teacher submission is available to approved institutional students across
// schools. The narrower isInstitutionWritingStudent policy is ONLY for the
// Maxima AI pilot, not for normal teacher submissions in other schools.
function canSendWritingToTeacher(profile) {
  return Boolean(profile?.role === 'student' && profile.status === 'approved' &&
    profile.deleted !== true && profile.archived !== true &&
    typeof profile.schoolId === 'string' && profile.schoolId.trim() &&
    profile.schoolId !== 'individual' &&
    (profile.accountType === 'institution' || profile.accountType == null))
}


const submitWritingSecureCall = httpsCallable(functions, 'submitWritingSecure')
const getStudentSubmissionAttemptStateCall = httpsCallable(functions, 'getStudentSubmissionAttemptState')
const getMyAiWritingSubmissionOptionsCall = httpsCallable(functions, 'getMyAiWritingSubmissionOptions')
const evaluateMyAiWritingCall = httpsCallable(functions, 'evaluateMyAiWriting', { timeout: 180000 })

// UI states are advisory. submitWritingSecure remains the authoritative
// source for assignment, AI entitlement and credit/billing decisions.
function getWritingAiActionMessage({ submitting, aiLoading, aiError, expired, canChooseAi,
  aiReason, feedbackEligible, institutionFunded, creditsRemaining, submittingChoice }) {
  if (submitting) {
    return submittingChoice === 'ai'
      ? 'Saving your Writing and requesting AI feedback. Please wait.'
      : 'Saving your Writing for teacher review. Please wait.'
  }
  if (expired) return 'Time is up. Your Writing is being submitted to your teacher; no AI credit will be used.'
  if (aiLoading) return 'Checking AI availability… Send to Teacher is available now.'
  if (aiError) return 'AI availability could not be checked. You can still Send to Teacher.'
  if (!canChooseAi) {
    if (['pilot_off', 'provider_off', 'school_disabled', 'school_off', 'disabled'].includes(aiReason)) {
      return 'AI assessment is not enabled right now. Send to Teacher remains available.'
    }
    return 'No active AI credit or institution-funded assessment is available for this assignment. Send to Teacher remains available.'
  }
  if (!feedbackEligible) {
    return 'AI assessment requires at least 21 words in Task 1 or Task 2. Continue writing, or Send to Teacher now.'
  }
  if (institutionFunded) {
    return 'AI assessment is funded by your institution. Your personal AI credits will not be used.'
  }
  return `${creditsRemaining} personal AI credit${creditsRemaining === 1 ? '' : 's'} available. One credit is used only if a new AI report is saved.`
}

function WritingSubmitActions({ submitting, submittingChoice, canChooseAi, aiLoading, aiError,
  aiReason, feedbackEligible, expired, institutionFunded, creditsRemaining,
  institutionStudent, onChoice }) {
  // B2C/Self-Study integration is deferred. Do not surface a teacher submission
  // or an AI purchase path to an individually enrolled account.
  if (!institutionStudent) {
    return (
      <p role="status" className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
        Individual Self-Study Writing submissions are not available in this phase. Please contact your institution.
      </p>
    )
  }

  const aiEnabled = !submitting && !aiLoading && !expired && !aiError &&
    canChooseAi && feedbackEligible
  const message = getWritingAiActionMessage({ submitting, submittingChoice, aiLoading,
    aiError, expired, canChooseAi, aiReason, feedbackEligible, institutionFunded,
    creditsRemaining })

  return (
    <section className="mt-5 space-y-3 min-w-0" aria-label="Writing submission choices" aria-busy={submitting}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button type="button" onClick={() => onChoice('ai')}
          disabled={!aiEnabled}
          title={!aiEnabled ? message : undefined}
          className="min-h-12 w-full rounded-xl bg-indigo-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none disabled:cursor-not-allowed">
          {submitting && submittingChoice === 'ai' ? 'Submitting for AI…' : '✨ Check with AI'}
        </button>
        <button type="button" onClick={() => onChoice('teacher')}
          disabled={submitting}
          className="min-h-12 w-full rounded-xl bg-purple-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-purple-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-offset-2 disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none disabled:cursor-not-allowed">
          {submitting && submittingChoice !== 'ai' ? 'Sending to Teacher…' : '✉ Send to Teacher'}
        </button>
      </div>
      <p role="status" aria-live="polite" className="text-xs leading-5 text-slate-600">
        {message}
      </p>
    </section>
  )
}

function attemptNumberOfSubmission(submission) {
  const value = Number(submission?.attemptNumber)
  return Number.isInteger(value) && value >= 1 ? value : 1
}

function submittedAtMillis(submission) {
  const parsed = Date.parse(submission?.submittedAt || '')
  return Number.isFinite(parsed) ? parsed : 0
}

function hasMeaningfulWritingAnswers(submission) {
  return Boolean(
    (typeof submission?.task1Answer === 'string' && submission.task1Answer.trim()) ||
    (typeof submission?.task2Answer === 'string' && submission.task2Answer.trim())
  )
}

function selectCurrentWritingSubmission(snapshot) {
  if (!snapshot || snapshot.empty) return null

  return snapshot.docs
    .map(item => ({ ...item.data(), id: item.id }))
    .sort((a, b) => {
      const attemptDifference = attemptNumberOfSubmission(b) - attemptNumberOfSubmission(a)
      if (attemptDifference !== 0) return attemptDifference

      const aMeaningful = hasMeaningfulWritingAnswers(a)
      const bMeaningful = hasMeaningfulWritingAnswers(b)
      if (aMeaningful !== bMeaningful) return aMeaningful ? -1 : 1

      const submittedDifference = submittedAtMillis(b) - submittedAtMillis(a)
      if (submittedDifference !== 0) return submittedDifference

      if ((a.autoSubmitted === true) !== (b.autoSubmitted === true)) {
        return a.autoSubmitted === true ? 1 : -1
      }

      return a.id.localeCompare(b.id)
    })[0]
}

function formatTime(seconds) {
  const m = Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0')

  const s = (seconds % 60).toString().padStart(2, '0')

  return `${m}:${s}`
}

export default function DoWriting() {
  const attemptGeneration = useAttemptGeneration()

  const { id } = useParams()
  const navigate = useNavigate()

  const timerRef = useRef(null)
  const autosaveIntervalRef = useRef(null)
  const draftStatusTimeoutRef = useRef(null)
  const submittingRef = useRef(false)
  // Repair 06: timer ticks and typing must not restart the autosave schedule.
  const latestDraftRef = useRef(null)
  const saveDraftRef = useRef(null)
  const handleSubmitRef = useRef(null)
  const loadedDraftKeyRef = useRef(null)
  const savedDraftKeyRef = useRef(null)
  const autoSubmitAttemptedRef = useRef(false)
  const loadVersionRef = useRef(0)
  const mountedRef = useRef(false)

  const [user, setUser] = useState(null)
  const [isInstitutionStudent, setIsInstitutionStudent] = useState(false)
  const [canSendToTeacher, setCanSendToTeacher] = useState(false)
  const [aiOptions, setAiOptions] = useState({ loading: true, canChooseAi: false, creditsRemaining: 0, institutionFunded: false, reason: '', error: false })
  const [aiSubmitMessage, setAiSubmitMessage] = useState('')
  const [writing, setWriting] = useState(null)
  const [currentTask, setCurrentTask] = useState(1)
  const [task1Answer, setTask1Answer] = useState('')
  const [task2Answer, setTask2Answer] = useState('')
  const [timeLeft, setTimeLeft] = useState(60 * 60)
  const [submitted, setSubmitted] = useState(false)
  const [completedSubmission, setCompletedSubmission] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [submittingChoice, setSubmittingChoice] = useState(null)
  const [alreadyDone, setAlreadyDone] = useState(false)
  const [loading, setLoading] = useState(true)
  const [imageZoomOpen, setImageZoomOpen] = useState(false)
  const [draftStatus, setDraftStatus] = useState('')
  const [draftLoaded, setDraftLoaded] = useState(false)
  const [draftError, setDraftError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [reloadCount, setReloadCount] = useState(0)
  const [attemptState, setAttemptState] = useState(null)

  const draftKey = user ? `writingDraft_${id}_${user.uid}${generationSuffix(attemptGeneration)}` : null

  const writingMode = writing?.contentType || writing?.writingMode || 'full_writing'
  const hasTask1 = writingMode !== 'task2_only'
  const hasTask2 = writingMode !== 'task1_only'
  const isFullWriting = hasTask1 && hasTask2
  const activeTaskLabel = hasTask1 && !hasTask2
    ? 'Task 1'
    : hasTask2 && !hasTask1
      ? 'Task 2'
      : `Task ${currentTask}`

  // The backend authorizes the CURRENT assignment, sponsored funding and
  // credit balance. Client-side values only control presentation; the secure
  // submission callable re-checks everything before saving the AI choice.
  useEffect(() => {
    if (!user?.uid || !writing?.id || writing.id !== id ||
        !isInstitutionStudent || submitted) {
      setAiOptions({ loading: false, canChooseAi: false, creditsRemaining: 0, institutionFunded: false, reason: 'not_institution', error: false })
      return undefined
    }
    let active = true
    setAiOptions({ loading: true, canChooseAi: false, creditsRemaining: 0, institutionFunded: false, reason: '', error: false })
    getMyAiWritingSubmissionOptionsCall({ contentId: id })
      .then(result => {
        if (!active) return
        const value = result?.data || {}
        setAiOptions({ loading: false, canChooseAi: value.canChooseAi === true,
          creditsRemaining: Number.isSafeInteger(value.creditsRemaining) ? value.creditsRemaining : 0,
          institutionFunded: value.institutionFunded === true,
          reason: typeof value.reason === 'string' ? value.reason : '', error: false })
      })
      .catch(error => {
        if (!active) return
        console.warn('AI eligibility could not be loaded; teacher submission remains available.', error?.code || '')
        setAiOptions({ loading: false, canChooseAi: false, creditsRemaining: 0, institutionFunded: false, reason: '', error: true })
      })
    return () => { active = false }
  }, [user?.uid, writing?.id, id, isInstitutionStudent, submitted])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const showDraftStatus = message => {
    if (!mountedRef.current) return

    setDraftStatus(message)

    if (draftStatusTimeoutRef.current) {
      clearTimeout(draftStatusTimeoutRef.current)
    }

    draftStatusTimeoutRef.current = setTimeout(() => {
      if (mountedRef.current) setDraftStatus('')
    }, 2500)
  }

  // Updated after every relevant commit, independently of the save interval.
  useEffect(() => {
    latestDraftRef.current = {
      key: draftKey,
      uid: user?.uid,
      writingId: id,
      ready:
        !loading &&
        draftLoaded &&
        writing?.id === id &&
        loadedDraftKeyRef.current === draftKey,
      completed: submitted || alreadyDone,
      task1Answer,
      task2Answer,
      currentTask,
      timeLeft
    }
  }, [
    draftKey, user?.uid, id, loading, draftLoaded, writing?.id,
    submitted, alreadyDone, task1Answer, task2Answer, currentTask, timeLeft
  ])

  const saveDraftToStorage = (statusMessage = 'Draft saved ✓', silent = false) => {
    const snapshot = latestDraftRef.current

    if (
      !snapshot?.key ||
      !snapshot.ready ||
      snapshot.completed ||
      submittingRef.current ||
      auth.currentUser?.uid !== snapshot.uid
    ) return false

    const hasContent =
      snapshot.task1Answer.trim() ||
      snapshot.task2Answer.trim()

    // Save cleared text too, so a previously saved answer cannot reappear.
    if (!hasContent && savedDraftKeyRef.current !== snapshot.key) {
      if (!silent) showDraftStatus('Nothing to save yet')
      return false
    }

    const draft = {
      writingId: snapshot.writingId,
      task1Answer: snapshot.task1Answer,
      task2Answer: snapshot.task2Answer,
      currentTask: snapshot.currentTask,
      timeLeft: Math.max(Number(snapshot.timeLeft) || 0, 0),
      savedAt: new Date().toISOString()
    }

    try {
      localStorage.setItem(snapshot.key, JSON.stringify(draft))
      savedDraftKeyRef.current = snapshot.key

      if (!silent && mountedRef.current) {
        setDraftError('')
        if (statusMessage) showDraftStatus(statusMessage)
      }

      return true
    } catch (error) {
      console.warn('Could not save writing draft:', error)

      if (!silent && mountedRef.current) {
        setDraftStatus('')
        setDraftError(
          'Draft could not be saved on this browser. Keep this page open and copy your text before leaving.'
        )
      }

      return false
    }
  }

  useEffect(() => {
    saveDraftRef.current = saveDraftToStorage
  })

  useEffect(() => {
    let active = true

    const unsub = onAuthStateChanged(auth, async currentUser => {
      const loadVersion = ++loadVersionRef.current
      const isCurrentLoad = () => active && loadVersionRef.current === loadVersion

      loadedDraftKeyRef.current = null
      savedDraftKeyRef.current = null
      autoSubmitAttemptedRef.current = false
      submittingRef.current = false
      setLoading(true)
      setDraftLoaded(false)
      setSubmitted(false)
      setSubmitting(false)
      setSubmittingChoice(null)
      setAlreadyDone(false)
      setTask1Answer('')
      setTask2Answer('')
      setDraftStatus('')
      setDraftError('')
      setLoadError('')
      setImageZoomOpen(false)
      setWriting(null)
      setAttemptState(null)
      setCompletedSubmission(null)
      setIsInstitutionStudent(false)
      setCanSendToTeacher(false)
      setAiSubmitMessage('')

      if (!currentUser) {
        setUser(null)
        navigate('/login')
        return
      }

      try {
      const profileSnap = await getDoc(doc(db, 'users', currentUser.uid))
      if (!isCurrentLoad()) return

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
      setIsInstitutionStudent(isInstitutionWritingStudent(profile))
      setCanSendToTeacher(canSendWritingToTeacher(profile))

      // Stage 16F-F: studentAccess is the canonical standalone entitlement.
      const accessId = `${currentUser.uid}_writing_${id}`
      let accessSnap

      try {
        accessSnap = await getDoc(doc(db, 'studentAccess', accessId))
      } catch (accessError) {
        if (!isCurrentLoad()) return

        if (accessError?.code === 'permission-denied') {
          setLoadError('This Writing homework is not assigned to you.')
          setLoading(false)
          return
        }

        throw accessError
      }

      if (!isCurrentLoad()) return

      if (!accessSnap.exists()) {
        setLoadError('This Writing homework is not assigned to you.')
        setLoading(false)
        return
      }

      const access = accessSnap.data() || {}

      if (
        access.uid !== currentUser.uid ||
        access.contentType !== 'writing' ||
        access.contentId !== id ||
        access.status !== 'active'
      ) {
        setLoadError('This Writing homework is not active. Return to the dashboard and ask your teacher to check the assignment if you think this is a mistake.')
        setLoading(false)
        return
      }

      const snap = await getDoc(doc(db, 'writingHomeworks', id))
      if (!isCurrentLoad()) return

      if (!snap.exists()) {
        setLoadError('Writing homework was not found. It may have been removed or archived by your teacher.')
        setLoading(false)
        return
      }

      const data = {
        id: snap.id,
        ...snap.data()
      }

      const mode = data.contentType || data.writingMode || 'full_writing'
      const defaultMinutes = mode === 'task1_only'
        ? 20
        : mode === 'task2_only'
          ? 40
          : 60

      setWriting(data)
      setCurrentTask(mode === 'task2_only' ? 2 : 1)
      setTimeLeft((data.timeLimit || defaultMinutes) * 60)

      const attemptResponse = await getStudentSubmissionAttemptStateCall({
        contentType: 'writing',
        contentId: id
      })
      if (!isCurrentLoad()) return

      const secureAttemptState = attemptResponse?.data || { open: false, currentAttemptNumber: 0 }
      // An open retake can resume through the dedicated attempt-state call,
      // but previous submitted answers must never be fetched during the lock.
      const existing = secureAttemptState.open
        ? null
        : await getStudentVisibleResultSnapshot('writing', id)
      if (!isCurrentLoad()) return
      const currentSubmission = selectCurrentWritingSubmission(existing)
      setAttemptState(secureAttemptState)

      if (secureAttemptState.open === true) {
        const resume = secureAttemptState.mode === 'reopen_answers'
          ? (secureAttemptState.resume || {})
          : {}

        setAlreadyDone(false)
        setSubmitted(false)
        setCompletedSubmission(null)
        setTask1Answer(typeof resume.task1Answer === 'string' ? resume.task1Answer : '')
        setTask2Answer(typeof resume.task2Answer === 'string' ? resume.task2Answer : '')
        setCurrentTask(mode === 'task2_only' ? 2 : 1)
        setTimeLeft((data.timeLimit || defaultMinutes) * 60)

        // A reopened attempt is initialized from authoritative server state.
        // Do not let a stale browser draft from the previous attempt override it.
        const reopenedDraftKey = `writingDraft_${id}_${currentUser.uid}`
        if (reopenedDraftKey) {
          try {
            localStorage.removeItem(reopenedDraftKey)
          } catch (draftCleanupError) {
            console.warn('Could not clear stale writing draft for reopened attempt:', draftCleanupError)
          }
        }
        loadedDraftKeyRef.current = reopenedDraftKey
        savedDraftKeyRef.current = null
        setDraftLoaded(true)
      } else if (currentSubmission) {
        setAlreadyDone(true)
        setSubmitted(true)
        setCompletedSubmission(currentSubmission)
        setTask1Answer(currentSubmission.task1Answer || '')
        setTask2Answer(currentSubmission.task2Answer || '')
      }

      setLoading(false)
      } catch (error) {
        console.error('Could not load writing homework:', error)
        if (isCurrentLoad()) {
          setLoadError(
            error?.code === 'permission-denied'
              ? 'Writing access was denied. This homework may no longer be assigned to you.'
              : 'Writing homework could not be loaded. Check your connection and retry.'
          )
          setLoading(false)
        }
      }
    })

    return () => {
      active = false
      loadVersionRef.current++
      unsub()
    }
  }, [id, navigate, reloadCount])

  useEffect(() => {
    if (!draftKey || loading || submitted || alreadyDone || draftLoaded) return
    if (writing?.id !== id || loadedDraftKeyRef.current === draftKey) return

    // Protect restoration from duplicate effects and from saving a blank form.
    loadedDraftKeyRef.current = draftKey

    try {
      const savedDraft = localStorage.getItem(draftKey)

      if (savedDraft) {
        const draft = JSON.parse(savedDraft)

        if (
          !draft ||
          typeof draft !== 'object' ||
          Array.isArray(draft) ||
          (draft.writingId && draft.writingId !== id) ||
          (draft.task1Answer !== undefined && typeof draft.task1Answer !== 'string') ||
          (draft.task2Answer !== undefined && typeof draft.task2Answer !== 'string')
        ) {
          throw new Error('Invalid writing draft format.')
        }

        const hasContent = draft.task1Answer?.trim() || draft.task2Answer?.trim()
        const hasSavedTime =
          typeof draft.timeLeft === 'number' &&
          Number.isFinite(draft.timeLeft) &&
          draft.timeLeft >= 0

        if (hasContent || hasSavedTime) {
          const restore = window.confirm(
            'A saved writing draft was found. Do you want to restore it?'
          )

          if (restore) {
            setTask1Answer(draft.task1Answer || '')
            setTask2Answer(draft.task2Answer || '')
            const restoredTask = Number(draft.currentTask) === 2 ? 2 : 1
            setCurrentTask(
              writingMode === 'task2_only'
                ? 2
                : writingMode === 'task1_only'
                  ? 1
                  : restoredTask
            )

            if (hasSavedTime) {
              // A saved zero must not grant a fresh timer on reopening.
              const defaultMinutes = writingMode === 'task1_only'
                ? 20
                : writingMode === 'task2_only' ? 40 : 60
              const maximumSeconds = (Number(writing.timeLimit) || defaultMinutes) * 60
              setTimeLeft(Math.min(Math.floor(draft.timeLeft), maximumSeconds))
            }

            savedDraftKeyRef.current = draftKey
            showDraftStatus('Draft restored ✓')
          }
        }
      }
    } catch (error) {
      console.warn('Could not restore writing draft:', error)
      setDraftError(
        'The saved draft could not be read on this browser. Your writing page is still available; keep a separate copy of your text.'
      )
    } finally {
      setDraftLoaded(true)
    }
  }, [draftKey, loading, submitted, alreadyDone, draftLoaded, writingMode, writing, id])

  useEffect(() => {
    handleSubmitRef.current = handleSubmit
  })

  const timerActive =
    !loading && draftLoaded && !submitted && !alreadyDone &&
    !submitting && writing?.id === id && timeLeft > 0

  useEffect(() => {
    if (!timerActive) return

    const intervalId = setInterval(() => {
      if (submittingRef.current) return
      // No submission or other side effect inside a state updater.
      setTimeLeft(prev => Math.max(prev - 1, 0))
    }, 1000)
    timerRef.current = intervalId

    return () => {
      clearInterval(intervalId)
      if (timerRef.current === intervalId) timerRef.current = null
    }
  }, [timerActive, draftKey])

  useEffect(() => {
    if (
      loading || !draftLoaded || submitted || alreadyDone || submitting ||
      writing?.id !== id || timeLeft > 0 || autoSubmitAttemptedRef.current
    ) return

    autoSubmitAttemptedRef.current = true
    // The ref is refreshed every commit, so the last typed words are included.
    handleSubmitRef.current?.(true)
  }, [loading, draftLoaded, submitted, alreadyDone, submitting, writing?.id, id, timeLeft])

  useEffect(() => {
    if (
      !draftKey || loading || submitted || alreadyDone ||
      submitting || !draftLoaded || writing?.id !== id
    ) return

    // Fixed cadence: neither typing nor timer updates reset this interval.
    const intervalId = setInterval(() => {
      saveDraftRef.current?.('Draft saved ✓')
    }, 8000)
    autosaveIntervalRef.current = intervalId

    return () => {
      clearInterval(intervalId)
      if (autosaveIntervalRef.current === intervalId) autosaveIntervalRef.current = null
    }
  }, [draftKey, loading, submitted, alreadyDone, submitting, draftLoaded, writing?.id, id])

  useEscapeDismiss(() => {
    if (!imageZoomOpen) return false
    setImageZoomOpen(false)
    return true
  })

  useEffect(() => {
    const saveLatestSilently = () => {
      if (latestDraftRef.current?.key !== draftKey) return
      saveDraftRef.current?.('', true)
    }

    const handleBeforeUnload = event => {
      const snapshot = latestDraftRef.current
      if (!snapshot?.ready || snapshot.completed || snapshot.key !== draftKey) return
      if (auth.currentUser?.uid !== snapshot.uid) return

      saveLatestSilently()
      const hasContent = snapshot.task1Answer.trim() || snapshot.task2Answer.trim()

      if (hasContent || submittingRef.current) {
        event.preventDefault()
        event.returnValue = ''
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') saveLatestSilently()
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    window.addEventListener('pagehide', saveLatestSilently)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
      window.removeEventListener('pagehide', saveLatestSilently)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      // Also cover navigation inside the app, which has no beforeunload event.
      saveLatestSilently()
    }
  }, [draftKey])

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
      if (autosaveIntervalRef.current) clearInterval(autosaveIntervalRef.current)
      if (draftStatusTimeoutRef.current) clearTimeout(draftStatusTimeoutRef.current)
    }
  }, [])

  useEffect(() => {
    if (!user || !submitted || !completedSubmission?.id) return undefined

    return watchStudentVisibleResultDetail(
      'writing', id,
      snapshot => {
        const data = selectCurrentWritingSubmission(snapshot)
        if (!data || data.id !== completedSubmission.id) return
        setCompletedSubmission(data)
        setAlreadyDone(true)
        setTask1Answer(data.task1Answer || '')
        setTask2Answer(data.task2Answer || '')
      },
      error => {
        console.warn('Could not refresh writing review:', error)
        if (['permission-denied', 'functions/permission-denied',
          'failed-precondition', 'functions/failed-precondition',
          'not-found', 'functions/not-found'].includes(error?.code)) {
          setLoadError('This Writing result is no longer available. Return to your dashboard.')
        }
      }
    )
  }, [user, submitted, completedSubmission?.id])

  const saveDraftNow = () => {
    saveDraftToStorage('Draft saved ✓')
  }

  const clearDraft = (key = draftKey) => {
    if (!key) return

    try {
      localStorage.removeItem(key)
      if (savedDraftKeyRef.current === key) savedDraftKeyRef.current = null
    } catch (error) {
      // A successful Firestore submission must not become a failed submit
      // just because this browser refused to remove its local draft.
      console.warn('Writing submitted; local draft cleanup failed:', error)
    }
  }

  const handleSubmit = async (autoSubmit = false, selectedChoice = 'teacher') => {
    if (
      submittingRef.current || submitted || alreadyDone || loading ||
      !draftLoaded || !user || !writing || writing.id !== id ||
      !canSendToTeacher || auth.currentUser?.uid !== user.uid
    ) return

    const expired = timeLeft <= 0
    const aiRequested = !autoSubmit && !expired && selectedChoice === 'ai'
    if (aiRequested && (!isInstitutionStudent || aiOptions.loading || !aiOptions.canChooseAi)) {
      alert('AI access is not available. Please choose Send to Teacher.')
      return
    }
    if (aiRequested && !(
      (hasTask1 && countWords(task1Answer) >= 21) ||
      (hasTask2 && countWords(task2Answer) >= 21)
    )) {
      alert('AI assessment needs at least 21 words for either task. Continue writing, or choose Send to Teacher without AI.')
      return
    }

    if (!autoSubmit && !expired) {
      // A short or blank response never prevents finishing and teacher review.
      // No paid AI evaluation can occur below the independent backend limits.
      const nextAttemptNumber = Number(attemptState?.nextAttemptNumber) || 0
      const confirmationText = attemptState?.open === true && nextAttemptNumber > 1
        ? `Submit Writing Attempt ${nextAttemptNumber} to ${aiRequested ? 'AI' : 'your teacher'}?`
        : aiRequested ? 'Submit this Writing for AI evaluation?' : 'Send this Writing to your teacher?'

      const shortTasks = [
        hasTask1 && countWords(task1Answer) < 21 ? `Task 1: ${countWords(task1Answer)}/21 words` : null,
        hasTask2 && countWords(task2Answer) < 21 ? `Task 2: ${countWords(task2Answer)}/21 words` : null
      ].filter(Boolean)
      const warning = aiRequested && shortTasks.length
        ? `\n\nToo short for AI feedback:\n${shortTasks.join('\n')}\n\nOnly eligible tasks will be evaluated. Choose Cancel to continue writing or Send to Teacher to submit without AI.`
        : ''
      const ok = window.confirm(confirmationText + warning)
      if (!ok) return
    }

    // Keep a recovery copy before the network request; do not delete on failure.
    saveDraftToStorage('', true)
    const submittedDraftKey = draftKey
    const submissionVersion = loadVersionRef.current
    submittingRef.current = true
    setSubmitting(true)
    setSubmittingChoice(aiRequested ? 'ai' : 'teacher')
    const expectedAttemptNumber = attemptState?.open === true
      ? (Number(attemptState.nextAttemptNumber) || 2)
      : 1

    try {
      const response = await submitWritingSecureCall({
        attemptGeneration,
        writingId: id,
        task1Answer,
        task2Answer,
        finishedLate: expired,
        autoSubmitted: autoSubmit || expired,
        aiReviewChoice: aiRequested ? 'ai' : 'teacher'
      })

      const secureData = response?.data || {}
      const storedSubmission = secureData.submission && typeof secureData.submission === 'object'
        ? secureData.submission
        : null

      if (!storedSubmission?.id) {
        throw new Error('Secure Writing submission did not return the stored submission.')
      }

      if (latestDraftRef.current?.key === submittedDraftKey) {
        latestDraftRef.current.completed = true
      }
      clearDraft(submittedDraftKey)

      if (mountedRef.current && loadVersionRef.current === submissionVersion) {
        setCompletedSubmission(storedSubmission)
        setTask1Answer(storedSubmission.task1Answer || '')
        setTask2Answer(storedSubmission.task2Answer || '')
        setAttemptState({
          open: false,
          currentAttemptNumber: Number(secureData.attemptNumber) || attemptNumberOfSubmission(storedSubmission)
        })
        setAlreadyDone(secureData.alreadySubmitted === true)
        setSubmitted(true)
        submittingRef.current = false
        setSubmitting(false)
        setSubmittingChoice(null)
      }
      // A single Check with AI click submits first, then starts the existing
      // idempotent credit evaluator. Institution-funded submissions are handled
      // by the guarded trigger; NEVER call the personal-credit API for them.
      if (!secureData.alreadySubmitted &&
          storedSubmission.aiReviewChoice === 'ai' &&
          storedSubmission.aiBillingMode === 'student_credit') {
        setAiSubmitMessage('AI evaluation requested. Your submission is saved.')
        void evaluateMyAiWritingCall({ context: 'homework', contentId: id })
          .then(() => { if (mountedRef.current) setAiSubmitMessage('AI report is ready. Refresh AI status below.') })
          .catch(error => {
            console.warn('Writing saved, but AI evaluation could not be completed:', error?.code || '')
            if (mountedRef.current) setAiSubmitMessage(
              'Writing saved. AI evaluation was not confirmed. Your teacher can still review it; please contact the school if necessary.'
            )
          })
      } else if (storedSubmission.aiReviewChoice === 'ai') {
        setAiSubmitMessage('Writing saved. Institution-funded AI assessment will run if the pilot is active.')
      } else {
        setAiSubmitMessage('Writing saved for teacher review. No AI credit was requested.')
      }
    } catch (error) {
      console.error('Secure Writing submission failed:', error)

      // If the request reached the server but the response was lost, recover the
      // durable current submission instead of inviting a duplicate submit.
      try {
        const existing = await getStudentVisibleResultSnapshot('writing', id)
        const durableSubmission = selectCurrentWritingSubmission(existing)

        if (
          durableSubmission &&
          submittedAtMillis(durableSubmission) > 0 &&
          attemptNumberOfSubmission(durableSubmission) >= expectedAttemptNumber
        ) {
          if (latestDraftRef.current?.key === submittedDraftKey) {
            latestDraftRef.current.completed = true
          }
          clearDraft(submittedDraftKey)

          if (mountedRef.current && loadVersionRef.current === submissionVersion) {
            setCompletedSubmission(durableSubmission)
            setTask1Answer(durableSubmission.task1Answer || '')
            setTask2Answer(durableSubmission.task2Answer || '')
            setAttemptState({
              open: false,
              currentAttemptNumber: attemptNumberOfSubmission(durableSubmission)
            })
            setAlreadyDone(true)
            setSubmitted(true)
            submittingRef.current = false
            setSubmitting(false)
            setSubmittingChoice(null)
          }
          if (durableSubmission.aiReviewChoice === 'ai' &&
              durableSubmission.aiBillingMode === 'student_credit') {
            // The submission is already durable; retry the idempotent credit
            // evaluator rather than attempting a second submission.
            void evaluateMyAiWritingCall({ context: 'homework', contentId: id })
              .catch(error => {
                console.warn('Recovered submission, AI request could not be confirmed:', error?.code || '')
                if (mountedRef.current) setAiSubmitMessage('Writing saved, but AI evaluation was not confirmed. Please contact your school.')
              })
          }
          return
        }
      } catch (lookupError) {
        console.warn('Could not verify an existing writing submission:', lookupError)
      }

      if (mountedRef.current && loadVersionRef.current === submissionVersion) {
        alert('Could not submit your writing. Please try again.')
        submittingRef.current = false
        setSubmitting(false)
        setSubmittingChoice(null)
        // Submitting=false restarts autosave and, if time remains, the timer.
        // At zero the retry is manual, avoiding repeated automatic requests.
      }
    }
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#faf9f6] flex items-center justify-center px-6">
        <div className="bg-white border border-red-100 rounded-2xl p-7 max-w-lg w-full text-center shadow-sm">
          <h1 className="text-xl font-semibold text-gray-900 mb-3">Writing could not be opened</h1>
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
        </div>
      </div>
    )
  }

  if (loading || !writing || writing.id !== id) {
    return (
      <div className="min-h-screen bg-[#faf9f6] flex items-center justify-center">
        <p className="text-gray-400">Loading...</p>
      </div>
    )
  }

  if (submitted) {
    const review = completedSubmission?.review || null
    const reviewed = Boolean(completedSubmission?.reviewed && review)

    return (
      <div className="min-h-screen bg-[#faf9f6]">
        <nav className="flex justify-between items-center px-8 py-4 bg-white border-b border-gray-100">
          <img src="/1.png" alt="Maxima" className="h-14 object-contain" />

          <button
            onClick={() => navigate('/student')}
            className="text-sm text-gray-400 hover:text-gray-600"
          >
            ← Back to dashboard
          </button>
        </nav>

        <div className="max-w-3xl mx-auto px-6 py-16">
          <div className="bg-white border border-gray-100 rounded-2xl p-8 text-center">
            <div className="text-4xl mb-4">{reviewed ? '📝' : '✅'}</div>

            <h1 className="text-2xl font-bold text-gray-900 mb-2">
              {reviewed ? 'Writing Reviewed' : 'Writing Submitted'}
            </h1>

            <p className="text-gray-500 text-sm mb-6">
              {reviewed
                ? `Your teacher has reviewed this ${isFullWriting ? 'Writing test' : activeTaskLabel}.`
                : completedSubmission?.aiReviewChoice === 'ai'
                  ? 'Your Writing was submitted for AI assessment. Results will appear below when ready.'
                  : 'Your teacher will review your writing answer.'}
            </p>

            {alreadyDone && (
              <p className="text-amber-600 text-sm bg-amber-50 rounded-xl py-2 px-4 mb-6">
                You already completed this writing homework. You can review your submitted answers. If another attempt is needed, your teacher can reopen it.
              </p>
            )}

            {reviewed ? (
              <div className={`grid grid-cols-1 ${isFullWriting ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-3 mb-6`}>
                {hasTask1 && (
                  <div className="bg-purple-50 rounded-xl p-4">
                    <p className="text-xs text-gray-500 mb-1">Task 1 Band</p>
                    <p className="text-2xl font-bold text-purple-600">
                      {review?.task1Band || '-'}
                    </p>
                  </div>
                )}

                {hasTask2 && (
                  <div className="bg-indigo-50 rounded-xl p-4">
                    <p className="text-xs text-gray-500 mb-1">Task 2 Band</p>
                    <p className="text-2xl font-bold text-indigo-600">
                      {review?.task2Band || '-'}
                    </p>
                  </div>
                )}

                <div className="bg-green-50 rounded-xl p-4">
                  <p className="text-xs text-gray-500 mb-1">Overall Band</p>
                  <p className="text-2xl font-bold text-green-600">
                    {review?.overall || '-'}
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

            {aiSubmitMessage && <p role="status" className="mb-4 rounded-xl bg-indigo-50 p-3 text-sm text-indigo-800">{aiSubmitMessage}</p>}

            {isInstitutionStudent && completedSubmission?.id && (
              <AiWritingStudentPanel
                key={`${user?.uid || ''}:${id}:${completedSubmission.id}`}
                contentId={id}
                submittedChoice={completedSubmission.aiReviewChoice || 'teacher'}
                submittedBillingMode={completedSubmission.aiBillingMode || 'none'}
                attemptNumber={attemptNumberOfSubmission(completedSubmission)}
                wordCounts={{
                  task1Enabled: hasTask1,
                  task2Enabled: hasTask2,
                  task1: countWords(completedSubmission.task1Answer || ''),
                  task2: countWords(completedSubmission.task2Answer || '')
                }}
              />
            )}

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
                  {reviewed && (
                    <div className="bg-green-50 rounded-lg p-3 mt-3">
                      <p className="text-xs font-semibold text-green-700 mb-1">Teacher feedback</p>
                      <p className="text-sm text-green-900 whitespace-pre-wrap">
                        {review?.task1Feedback || 'No feedback.'}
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
                  {reviewed && (
                    <div className="bg-green-50 rounded-lg p-3 mt-3">
                      <p className="text-xs font-semibold text-green-700 mb-1">Teacher feedback</p>
                      <p className="text-sm text-green-900 whitespace-pre-wrap">
                        {review?.task2Feedback || 'No feedback.'}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {reviewed && (
              <div className="bg-purple-50 rounded-xl p-4 mb-6 text-left">
                <p className="text-xs font-semibold text-purple-700 mb-1">General Feedback</p>
                <p className="text-sm text-purple-900 whitespace-pre-wrap">
                  {review?.generalFeedback || 'No general feedback.'}
                </p>
              </div>
            )}

            <button
              onClick={() => navigate('/student')}
              className="bg-purple-600 text-white rounded-xl px-6 py-3 text-sm font-medium"
            >
              Back to dashboard
            </button>
          </div>
        </div>
      </div>
    )
  }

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

          {draftStatus && (
            <span
              className={`text-xs px-3 py-1.5 rounded-full ${
                draftStatus === 'Saving...'
                  ? 'bg-amber-50 text-amber-600'
                  : 'bg-blue-50 text-blue-600'
              }`}
            >
              {draftStatus}
            </span>
          )}

          <button
            onClick={saveDraftNow}
            disabled={!draftLoaded || submitting}
            className="text-xs bg-gray-100 text-gray-600 px-3 py-2 rounded-xl hover:bg-gray-200 disabled:opacity-60"
          >
            Save draft
          </button>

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

      {attemptState?.open === true && (
        <div className="mx-6 mt-4 rounded-xl border border-purple-200 bg-purple-50 px-4 py-3 text-sm text-purple-800">
          <span className="font-semibold">Writing Attempt {attemptState.nextAttemptNumber || 2}</span>
          {' · '}
          {attemptState.mode === 'reopen_answers'
            ? 'Your previous answers were restored. The timer has restarted for this new attempt.'
            : 'A fresh attempt was opened. The timer has restarted and previous answers were not copied.'}
        </div>
      )}

      {draftError && (
        <div role="alert" className="mx-6 mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {draftError}
        </div>
      )}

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
                disabled={!draftLoaded || submitting || timeLeft <= 0}
                onChange={e => setTask1Answer(e.target.value)}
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
                <WritingSubmitActions
                  submitting={submitting}
                  submittingChoice={submittingChoice}
                  aiLoading={aiOptions.loading}
                  aiError={aiOptions.error}
                  aiReason={aiOptions.reason}
                  canChooseAi={aiOptions.canChooseAi}
                  feedbackEligible={(hasTask1 && task1Words >= 21) || (hasTask2 && task2Words >= 21)}
                  expired={timeLeft <= 0}
                  institutionFunded={aiOptions.institutionFunded}
                  creditsRemaining={aiOptions.creditsRemaining}
                  institutionStudent={canSendToTeacher}
                  onChoice={choice => handleSubmit(false, choice)}
                />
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
                disabled={!draftLoaded || submitting || timeLeft <= 0}
                onChange={e => setTask2Answer(e.target.value)}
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
              <WritingSubmitActions
                  submitting={submitting}
                  submittingChoice={submittingChoice}
                  aiLoading={aiOptions.loading}
                  aiError={aiOptions.error}
                  aiReason={aiOptions.reason}
                  canChooseAi={aiOptions.canChooseAi}
                  feedbackEligible={(hasTask1 && task1Words >= 21) || (hasTask2 && task2Words >= 21)}
                  expired={timeLeft <= 0}
                  institutionFunded={aiOptions.institutionFunded}
                  creditsRemaining={aiOptions.creditsRemaining}
                  institutionStudent={canSendToTeacher}
                  onChoice={choice => handleSubmit(false, choice)}
              />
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