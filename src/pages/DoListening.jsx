import { useAttemptGeneration, generationSuffix } from '../hooks/useAttemptGeneration'
import { useCallback, useState, useEffect, useRef } from 'react'
import { auth, db, functions } from '../firebase'
import { doc, getDoc, getDocFromServer } from 'firebase/firestore'
import { onAuthStateChanged, signOut } from 'firebase/auth'
import { httpsCallable } from 'firebase/functions'
import { useNavigate, useParams } from 'react-router-dom'
import { getStudentVisibleResultSnapshot } from '../services/studentResultService'
import KeyboardTimer from '../components/KeyboardTimer'
import { objectiveAccuracy, getListeningBand, scoreMultipleAnswers, normalizeIELTSListeningAnswer, isIELTSListeningBlankCorrect, answerStatus, typedAnswerProps } from '../services/ieltsObjectiveScoring'
import { loadPrivateListeningMedia } from '../services/privateListeningMedia'

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')

const submitListeningSecure = httpsCallable(functions, 'submitListeningSecure')
const getCompletedObjectiveReview = httpsCallable(functions, 'getCompletedObjectiveReview')
const getStudentSubmissionAttemptState = httpsCallable(
  functions,
  'getStudentSubmissionAttemptState'
)

function normalizeListeningParts(listening) {
  if (Array.isArray(listening?.parts) && listening.parts.length) {
    return listening.parts.map((part, index) => {
      const partId = part.id || `part-${index + 1}`
      const partTitle = part.title || `Part ${index + 1}`

      return {
        ...part,
        id: partId,
        title: partTitle,
        instructions: part.instructions || '',
        questions: (part.questions || []).map(question => ({
          ...question,
          partId: question.partId || partId,
          partTitle: question.partTitle || partTitle
        }))
      }
    })
  }

  return [
    {
      id: 'listening-main',
      title: 'Listening Questions',
      instructions: listening?.instructions || '',
      questions: Array.isArray(listening?.questions)
        ? listening.questions
        : []
    }
  ]
}

function getListeningQuestionImage(question, secureMaps = {}) {
  if (question?.mapImageStoragePath) {
    return secureMaps[`${question.partId || ''}::${question.id}`] || ''
  }
  return (
    question?.mapImage ||
    question?.mapImageUrl ||
    question?.image ||
    question?.imageUrl ||
    ''
  )
}

function getListeningQuestionCount(question) {
  if (question.type === 'table' || question.type === 'note') {
    let count = 0

    question.rows?.forEach(row => {
      row.cells?.forEach(cell => {
        if (cell.type === 'blank') count++
      })
    })

    return count || 1
  }

  if (question.type === 'listeningCompletion') {
    let count = 0

    question.sections?.forEach(section => {
      section.parts?.forEach(part => {
        if (part.type === 'blank') count++
      })
    })

    return count || 1
  }

  if (question.type === 'map') {
    return question.mapItems?.length || 0
  }

  if (question.type === 'matching') {
    return question.matchingItems?.length || 0
  }

  if (question.type === 'mcq' && question.mode === 'multi') {
    return question.answerCount || question.answers?.length || 2
  }

  return 1
}

function getPartQuestionTotal(part) {
  return (part.questions || []).reduce(
    (sum, question) => sum + getListeningQuestionCount(question),
    0
  )
}

function getTotalListeningQuestionCount(parts) {
  return (parts || []).reduce(
    (sum, part) => sum + getPartQuestionTotal(part),
    0
  )
}

function getQuestionDisplayNumbers(parts, partId, targetQuestion) {
  let number = 1

  for (const part of parts || []) {
    for (const question of part.questions || []) {
      if (question.id === targetQuestion?.id) {
        if (question.type === 'table' || question.type === 'note') {
          const numbers = []

          for (const row of question.rows || []) {
            for (let index = 0; index < (row.cells || []).length; index++) {
              const cell = row.cells[index]
              if (cell.type !== 'blank') continue
              numbers.push(getManualQuestionNumber(cell) || number)
              number++
            }
          }

          return numbers
        }

        if (question.type === 'listeningCompletion') {
          const numbers = []

          for (const section of question.sections || []) {
            for (const item of section.parts || []) {
              if (item.type !== 'blank') continue
              numbers.push(getManualQuestionNumber(item) || number)
              number++
            }
          }

          return numbers
        }

        if (question.type === 'map') {
          return (question.mapItems || []).map(item => {
            const displayNumber = getManualQuestionNumber(item) || number
            number++
            return displayNumber
          })
        }

        if (question.type === 'matching') {
          return (question.matchingItems || []).map(item => {
            const displayNumber = getManualQuestionNumber(item) || number
            number++
            return displayNumber
          })
        }

        if (question.type === 'mcq' && question.mode === 'multi') {
          const count = question.answerCount || question.answers?.length || 2
          const first = getManualQuestionNumber(question) || number
          const firstAsNumber = Number(first)

          if (Number.isFinite(firstAsNumber)) {
            return Array.from({ length: count }, (_, index) => firstAsNumber + index)
          }

          return [first]
        }

        return [getManualQuestionNumber(question) || number]
      }

      number += getListeningQuestionCount(question)
    }
  }

  return []
}

function getQuestionRangeLabel(parts, partId, questionIndex) {
  const part = (parts || []).find(item => item.id === partId)
  const question = part?.questions?.[questionIndex]
  const numbers = getQuestionDisplayNumbers(parts, partId, question)

  if (numbers.length > 1) {
    return `Q${numbers[0]}-${numbers[numbers.length - 1]}`
  }

  if (numbers.length === 1) {
    return `Q${numbers[0]}`
  }

  return `Q${questionIndex + 1}`
}

function getSingleQuestionNumber(parts, partId, questionId) {
  let number = 1

  for (const part of parts || []) {
    for (const question of part.questions || []) {
      if (question.id === questionId) {
        return getManualQuestionNumber(question) || number
      }

      number += getListeningQuestionCount(question)
    }
  }

  return number
}

function getMapQuestionNumber(parts, partId, questionId, itemId) {
  let number = 1

  for (const part of parts || []) {
    for (const question of part.questions || []) {
      if (question.id === questionId) {
        for (const item of question.mapItems || []) {
          if (part.id === partId && item.id === itemId) {
            return getManualQuestionNumber(item) || number
          }

          number++
        }

        return number
      }

      number += getListeningQuestionCount(question)
    }
  }

  return number
}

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


function getManualQuestionNumber(item) {
  const value =
    item?.questionNumber ||
    item?.questionNo ||
    item?.qNumber ||
    item?.manualQuestionNumber ||
    item?.displayNumber ||
    ''

  return value?.toString().trim() || null
}

function getBlankQuestionNumber(parts, partId, questionId, rowId, cellIndex) {
  let number = 1

  for (const part of parts || []) {
    for (const question of part.questions || []) {
      if (question.id === questionId) {
        for (const row of question.rows || []) {
          for (let index = 0; index < (row.cells || []).length; index++) {
            const cell = row.cells[index]

            if (cell.type !== 'blank') continue

            if (part.id === partId && row.id === rowId && index === cellIndex) {
              return getManualQuestionNumber(cell) || number
            }

            number++
          }
        }

        return number
      }

      number += getListeningQuestionCount(question)
    }
  }

  return number
}

function getCompletionBlankQuestionNumber(parts, partId, questionId, sectionId, itemId) {
  let number = 1

  for (const part of parts || []) {
    for (const question of part.questions || []) {
      if (question.id === questionId) {
        for (const section of question.sections || []) {
          for (const item of section.parts || []) {
            if (item.type !== 'blank') continue

            if (part.id === partId && section.id === sectionId && item.id === itemId) {
              return getManualQuestionNumber(item) || number
            }

            number++
          }
        }

        return number
      }

      number += getListeningQuestionCount(question)
    }
  }

  return number
}

function getMatchingQuestionNumber(parts, partId, questionId, itemId) {
  let number = 1

  for (const part of parts || []) {
    for (const question of part.questions || []) {
      if (question.id === questionId) {
        for (const item of question.matchingItems || []) {
          if (part.id === partId && item.id === itemId) {
            return getManualQuestionNumber(item) || number
          }

          number++
        }

        return number
      }

      number += getListeningQuestionCount(question)
    }
  }

  return number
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
  const [result, setResult] = useState(null)
  const [alreadyDone, setAlreadyDone] = useState(false)
  const [flaggedQuestions, setFlaggedQuestions] = useState([])
  const [studentNote, setStudentNote] = useState('')
  const [showQuestionMap, setShowQuestionMap] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadCount, setReloadCount] = useState(0)
  const [attemptState, setAttemptState] = useState(null)
  const [privateAudioUrl, setPrivateAudioUrl] = useState('')
  const [privateMapUrls, setPrivateMapUrls] = useState({})
  const [privateAudioError, setPrivateAudioError] = useState('')
  const [privateMapErrors, setPrivateMapErrors] = useState({})

  const timerRef = useRef(null)
  const submittingRef = useRef(false)
  const restoredRef = useRef(false)
  const questionRefs = useRef({})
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

  const parts = listening ? normalizeListeningParts(listening) : []
  const activePart = parts.find(part => part.id === activePartId) || parts[0]
  const activeQuestions = activePart?.questions || []
  const totalQuestionCount = getTotalListeningQuestionCount(parts)

  // Blob URLs exist only for this browser session; no download-token fallback.
  useEffect(() => {
    const controller = new AbortController()
    let createdUrl = ''
    setPrivateAudioUrl('')
    setPrivateAudioError('')
    if (listening?.audioStoragePath) {
      loadPrivateListeningMedia({
          listeningId: id, asset: 'audio', signal: controller.signal,
          progressive: true, parallelChunks: 3,
          onStreamError: error => {
            if (controller.signal.aborted) return
            console.error('Private Listening audio stream:', error)
            setPrivateAudioError('Secure audio stream was interrupted. Please retry.')
          }
        })
        .then(url => {
          if (controller.signal.aborted) URL.revokeObjectURL(url)
          else { createdUrl = url; setPrivateAudioUrl(url) }
        })
        .catch(error => {
          if (!controller.signal.aborted) {
            console.error('Private Listening audio:', error)
            setPrivateAudioError('Secure audio could not be loaded. Please retry.')
          }
        })
    }
    return () => { controller.abort(); if (createdUrl) URL.revokeObjectURL(createdUrl) }
  }, [id, listening?.audioStoragePath])

  useEffect(() => {
    const controller = new AbortController()
    const createdUrls = []
    setPrivateMapUrls({})
    setPrivateMapErrors({})
    const sourceHasParts = Array.isArray(listening?.parts) && listening.parts.length > 0
    const requested = normalizeListeningParts(listening).flatMap(part =>
      (part.questions || []).filter(q => q.type === 'map' && q.mapImageStoragePath)
        .map(q => ({
          key: `${q.partId || ''}::${q.id}`,
          partId: sourceHasParts ? part.id : '', questionId: q.id
        }))
    )
    for (const q of requested) {
      loadPrivateListeningMedia({
        listeningId: id, asset: 'map', partId: q.partId,
        questionId: q.questionId, signal: controller.signal
      }).then(url => {
        if (controller.signal.aborted) URL.revokeObjectURL(url)
        else { createdUrls.push(url); setPrivateMapUrls(old => ({ ...old, [q.key]: url })) }
      }).catch(error => {
        if (!controller.signal.aborted) {
          console.error('Private Listening map:', error)
          setPrivateMapErrors(old => ({ ...old, [q.key]: true }))
        }
      })
    }
    return () => { controller.abort(); createdUrls.forEach(url => URL.revokeObjectURL(url)) }
  }, [id, listening])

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
    if (!storageKey || !listening || submitted || alreadyDone) return

    const timeout = setTimeout(() => {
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
    }, 300)

    return () => clearTimeout(timeout)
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

  const formatTime = secs => {
    const m = Math.floor(secs / 60)
      .toString()
      .padStart(2, '0')

    const s = (secs % 60).toString().padStart(2, '0')

    return `${m}:${s}`
  }

  const numberWords = {
    zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5',
    six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11',
    twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16',
    seventeen: '17', eighteen: '18', nineteen: '19', twenty: '20'
  }

  const normalize = value => {
    if (value === undefined || value === null) return ''

    const clean = value
      .toString()
      .trim()
      .toLowerCase()
      .replace(/[.,!?;:()]/g, '')
      .replace(/\s+/g, ' ')

    return numberWords[clean] || clean
  }

  const getWordCount = value => {
    const clean = normalize(value)
    if (!clean) return 0
    return clean.split(' ').filter(Boolean).length
  }

  const parseAcceptedAnswers = cell => {
    const main = cell.answer ? [cell.answer] : []
    const alternatives = cell.acceptedAnswers
      ? cell.acceptedAnswers.split(',').map(item => item.trim()).filter(Boolean)
      : []

    return [...main, ...alternatives]
  }

  const isWithinWordLimit = (value, maxWords) => {
    if (!maxWords) return true
    return getWordCount(value) <= Number(maxWords)
  }

  const sortAnswers = value => {
    if (!Array.isArray(value)) return []
    return [...value].map(v => v?.toString().trim()).sort()
  }

  const tableAnswerKey = (questionId, rowId, cellIndex) => {
    return `${questionId}_${rowId}_${cellIndex}`
  }

  const completionAnswerKey = (questionId, sectionId, itemId) => {
    return `${questionId}_${sectionId}_${itemId}`
  }

  const mapAnswerKey = (questionId, itemId) => {
    return `${questionId}_${itemId}`
  }

  const matchingAnswerKey = (questionId, itemId) => {
    return `${questionId}_${itemId}`
  }

  const hasAnswerValue = value => {
    if (Array.isArray(value)) {
      return value.filter(Boolean).length > 0
    }

    if (value && typeof value === 'object') {
      return Object.values(value).some(item => hasAnswerValue(item))
    }

    return (
      value !== undefined &&
      value !== null &&
      value.toString().trim() !== ''
    )
  }

  const getQuestionStatus = (question, partId, index) => {
    let answered = 0
    let total = getListeningQuestionCount(question)

    if (question.type === 'table' || question.type === 'note') {
      answered = 0
      total = 0

      question.rows?.forEach(row => {
        row.cells?.forEach((cell, cellIndex) => {
          if (cell.type !== 'blank') return

          total++

          if (
            hasAnswerValue(
              answers[tableAnswerKey(question.id, row.id, cellIndex)]
            )
          ) {
            answered++
          }
        })
      })
    } else if (question.type === 'listeningCompletion') {
      answered = 0
      total = 0

      question.sections?.forEach(section => {
        section.parts?.forEach(item => {
          if (item.type !== 'blank') return

          total++

          if (
            hasAnswerValue(
              answers[
                completionAnswerKey(
                  question.id,
                  section.id,
                  item.id
                )
              ]
            )
          ) {
            answered++
          }
        })
      })
    } else if (question.type === 'map') {
      const items = question.mapItems || []
      total = items.length
      answered = items.filter(item =>
        hasAnswerValue(answers[mapAnswerKey(question.id, item.id)])
      ).length
    } else if (question.type === 'matching') {
      const items = question.matchingItems || []
      total = items.length
      answered = items.filter(item =>
        hasAnswerValue(
          answers[matchingAnswerKey(question.id, item.id)]
        )
      ).length
    } else if (question.type === 'mcq' && question.mode === 'multi') {
      const selected = Array.isArray(answers[question.id])
        ? answers[question.id]
        : []

      total = question.answerCount || question.answers?.length || 2
      answered = Math.min(selected.filter(Boolean).length, total)
    } else {
      total = 1
      answered = hasAnswerValue(answers[question.id]) ? 1 : 0
    }

    return {
      id: question.id,
      partId,
      label: getQuestionRangeLabel(parts, partId, index),
      answered,
      total,
      complete: total > 0 && answered >= total,
      partial: answered > 0 && answered < total,
      flagged: flaggedQuestions.includes(question.id)
    }
  }

  const getQuestionStatuses = () =>
    parts.flatMap(part =>
      (part.questions || []).map((question, index) =>
        getQuestionStatus(question, part.id, index)
      )
    )

  const getAnsweredQuestionCount = () =>
    getQuestionStatuses().reduce(
      (sum, status) => sum + status.answered,
      0
    )

  const getUnansweredQuestionLabels = () =>
    getQuestionStatuses()
      .filter(status => !status.complete)
      .map(status => status.label)

  const toggleFlagQuestion = questionId => {
    setFlaggedQuestions(previous =>
      previous.includes(questionId)
        ? previous.filter(id => id !== questionId)
        : [...previous, questionId]
    )
  }

  const scrollToQuestion = (questionId, partId) => {
    const scroll = () => {
      questionRefs.current[questionId]?.scrollIntoView({
        behavior: 'smooth',
        block: 'start'
      })
    }

    if (partId && partId !== activePart?.id) {
      setActivePartId(partId)
      window.setTimeout(scroll, 50)
      return
    }

    scroll()
  }

  const handleAnswer = (questionId, value) => {
    setAnswers(prev => ({
      ...prev,
      [questionId]: value
    }))
  }

  const handleTableAnswer = (questionId, rowId, cellIndex, value) => {
    const key = tableAnswerKey(questionId, rowId, cellIndex)

    setAnswers(prev => ({
      ...prev,
      [key]: value
    }))
  }


  const handleCompletionAnswer = (questionId, sectionId, itemId, value) => {
    const key = completionAnswerKey(questionId, sectionId, itemId)

    setAnswers(prev => ({
      ...prev,
      [key]: value
    }))
  }

  const handleMapAnswer = (questionId, itemId, value) => {
    const key = mapAnswerKey(questionId, itemId)

    setAnswers(prev => ({
      ...prev,
      [key]: value
    }))
  }

  const handleMatchingAnswer = (questionId, itemId, value) => {
    const key = matchingAnswerKey(questionId, itemId)

    setAnswers(prev => ({
      ...prev,
      [key]: value
    }))
  }

  const handleMultiAnswer = (question, letter) => {
    const maxSelections = question.answerCount || question.answers?.length || 2

    setAnswers(prev => {
      const current = Array.isArray(prev[question.id])
        ? prev[question.id]
        : []

      const updated = current.includes(letter)
        ? current.filter(item => item !== letter)
        : current.length < maxSelections
          ? [...current, letter]
          : current

      return {
        ...prev,
        [question.id]: updated
      }
    })
  }

  const getOptionText = (question, letter) => {
    if (!letter) return ''
    const index = letters.indexOf(letter)
    return question.options?.[index] || ''
  }

  const getAnswerText = (question, value) => {
    if (question.type === 'mcq') {
      if (Array.isArray(value)) {
        if (value.length === 0) return 'No answer'

        return value
          .map(letter => `${letter}. ${getOptionText(question, letter)}`)
          .join(', ')
      }

      if (!value) return 'No answer'
      return `${value}. ${getOptionText(question, value)}`
    }

    if (Array.isArray(value)) {
      if (value.length === 0) return 'No answer'
      return value.join(', ')
    }

    return value || 'No answer'
  }

  const isNormalCorrect = question => {
    if (question.type === 'mcq' && question.mode === 'multi') {
      const userAnswer = sortAnswers(answers[question.id])
      const correctAnswer = sortAnswers(question.answers || [])

      if (userAnswer.length === 0 || correctAnswer.length === 0) return false

      return userAnswer.join('|') === correctAnswer.join('|')
    }

    const userAnswer = normalizeIELTSListeningAnswer(answers[question.id])
    const correctAnswer = normalizeIELTSListeningAnswer(question.answer)

    if (!userAnswer || !correctAnswer) return false

    return userAnswer === correctAnswer
  }

  const getMultiAnswerScore = question =>
    scoreMultipleAnswers(answers[question.id], question.answers)

  const getAnswerStatus = question => answerStatus(
    question.type === 'mcq' && question.mode === 'multi'
      ? getMultiAnswerScore(question)
      : { correct: isNormalCorrect(question) ? 1 : 0, total: 1 }
  )

  const isTableCellCorrect = (question, row, cellIndex) => {
    const key = tableAnswerKey(question.id, row.id, cellIndex)
    const cell = row.cells[cellIndex]
    return isIELTSListeningBlankCorrect(answers[key], cell.answer, cell.acceptedAnswers, cell.maxWords)
  }


  const isCompletionPartCorrect = (question, section, item) => {
    const key = completionAnswerKey(question.id, section.id, item.id)
    const userAnswer = answers[key]

    if (question.completionMode === 'choose') {
      return userAnswer?.toString().trim() === item.answer?.toString().trim()
    }

    return isIELTSListeningBlankCorrect(userAnswer, item.answer, item.acceptedAnswers, item.maxWords)
  }

  const getCompletionOptionText = (question, letter) => {
    if (!letter) return 'No answer'
    const index = letters.indexOf(letter)
    return question.options?.[index] || `Option ${letter}`
  }

  const isMapItemCorrect = (question, item) => {
    const key = mapAnswerKey(question.id, item.id)
    const userAnswer = normalizeIELTSListeningAnswer(answers[key])
    const correctAnswer = normalizeIELTSListeningAnswer(item.answer)

    if (!userAnswer || !correctAnswer) return false

    return userAnswer === correctAnswer
  }

  const isMatchingItemCorrect = (question, item) => {
    const key = matchingAnswerKey(question.id, item.id)
    const userAnswer = normalizeIELTSListeningAnswer(answers[key])
    const correctAnswer = normalizeIELTSListeningAnswer(item.answer)

    if (!userAnswer || !correctAnswer) return false

    return userAnswer === correctAnswer
  }

  const getMatchingOptionText = (question, letter) => {
    if (!letter) return 'No answer'
    const index = letters.indexOf(letter)
    return question.options?.[index] || `Option ${letter}`
  }

  const calculateScore = () => {
    let correct = 0
    let total = 0

    parts.forEach(part => {
      part.questions?.forEach(question => {
      if (question.type === 'table' || question.type === 'note') {
        question.rows?.forEach(row => {
          row.cells?.forEach((cell, cellIndex) => {
            if (cell.type === 'blank') {
              total++

              if (isTableCellCorrect(question, row, cellIndex)) {
                correct++
              }
            }
          })
        })

        return
      }

      if (question.type === 'listeningCompletion') {
        question.sections?.forEach(section => {
          section.parts?.forEach(item => {
            if (item.type !== 'blank') return

            total++

            if (isCompletionPartCorrect(question, section, item)) {
              correct++
            }
          })
        })

        return
      }

      if (question.type === 'map') {
        question.mapItems?.forEach(item => {
          total++

          if (isMapItemCorrect(question, item)) {
            correct++
          }
        })

        return
      }

      if (question.type === 'matching') {
        question.matchingItems?.forEach(item => {
          total++

          if (isMatchingItemCorrect(question, item)) {
            correct++
          }
        })

        return
      }

      if (question.type === 'mcq' && question.mode === 'multi') {
        const score = getMultiAnswerScore(question)

        correct += score.correct
        total += score.total

        return
      }

      total++

      if (isNormalCorrect(question)) {
        correct++
      }
      })
    })

    return {
      correct,
      total,
      band: getListeningBand(correct, total)
    }
  }

  const handleSubmit = async (autoSubmit = false) => {
    if (submittingRef.current || submitted || alreadyDone || !listening || !user) return

    if (!autoSubmit) {
      const unansweredLabels = getUnansweredQuestionLabels()
      const flaggedLabels = getQuestionStatuses()
        .filter(status => status.flagged)
        .map(status => status.label)

      const warningLines = [
        'Submit this attempt? After submission, another attempt requires your teacher to reopen it.'
      ]

      if (unansweredLabels.length > 0) {
        warningLines.push(
          `Unanswered or incomplete: ${unansweredLabels.join(', ')}`
        )
      }

      if (flaggedLabels.length > 0) {
        warningLines.push(
          `Marked for review: ${flaggedLabels.join(', ')}`
        )
      }

      const ok = window.confirm(warningLines.join('\n\n'))
      if (!ok) return
    }

    submittingRef.current = true
    setSubmitting(true)

    clearInterval(timerRef.current)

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
      alert('Could not submit your answers. Please try again.')
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const renderListeningCompletion = (question, partId, reviewMode = false) => (
    <div>
      {question.instruction && (
        <p className="text-sm text-gray-700 mb-4">
          {question.instruction}
        </p>
      )}

      <div className="bg-white border border-gray-100 rounded-xl p-5">
        {question.completionTitle && (
          <p className="font-semibold text-gray-900 text-center mb-5">
            {question.completionTitle}
          </p>
        )}

        <div className="space-y-4">
          {question.sections?.map(section => (
            <div key={section.id}>
              {section.heading && (
                <p className="text-sm font-bold text-gray-900 mb-1">
                  {section.heading}
                </p>
              )}

              <div className="text-sm md:text-[15px] text-gray-800 leading-8">
                {section.parts?.map((item, itemIndex) => {
                  if (item.type === 'text') {
                    return (
                      <span key={itemIndex} className="whitespace-pre-wrap">
                        {item.content}
                      </span>
                    )
                  }

                  const key = completionAnswerKey(question.id, section.id, item.id)
                  const questionNumber = getCompletionBlankQuestionNumber(
                    parts,
                    partId,
                    question.id,
                    section.id,
                    item.id
                  )
                  const correct = isCompletionPartCorrect(question, section, item)

                  if (reviewMode) {
                    return (
                      <span
                        key={item.id}
                        className={`inline-flex items-center gap-2 mx-1 px-2 py-1 rounded-xl border ${
                          correct
                            ? 'bg-green-50 border-green-100'
                            : 'bg-red-50 border-red-100'
                        }`}
                      >
                        <span className="text-xs font-semibold text-purple-600">
                          Q{questionNumber}
                        </span>

                        <span className="font-medium text-gray-800">
                          {answers[key] || 'No answer'}
                        </span>

                        {!correct && (
                          <span className="text-xs font-semibold text-green-700">
                            Correct:{' '}
                            {question.completionMode === 'choose'
                              ? `${item.answer}. ${getCompletionOptionText(question, item.answer)}`
                              : [item.answer, item.acceptedAnswers].filter(Boolean).join(', ')}
                          </span>
                        )}
                      </span>
                    )
                  }

                  if (question.completionMode === 'choose') {
                    return (
                      <span key={item.id} className="inline-flex items-center gap-2 mx-1">
                        <span className="text-xs font-semibold text-gray-400">
                          Q{questionNumber}
                        </span>

                        <select
                          value={answers[key] || ''}
                          onChange={e =>
                            handleCompletionAnswer(
                              question.id,
                              section.id,
                              item.id,
                              e.target.value
                            )
                          }
                          className="border border-gray-200 rounded-xl px-3 py-1.5 text-sm outline-none focus:border-purple-400 bg-white"
                        >
                          <option value="">Choose</option>

                          {question.options?.map((option, optionIndex) => {
                            if (!option?.trim()) return null

                            const letter = letters[optionIndex]

                            return (
                              <option key={letter} value={letter}>
                                {letter}. {option}
                              </option>
                            )
                          })}
                        </select>
                      </span>
                    )
                  }

                  return (
                    <span key={item.id} className="inline-flex items-center gap-2 mx-1">
                      <span className="text-xs font-semibold text-gray-400">
                        Q{questionNumber}
                      </span>

                      <input
                        value={answers[key] || ''}
                        onChange={e =>
                          handleCompletionAnswer(
                            question.id,
                            section.id,
                            item.id,
                            e.target.value
                          )
                        }
                        placeholder="answer"
                        {...typedAnswerProps}
                        className="inline-block w-[150px] border border-gray-200 rounded-xl px-3 py-1.5 text-sm exam-answer outline-none focus:border-purple-400 bg-white"
                      />
                    </span>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {question.completionMode === 'choose' && (
        <div className="bg-white border border-gray-100 rounded-xl p-4 mt-4">
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
            Options
          </p>

          <div className="space-y-2">
            {question.options?.filter(Boolean).map((option, optionIndex) => (
              <div
                key={optionIndex}
                className="flex gap-2 text-sm text-gray-700 leading-5"
              >
                <span className="font-semibold text-gray-500 min-w-6">
                  {letters[optionIndex]}.
                </span>

                <span>{option}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )

  const renderMatchingQuestion = (question, partId, reviewMode = false) => {
    const optionList = (question.options || []).filter(Boolean)

    return (
      <div>
        {question.instruction && (
          <p className="text-sm text-gray-700 mb-4 whitespace-pre-wrap">
            {question.instruction}
          </p>
        )}

        {question.matchingTitle && (
          <p className="font-semibold text-gray-900 mb-4">
            {question.matchingTitle}
          </p>
        )}

        {reviewMode ? (
          <div className="bg-white border border-gray-100 rounded-xl p-4 mb-4">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
              Options
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2">
              {optionList.map((option, optionIndex) => (
                <div key={optionIndex} className="flex gap-2 text-sm text-gray-700 leading-5">
                  <span className="font-semibold text-gray-500 min-w-6">
                    {letters[optionIndex]}.
                  </span>

                  <span>{option}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className={reviewMode ? 'space-y-3' : 'grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_320px] gap-4 md:items-start'}>
          <div className="space-y-3">
            {(question.matchingItems || []).map(item => {
              const key = matchingAnswerKey(question.id, item.id)
              const questionNumber = getMatchingQuestionNumber(parts, partId, question.id, item.id)
              const correct = isMatchingItemCorrect(question, item)

              if (reviewMode) {
                return (
                  <div
                    key={item.id}
                    className={`rounded-xl p-4 border ${
                      correct
                        ? 'bg-green-50 border-green-100'
                        : 'bg-red-50 border-red-100'
                    }`}
                  >
                    <div className="grid grid-cols-1 md:grid-cols-[70px_1fr] gap-3 mb-3">
                      <span className="text-sm font-bold text-purple-600">
                        Q{questionNumber}
                      </span>

                      <p className="text-sm font-medium text-gray-800">
                        {item.prompt}
                      </p>
                    </div>

                    <p className="text-xs text-gray-500 mb-1">Your answer:</p>
                    <p className="text-sm text-gray-800 mb-2">
                      {answers[key] ? `${answers[key]}. ${getMatchingOptionText(question, answers[key])}` : 'No answer'}
                    </p>

                    {!correct && (
                      <>
                        <p className="text-xs text-gray-500 mb-1">Correct:</p>
                        <p className="text-sm font-medium text-green-700">
                          {item.answer}. {getMatchingOptionText(question, item.answer)}
                        </p>
                      </>
                    )}
                  </div>
                )
              }

              return (
                <div
                  key={item.id}
                  className="grid grid-cols-1 sm:grid-cols-[64px_minmax(0,1fr)_140px] gap-3 items-center bg-gray-50 border border-gray-100 rounded-xl p-4"
                >
                  <span className="text-sm font-bold text-purple-600">
                    Q{questionNumber}
                  </span>

                  <label className="text-sm font-medium text-gray-800">
                    {item.prompt}
                  </label>

                  <select
                    value={answers[key] || ''}
                    onChange={e => handleMatchingAnswer(question.id, item.id, e.target.value)}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-purple-400 bg-white"
                  >
                    <option value="">Select letter</option>

                    {(question.options || []).map((option, optionIndex) => {
                      if (!option?.trim()) return null

                      const letter = letters[optionIndex]

                      return (
                        <option key={letter} value={letter}>
                          {letter}
                        </option>
                      )
                    })}
                  </select>
                </div>
              )
            })}
          </div>

          {!reviewMode && (
            <div className="bg-white border border-purple-100 rounded-xl p-4 md:sticky md:top-[210px] shadow-sm max-h-[calc(100vh-240px)] overflow-y-auto">
              <p className="text-xs font-semibold text-purple-600 uppercase tracking-wider mb-3">
                Options A-{letters[Math.max(optionList.length - 1, 0)] || ''}
              </p>

              <div className="grid grid-cols-1 gap-2">
                {optionList.map((option, optionIndex) => (
                  <div
                    key={optionIndex}
                    className="flex gap-2 text-sm text-gray-700 leading-5 bg-gray-50 border border-gray-100 rounded-xl px-3 py-2"
                  >
                    <span className="font-bold text-purple-600 min-w-6">
                      {letters[optionIndex]}.
                    </span>

                    <span>{option}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    )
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

  if (submitted && result) {
    return (
      <div className="min-h-screen bg-[#faf9f6]">
        <nav className="flex justify-between items-center px-8 py-4 bg-white border-b border-gray-100 sticky top-0 z-10">
          <img
            src="/1.png"
            alt="Maxima"
            className="h-14 object-contain"
          />

          <button
            onClick={() => navigate('/student')}
            className="text-sm text-gray-500 hover:text-gray-700"
          >
            ← Back to dashboard
          </button>
        </nav>

        <div className="max-w-4xl mx-auto px-6 py-10">
          <div className="bg-white border border-gray-100 rounded-2xl p-8 text-center shadow-sm mb-8">
            <div className="text-5xl font-bold text-purple-600 mb-2">
              {objectiveAccuracy(result.correct, result.total) === null
                ? '—'
                : `${objectiveAccuracy(result.correct, result.total)}%`}
            </div>

            <p className="text-gray-400 text-sm mb-1">
              Listening accuracy
            </p>

            <p className="text-gray-600 text-sm mb-4">
              {result.correct} / {result.total} correct answers
            </p>

            {alreadyDone ? (
              <p className="text-amber-600 text-sm bg-amber-50 rounded-xl py-2 px-4 inline-block">
                You already completed this homework. You can review your answers. Your teacher can reopen another attempt if needed.
              </p>
            ) : (
              <p className="text-green-600 text-sm bg-green-50 rounded-xl py-2 px-4 inline-block">
                Submitted successfully. Review your answers below.
              </p>
            )}
          </div>

          <div className="bg-white border border-gray-100 rounded-2xl p-6 shadow-sm">
            <h2 className="font-semibold text-gray-800 mb-5">
              Answer Review
            </h2>

            <div className="flex flex-col gap-5">
              {parts.map(part => (
                <div key={part.id} className="mb-8">
                  <div className="mb-4">
                    <h3 className="font-semibold text-gray-800">
                      {part.title}
                    </h3>

                    {part.instructions && (
                      <p className="text-xs text-gray-400 mt-1">
                        {part.instructions}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col gap-5">
                    {part.questions.map((question, index) => (
                <div
                  key={question.id}
                  className="border border-gray-100 rounded-xl p-5"
                >
                  <div className="flex items-center gap-2 mb-4">
                    <span className="text-xs font-medium text-gray-400">
                      {getQuestionRangeLabel(parts, part.id, index)}
                    </span>

                    <span
                      className={`text-xs px-2 py-1 rounded-full ${
                        question.type === 'tfng'
                          ? 'bg-blue-50 text-blue-600'
                          : question.type === 'fitb'
                            ? 'bg-amber-50 text-amber-600'
                            : question.type === 'map'
                              ? 'bg-indigo-50 text-indigo-600'
                              : question.type === 'matching'
                                ? 'bg-cyan-50 text-cyan-600'
                              : (question.type === 'table' || question.type === 'note' || question.type === 'listeningCompletion')
                              ? 'bg-emerald-50 text-emerald-600'
                              : 'bg-purple-50 text-purple-600'
                      }`}
                    >
                      {question.type === 'tfng'
                        ? 'T/F/NG'
                        : question.type === 'fitb'
                          ? 'Fill blank'
                          : (question.type === 'table' || question.type === 'note' || question.type === 'listeningCompletion')
                            ? question.type === 'listeningCompletion' ? 'Note/Summary Completion' : question.type === 'note' ? 'Note Completion' : 'Table / Form Completion'
                            : question.type === 'map'
                              ? 'Map Labeling'
                              : question.type === 'matching'
                                ? 'Listening Matching'
                              : question.mode === 'multi'
                              ? 'MCQ — Choose TWO'
                              : 'MCQ'}
                    </span>
                  </div>


                  {question.type === 'listeningCompletion' ? (
                    renderListeningCompletion(question, part.id, true)
                  ) : question.type === 'matching' ? (
                    renderMatchingQuestion(question, part.id, true)
                  ) : question.type === 'map' ? (
                    <div>
                      <p className="text-sm text-gray-700 mb-4">
                        {question.instruction}
                      </p>

                      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(320px,0.85fr)] gap-5 lg:items-start">
                        <div className="space-y-4">
                          {question.mapImageStoragePath && privateMapErrors[`${question.partId || ''}::${question.id}`] && (
                            <p role="alert" className="text-sm text-red-600">Secure map could not be loaded.</p>
                          )}
                          {getListeningQuestionImage(question, privateMapUrls) && (
                            <div className="bg-gray-50 border border-gray-100 rounded-2xl p-4">
                              <img
                                src={getListeningQuestionImage(question, privateMapUrls)}
                                alt="Map"
                                className="w-full max-h-[520px] object-contain rounded-xl bg-white"
                              />
                            </div>
                          )}

                          <div className="bg-gray-50 border border-gray-100 rounded-2xl p-4">
                            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                              Map letters
                            </p>

                            <div className="grid grid-cols-2 gap-2">
                              {(question.mapLocations || []).map(location => (
                                <div key={location.id} className="bg-white border border-gray-100 rounded-xl p-3">
                                  <p className="text-sm font-bold text-gray-800">{location.label}</p>
                                  {location.text && (
                                    <p className="text-xs text-gray-500 mt-1">{location.text}</p>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="space-y-3">
                          {(question.mapItems || []).map(item => {
                            const key = mapAnswerKey(question.id, item.id)
                            const correct = isMapItemCorrect(question, item)

                            return (
                              <div
                                key={item.id}
                                className={`rounded-xl p-4 border ${
                                  correct
                                    ? 'bg-green-50 border-green-100'
                                    : 'bg-red-50 border-red-100'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-3 mb-2">
                                  <p className="text-sm font-semibold text-gray-800">
                                    <span className="font-bold text-purple-600 mr-2">
                                      Q{getMapQuestionNumber(parts, part.id, question.id, item.id)}
                                    </span>
                                    {item.prompt}
                                  </p>

                                  <span className={`text-xs font-semibold ${correct ? 'text-green-600' : 'text-red-600'}`}>
                                    {correct ? 'Correct' : 'Wrong'}
                                  </span>
                                </div>

                                <p className="text-xs text-gray-500 mb-1">Your answer:</p>
                                <p className="text-sm text-gray-800 mb-2">{answers[key] || 'No answer'}</p>

                                {!correct && (
                                  <>
                                    <p className="text-xs text-gray-500 mb-1">Correct:</p>
                                    <p className="text-sm font-medium text-green-700">{item.answer}</p>
                                  </>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    </div>
                  ) : (question.type === 'table' || question.type === 'note') ? (
                    <div>
                      <p className="text-sm text-gray-700 mb-4">
                        {question.instruction}
                      </p>

                      <div className="overflow-x-auto">
                        <table className="w-full text-sm border border-gray-100 rounded-xl overflow-hidden">
                          <thead>
                            <tr className="bg-gray-100">
                              {question.columns.map((column, columnIndex) => (
                                <th
                                  key={columnIndex}
                                  className="p-3 text-left font-semibold text-gray-700 border border-white"
                                >
                                  {column}
                                </th>
                              ))}
                            </tr>
                          </thead>

                          <tbody>
                            {question.rows.map(row => (
                              <tr key={row.id}>
                                {row.cells.map((cell, cellIndex) => {
                                  if (cell.type !== 'blank') {
                                    return (
                                      <td
                                        key={cellIndex}
                                        className="p-3 bg-gray-50 border border-white text-gray-700 whitespace-pre-wrap"
                                      >
                                        {cell.text}
                                      </td>
                                    )
                                  }

                                  const key = tableAnswerKey(
                                    question.id,
                                    row.id,
                                    cellIndex
                                  )

                                  const correct = isTableCellCorrect(
                                    question,
                                    row,
                                    cellIndex
                                  )

                                  return (
                                    <td
                                      key={cellIndex}
                                      className={`p-3 border border-white ${
                                        correct
                                          ? 'bg-green-50'
                                          : 'bg-red-50'
                                      }`}
                                    >
                                      {(cell.beforeText || cell.afterText) && (
                                        <div className="text-sm text-gray-700 leading-7 mb-3">
                                          <span className="inline-block bg-white border border-gray-200 text-purple-600 font-semibold rounded-md px-2 py-0.5 mr-1">
                                            Q{getBlankQuestionNumber(parts, part.id, question.id, row.id, cellIndex)}
                                          </span>

                                          {cell.beforeText && (
                                            <span className="whitespace-pre-wrap">
                                              {cell.beforeText}{' '}
                                            </span>
                                          )}

                                          <span className="inline-block min-w-[90px] px-2 py-0.5 rounded-md bg-white border border-gray-200 text-center">
                                            {answers[key] || 'No answer'}
                                          </span>

                                          {cell.afterText && (
                                            <span className="whitespace-pre-wrap">
                                              {' '}{cell.afterText}
                                            </span>
                                          )}
                                        </div>
                                      )}

                                      <p className="text-xs text-gray-500 mb-1">
                                        Your answer:
                                      </p>

                                      <p className="text-sm text-gray-800 mb-2">
                                        {answers[key] || 'No answer'}
                                      </p>

                                      {!correct && (
                                        <>
                                          <p className="text-xs text-gray-500 mb-1">
                                            Correct:
                                          </p>

                                          <p className="text-sm font-medium text-green-700">
                                            {[cell.answer, cell.acceptedAnswers].filter(Boolean).join(', ')}
                                          </p>
                                        </>
                                      )}
                                    </td>
                                  )
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <p className="text-sm text-gray-800 mb-4">
                        {question.question}
                      </p>

                      <div
                        className={`rounded-xl p-4 border ${
                          isNormalCorrect(question)
                            ? 'bg-green-50 border-green-100'
                            : 'bg-red-50 border-red-100'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-3">
                          <p className="text-sm font-semibold text-gray-800">
                            Result
                          </p>

                          <span
                            className={`text-xs font-semibold ${
                              isNormalCorrect(question)
                                ? 'text-green-600'
                                : 'text-red-600'
                            }`}
                          >
                            {getAnswerStatus(question)}
                          </span>
                        </div>

                        <p className="text-xs text-gray-500 mb-1">
                          Your answer:
                        </p>

                        <p className="text-sm text-gray-800 mb-3">
                          {getAnswerText(question, answers[question.id])}
                        </p>

                        {!isNormalCorrect(question) && (
                          <>
                            <p className="text-xs text-gray-500 mb-1">
                              Correct answer:
                            </p>

                            <p className="text-sm font-medium text-green-700">
                              {question.type === 'mcq' && question.mode === 'multi'
                                ? (question.answers || [])
                                    .map(letter => `${letter}. ${getOptionText(question, letter)}`)
                                    .join(', ')
                                : question.type === 'mcq'
                                  ? `${question.answer}. ${getOptionText(question, question.answer)}`
                                  : question.answer}
                            </p>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <button
              onClick={() => navigate('/student')}
              className="w-full bg-purple-600 text-white rounded-xl py-3 text-sm font-medium hover:bg-purple-700 mt-8"
            >
              Back to dashboard
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#faf9f6]">
      <nav className="flex justify-between items-center px-8 py-4 bg-white border-b border-gray-100 sticky top-0 z-10">
        <img
          src="/1.png"
          alt="Maxima"
          className="h-10 object-contain"
        />

        <div className="flex items-center gap-4">
          <span className="text-sm font-medium text-gray-700 uppercase tracking-wide">
            {listening.title}
          </span>

          <span className="text-xs font-semibold bg-purple-50 text-purple-600 px-3 py-2 rounded-xl whitespace-nowrap">
            {getAnsweredQuestionCount()} / {totalQuestionCount} answered
          </span>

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
      <KeyboardTimer time={formatTime(timeLeft)} urgent={timeLeft <= 60} />

      <div className="max-w-5xl mx-auto px-6 py-8">
        {attemptState?.open && (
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
        )}

        <div className="bg-white border border-gray-100 rounded-2xl p-6 mb-6 sticky top-[76px] z-10 shadow-sm">
          <h1 className="text-xl font-bold text-gray-900 mb-2">
            {listening.title}
          </h1>

          {listening.instructions && (
            <p className="text-sm text-gray-500 mb-4 whitespace-pre-wrap">
              {listening.instructions}
            </p>
          )}

          {privateAudioError && (
            <p role="alert" className="text-sm text-red-600 mb-2">{privateAudioError}</p>
          )}
          {listening.audioStoragePath && !privateAudioUrl && !privateAudioError && (
            <p className="text-sm text-gray-500 mb-2">Loading secure Listening audio...</p>
          )}
          <audio controls src={listening.audioStoragePath ? privateAudioUrl : listening.audioUrl} className="w-full" />
        </div>

        <div className="bg-white border border-gray-100 rounded-2xl p-6 shadow-sm">
          <div className="flex items-start justify-between gap-4 mb-5">
            <div>
              <h2 className="font-semibold text-gray-800">
                Questions ({totalQuestionCount})
              </h2>

              <p className="text-xs text-gray-400 mt-1">
                {getAnsweredQuestionCount()} answered ·{' '}
                {Math.max(
                  totalQuestionCount - getAnsweredQuestionCount(),
                  0
                )} remaining
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowQuestionMap(previous => !previous)}
              className="text-xs bg-purple-50 text-purple-600 px-3 py-2 rounded-xl hover:bg-purple-100"
            >
              {showQuestionMap ? 'Hide map' : 'Show map'}
            </button>
          </div>

          {parts.length === 1 && activePart?.instructions && (
            <div className="bg-white border border-gray-100 rounded-2xl p-4 mb-6 shadow-sm">
              <p className="text-sm text-gray-500 whitespace-pre-wrap">
                {activePart.instructions}
              </p>
            </div>
          )}

          {parts.length > 1 && (
            <div className="bg-white border border-gray-100 rounded-2xl p-4 mb-6 shadow-sm">
              <div className="flex flex-wrap gap-2">
                {parts.map((part, partIndex) => (
                  <button
                    key={part.id}
                    type="button"
                    onClick={() => setActivePartId(part.id)}
                    className={`px-4 py-2 rounded-xl text-sm font-semibold border transition-all ${
                      activePart?.id === part.id
                        ? 'bg-purple-600 text-white border-purple-600'
                        : 'bg-white text-gray-600 border-gray-200 hover:border-purple-300'
                    }`}
                  >
                    {part.title || `Part ${partIndex + 1}`}
                  </button>
                ))}
              </div>

              {activePart?.instructions && (
                <p className="text-sm text-gray-500 mt-3 whitespace-pre-wrap">
                  {activePart.instructions}
                </p>
              )}
            </div>
          )}

          {showQuestionMap && (
            <div className="bg-white border border-purple-100 rounded-2xl p-5 mb-6 shadow-sm">
              <div className="flex items-center justify-between gap-3 mb-3">
                <div>
                  <h3 className="font-semibold text-gray-800">
                    Question map
                  </h3>

                  <p className="text-xs text-gray-400 mt-1">
                    Green: answered · Blue: partial · White: unanswered · Amber: flagged
                  </p>
                </div>

                <span className="text-xs bg-gray-100 text-gray-500 px-3 py-1.5 rounded-full">
                  {getAnsweredQuestionCount()} / {totalQuestionCount}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                {getQuestionStatuses().map(status => (
                  <button
                    key={status.id}
                    type="button"
                    onClick={() => scrollToQuestion(status.id, status.partId)}
                    className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-all ${
                      status.flagged
                        ? 'bg-amber-100 text-amber-700 border-amber-200'
                        : status.complete
                          ? 'bg-green-50 text-green-700 border-green-200'
                          : status.partial
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : 'bg-white text-gray-500 border-gray-200 hover:border-purple-300'
                    }`}
                  >
                    {status.label}
                    {status.total > 1 && (
                      <span className="ml-1 opacity-70">
                        {status.answered}/{status.total}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white border border-gray-100 rounded-2xl p-5 mb-6 shadow-sm">
            <div className="flex items-center justify-between gap-3 mb-3">
              <h3 className="font-semibold text-gray-800">
                Scratch note
              </h3>

              <span className="text-xs text-gray-400">
                Saved with your submission
              </span>
            </div>

            <textarea
              value={studentNote}
              maxLength={5000}
              onChange={event => setStudentNote(event.target.value)}
              placeholder="Write short notes, keywords or answer clues here..."
              rows={3}
              className="exam-answer w-full resize-y border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:border-purple-400"
            />
          </div>

          <div className="flex flex-col gap-6">
            {activeQuestions.map((question, index) => (
              <div
                key={question.id}
                ref={element => {
                  questionRefs.current[question.id] = element
                }}
                className={`border rounded-2xl p-5 scroll-mt-52 ${
                  flaggedQuestions.includes(question.id)
                    ? 'border-amber-200 bg-amber-50/30'
                    : 'border-gray-100'
                }`}
              >
                <div className="flex items-start justify-between gap-3 mb-4">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-medium text-gray-400">
                      {getQuestionRangeLabel(parts, activePart?.id, index)}
                    </span>

                    <span
                      className={`text-xs px-2 py-1 rounded-full ${
                      question.type === 'tfng'
                        ? 'bg-blue-50 text-blue-600'
                        : question.type === 'fitb'
                          ? 'bg-amber-50 text-amber-600'
                          : question.type === 'map'
                            ? 'bg-indigo-50 text-indigo-600'
                            : question.type === 'matching'
                              ? 'bg-cyan-50 text-cyan-600'
                            : (question.type === 'table' || question.type === 'note' || question.type === 'listeningCompletion')
                            ? 'bg-emerald-50 text-emerald-600'
                            : 'bg-purple-50 text-purple-600'
                    }`}
                  >
                    {question.type === 'tfng'
                      ? 'T/F/NG'
                      : question.type === 'fitb'
                        ? 'Fill blank'
                        : (question.type === 'table' || question.type === 'note' || question.type === 'listeningCompletion')
                          ? question.type === 'listeningCompletion' ? 'Note/Summary Completion' : question.type === 'note' ? 'Note Completion' : 'Table / Form Completion'
                          : question.type === 'map'
                            ? 'Map Labeling'
                            : question.type === 'matching'
                              ? 'Listening Matching'
                            : question.mode === 'multi'
                            ? 'MCQ — Choose TWO'
                            : 'MCQ'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap justify-end">
                    <span className="text-xs bg-white border border-gray-200 text-gray-500 px-2.5 py-1.5 rounded-full whitespace-nowrap">
                      {getQuestionStatus(question, activePart?.id, index).answered}/
                      {getQuestionStatus(question, activePart?.id, index).total} answered
                    </span>

                    <button
                      type="button"
                      onClick={() => toggleFlagQuestion(question.id)}
                      className={`text-xs px-3 py-1.5 rounded-xl border whitespace-nowrap ${
                        flaggedQuestions.includes(question.id)
                          ? 'bg-amber-100 text-amber-700 border-amber-200'
                          : 'bg-white text-gray-500 border-gray-200 hover:border-amber-300'
                      }`}
                    >
                      {flaggedQuestions.includes(question.id)
                        ? '★ Review later'
                        : '☆ Review later'}
                    </button>
                  </div>
                </div>

                {question.type === 'listeningCompletion' &&
                  renderListeningCompletion(question, activePart?.id)}

                {question.type === 'tfng' && (
                  <div>
                    <p className="text-sm text-gray-800 mb-3">
                      {question.question}
                    </p>

                    <div className="flex gap-2">
                      {['True', 'False', 'Not Given'].map(option => (
                        <button
                          key={option}
                          onClick={() =>
                            handleAnswer(question.id, option)
                          }
                          className={`flex-1 py-2 rounded-xl text-xs font-medium border transition-all ${
                            answers[question.id] === option
                              ? 'bg-purple-600 text-white border-purple-600'
                              : 'border-gray-200 text-gray-500 hover:border-purple-300'
                          }`}
                        >
                          {option}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {question.type === 'fitb' && (
                  <div>
                    <p className="text-sm text-gray-800 mb-3">
                      {question.question}
                    </p>

                    <input
                      value={answers[question.id] || ''}
                      onChange={e =>
                        handleAnswer(question.id, e.target.value)
                      }
                      placeholder="Type your answer..."
                      {...typedAnswerProps}
                      className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm exam-answer outline-none focus:border-purple-400"
                    />
                  </div>
                )}
                {question.type === 'matching' &&
                  renderMatchingQuestion(question, activePart?.id)}

                {question.type === 'map' && (
                  <div>
                    <p className="text-sm text-gray-700 mb-4">
                      {question.instruction}
                    </p>

                    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(320px,0.85fr)] gap-5 lg:items-start">
                      <div className="lg:sticky lg:top-[220px] space-y-4">
                        {question.mapImageStoragePath && privateMapErrors[`${question.partId || ''}::${question.id}`] && (
                          <p role="alert" className="text-sm text-red-600">Secure map could not be loaded.</p>
                        )}
                        {getListeningQuestionImage(question, privateMapUrls) && (
                          <div className="bg-gray-50 border border-gray-100 rounded-2xl p-4">
                            <img
                              src={getListeningQuestionImage(question, privateMapUrls)}
                              alt="Map"
                              className="w-full max-h-[520px] object-contain rounded-xl bg-white"
                            />
                          </div>
                        )}

                        <div className="bg-gray-50 border border-gray-100 rounded-2xl p-4">
                          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                            Map letters
                          </p>

                          <div className="grid grid-cols-2 gap-2">
                            {(question.mapLocations || []).map(location => (
                              <div key={location.id} className="bg-white border border-gray-100 rounded-xl p-3">
                                <p className="text-sm font-bold text-gray-800">{location.label}</p>
                                {location.text && (
                                  <p className="text-xs text-gray-500 mt-1">{location.text}</p>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-3">
                        {(question.mapItems || []).map(item => {
                          const key = mapAnswerKey(question.id, item.id)

                          return (
                            <div key={item.id} className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_150px] gap-3 items-center bg-gray-50 border border-gray-100 rounded-xl p-4">
                              <label className="text-sm font-medium text-gray-800">
                                <span className="font-bold text-purple-600 mr-2">
                                  Q{getMapQuestionNumber(parts, activePart?.id, question.id, item.id)}
                                </span>
                                {item.prompt}
                              </label>

                              <select
                                value={answers[key] || ''}
                                onChange={e => handleMapAnswer(question.id, item.id, e.target.value)}
                                className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-purple-400 bg-white"
                              >
                                <option value="">Select letter</option>
                                {(question.mapLocations || []).map(location => (
                                  <option key={location.id} value={location.label}>
                                    {location.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                )}


                {(question.type === 'table' || question.type === 'note') && (
                  <div>
                    <p className="text-sm text-gray-700 mb-4">
                      {question.instruction}
                    </p>

                    <div className="overflow-x-auto">
                      <table className="w-full text-sm border border-gray-100 rounded-xl overflow-hidden">
                        <thead>
                          <tr className="bg-gray-100">
                            {question.columns.map((column, columnIndex) => (
                              <th
                                key={columnIndex}
                                className="p-3 text-left font-semibold text-gray-700 border border-white"
                              >
                                {column}
                              </th>
                            ))}
                          </tr>
                        </thead>

                        <tbody>
                          {question.rows.map(row => (
                            <tr key={row.id}>
                              {row.cells.map((cell, cellIndex) => {
                                if (cell.type !== 'blank') {
                                  return (
                                    <td
                                      key={cellIndex}
                                      className="p-3 bg-gray-50 border border-white text-gray-700 whitespace-pre-wrap align-top"
                                    >
                                      {cell.text}
                                    </td>
                                  )
                                }

                                const key = tableAnswerKey(
                                  question.id,
                                  row.id,
                                  cellIndex
                                )

                                return (
                                  <td
                                    key={cellIndex}
                                    className="p-3 bg-gray-50 border border-white align-top"
                                  >
                                    {(cell.beforeText || cell.afterText) ? (
                                      <div className="text-sm text-gray-700 leading-8">
                                        <span className="inline-block bg-purple-50 border border-purple-100 text-purple-600 font-semibold rounded-md px-2 py-0.5 mr-1">
                                          Q{getBlankQuestionNumber(parts, activePart?.id, question.id, row.id, cellIndex)}
                                        </span>

                                        {cell.beforeText && (
                                          <span className="whitespace-pre-wrap">
                                            {cell.beforeText}{' '}
                                          </span>
                                        )}

                                        <input
                                          value={answers[key] || ''}
                                          onChange={e =>
                                            handleTableAnswer(
                                              question.id,
                                              row.id,
                                              cellIndex,
                                              e.target.value
                                            )
                                          }
                                          placeholder="answer"
                                          {...typedAnswerProps}
                                          className="inline-block min-w-[120px] max-w-[220px] border border-gray-200 rounded-xl px-3 py-1.5 text-sm exam-answer outline-none focus:border-purple-400 bg-white mx-1"
                                        />

                                        {cell.afterText && (
                                          <span className="whitespace-pre-wrap">
                                            {' '}{cell.afterText}
                                          </span>
                                        )}
                                      </div>
                                    ) : (
                                      <div className="flex items-center gap-2">
                                        <span className="bg-purple-50 border border-purple-100 text-purple-600 font-semibold rounded-md px-2 py-1 text-xs">
                                          Q{getBlankQuestionNumber(parts, activePart?.id, question.id, row.id, cellIndex)}
                                        </span>

                                        <input
                                          value={answers[key] || ''}
                                        onChange={e =>
                                          handleTableAnswer(
                                            question.id,
                                            row.id,
                                            cellIndex,
                                            e.target.value
                                          )
                                        }
                                        placeholder="Type answer..."
                                        {...typedAnswerProps}
                                          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm exam-answer outline-none focus:border-purple-400 bg-white"
                                        />
                                      </div>
                                    )}

                                    {cell.maxWords && (
                                      <p className="text-[10px] text-gray-400 mt-1">
                                        Max {cell.maxWords} word{Number(cell.maxWords) > 1 ? 's' : ''}
                                      </p>
                                    )}
                                  </td>
                                )
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {question.type === 'mcq' && (
                  <div>
                    <p className="text-sm text-gray-800 mb-3">
                      {question.question}
                    </p>

                    {question.mode === 'multi' && (
                      <p className="text-xs text-amber-600 bg-amber-50 rounded-xl p-3 mb-3">
                        Choose TWO answers. You can select up to 2 options.
                      </p>
                    )}

                    <div className="flex flex-col gap-2">
                      {question.options.map((option, optionIndex) => {
                        const letter = letters[optionIndex]

                        const selectedMulti = Array.isArray(answers[question.id])
                          ? answers[question.id]
                          : []

                        const isSelected =
                          question.mode === 'multi'
                            ? selectedMulti.includes(letter)
                            : answers[question.id] === letter

                        return (
                          <button
                            key={optionIndex}
                            onClick={() =>
                              question.mode === 'multi'
                                ? handleMultiAnswer(question, letter)
                                : handleAnswer(question.id, letter)
                            }
                            className={`text-left px-4 py-3 rounded-xl text-sm border transition-all ${
                              isSelected
                                ? 'bg-purple-600 text-white border-purple-600'
                                : 'border-gray-200 text-gray-700 hover:border-purple-300'
                            }`}
                          >
                            <span className="font-semibold mr-2">
                              {letter}.
                            </span>
                            {option}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          <button
            onClick={() => handleSubmit(false)}
            disabled={submitting}
            className="w-full bg-purple-600 text-white rounded-xl py-4 text-sm font-medium hover:bg-purple-700 mt-8 disabled:opacity-60"
          >
            {submitting ? 'Submitting...' : 'Submit answers'}
          </button>
        </div>
      </div>
    </div>
  )
}