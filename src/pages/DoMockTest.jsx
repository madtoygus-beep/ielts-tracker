import { openMockDraft, previousSection, resumeSection } from '../services/mockDraft'
import { useAttemptGeneration, generationSuffix } from '../hooks/useAttemptGeneration'
import MockSpeakingSection from '../components/speaking/MockSpeakingSection'
import MockSpeakingFeedback from '../components/speaking/MockSpeakingFeedback'
import MockSpeakingReviewCard from '../components/speaking/MockSpeakingReviewCard'
import { speakingExamMinutes } from '../services/speakingExam'
import { mockAudioCheckpoint, savedMockAudioPosition, shouldUseProgressiveMockAudio } from '../services/mockAudioRecovery'
import ExamAlert from '../components/ExamAlert'
import KeyboardTimer from '../components/KeyboardTimer'
import { useExamConfirm } from '../hooks/useExamConfirm'
import PartialWritingNotice from '../components/PartialWritingNotice'
import { partialWritingSummary } from '../services/partialWritingPresentation'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { auth, db, functions } from '../firebase'
import { doc, getDoc, getDocFromServer, setDoc, serverTimestamp } from 'firebase/firestore'
import { onAuthStateChanged, signOut } from 'firebase/auth'
import { httpsCallable } from 'firebase/functions'
import { loadPrivateListeningMedia } from '../services/privateListeningMedia'
import { useNavigate, useParams } from 'react-router-dom'
import { getReadingBand, getListeningBand, scoreMultipleAnswers, normalizeIELTSListeningAnswer, isIELTSListeningBlankCorrect, normalizeReadingBlank, typedAnswerProps } from '../services/ieltsObjectiveScoring'
import { getStudentVisibleResultSnapshot, getStudentVisibleResultDoc } from '../services/studentResultService'
import AiWritingStudentPanel from '../components/AiWritingStudentPanel'
import MockAiResultsGate from '../components/MockAiResultsGate'
import { savedMockWritingScoreReady } from '../services/mockAiResultGatePolicy'
import { isInstitutionWritingStudent } from '../services/aiWritingStudentPolicy'

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')

const LISTENING_DURATION = 35 * 60
const READING_DURATION = 60 * 60
const WRITING_DURATION = 60 * 60

const MINI_MOCK_DEFAULT_MINUTES = {
  listening: 15,
  reading: 30,
  writing: 30
}

const ensureMockObjectiveResourceCall = httpsCallable(
  functions,
  'ensureMockObjectiveResource'
)
const submitMockSecureCall = httpsCallable(functions, 'submitMockSecure')
const getCompletedMockReviewCall = httpsCallable(
  functions,
  'getCompletedMockReview'
)
const getStudentSubmissionAttemptStateCall = httpsCallable(
  functions,
  'getStudentSubmissionAttemptState'
)

function getMockType(mock) {
  return mock?.mockType || mock?.contentType || 'full_mock'
}

function getMockTypeLabel(mock) {
  return getMockType(mock) === 'mini_mock'
    ? 'Mini Mock'
    : 'Full Mock'
}

function getMockEnabledSections(mock) {
  if (getMockType(mock) !== 'mini_mock') {
    return {
      listening: true,
      reading: true,
      writing: true
    }
  }

  if (mock?.enabledSections && typeof mock.enabledSections === 'object') {
    const stored = {
      listening: mock.enabledSections.listening === true,
      reading: mock.enabledSections.reading === true,
      writing: mock.enabledSections.writing === true
    }

    if (Object.values(stored).some(Boolean)) {
      return stored
    }
  }

  const listeningIds = Array.isArray(mock?.listeningIds)
    ? mock.listeningIds.filter(Boolean)
    : mock?.listeningId
      ? [mock.listeningId]
      : []
  const readingIds = Array.isArray(mock?.readingIds)
    ? mock.readingIds.filter(Boolean)
    : mock?.readingId
      ? [mock.readingId]
      : []
  const inferred = {
    listening: listeningIds.length > 0,
    reading: readingIds.length > 0,
    writing: Boolean(mock?.writingId)
  }

  return Object.values(inferred).some(Boolean)
    ? inferred
    : {
        listening: true,
        reading: true,
        writing: true
      }
}

function getMockSectionMinutes(mock, section) {
  const enabledSections = getMockEnabledSections(mock)

  if (!enabledSections[section]) return 0
  const isMiniMock = getMockType(mock) === 'mini_mock'
  const fullDefaults = {
    listening: LISTENING_DURATION / 60,
    reading: READING_DURATION / 60,
    writing: WRITING_DURATION / 60
  }
  const defaults = isMiniMock
    ? MINI_MOCK_DEFAULT_MINUTES
    : fullDefaults

  const stored = mock?.sectionTimeLimits || {}
  const legacyKey = `${section}TimeLimit`
  const value = Number(stored[section] ?? mock?.[legacyKey])

  if (!Number.isFinite(value) || value <= 0) {
    return defaults[section]
  }

  return Math.max(5, Math.min(180, Math.round(value)))
}

function getMockSectionSeconds(mock, section) {
  return getMockSectionMinutes(mock, section) * 60
}

function getMockWritingMode(mock, writing) {
  if (!getMockEnabledSections(mock).writing) return 'none'

  return (
    mock?.writingMode ||
    writing?.contentType ||
    writing?.writingMode ||
    writing?.writingType ||
    'full_writing'
  )
}

function getWritingModeLabel(mode) {
  if (mode === 'none') return 'No Writing'
  if (mode === 'task1_only') return 'Writing Task 1'
  if (mode === 'task2_only') return 'Writing Task 2'

  return 'Writing Task 1 + Task 2'
}

function getMockFlowLabel(mock, writingMode) {
  const enabled = getMockEnabledSections(mock)

  return [
    enabled.listening ? 'Listening' : null,
    enabled.reading ? 'Reading' : null,
    enabled.writing ? getWritingModeLabel(writingMode) : null
  ]
    .filter(Boolean)
    .join(' → ')
}

function normalize(value) {
  return value?.toString().trim().toLowerCase()
}

function sortAnswers(value) {
  if (!Array.isArray(value)) return []
  return [...value].map(v => v?.toString().trim()).sort()
}

function tableAnswerKey(questionId, rowId, cellIndex) {
  return `${questionId}_${rowId}_${cellIndex}`
}

function listeningCompletionAnswerKey(questionId, sectionId, itemId) {
  return `${questionId}_${sectionId}_${itemId}`
}

function noteAnswerKey(questionId, paragraphId, partId) {
  return `${questionId}_${paragraphId}_${partId}`
}

function mapAnswerKey(questionId, itemId) {
  return `${questionId}_${itemId}`
}

function matchingAnswerKey(questionId, itemId) {
  return `${questionId}_${itemId}`
}

function countWords(value) {
  return value
    ?.toString()
    .trim()
    .split(/\s+/)
    .filter(Boolean).length || 0
}

function isWithinWordLimit(value, maxWords) {
  if (!maxWords) return true
  return countWords(value) <= Number(maxWords)
}

function getAcceptedAnswers(mainAnswer, acceptedAnswers) {
  const list = []

  if (mainAnswer) list.push(mainAnswer)

  if (acceptedAnswers) {
    String(acceptedAnswers)
      .split(',')
      .map(item => item.trim())
      .filter(Boolean)
      .forEach(item => list.push(item))
  }

  return list.map(normalizeReadingBlank)
}

function isBlankCorrect(userAnswer, mainAnswer, acceptedAnswers = '', maxWords = '') {
  if (!isWithinWordLimit(userAnswer, maxWords)) return false

  const cleanUser = normalizeReadingBlank(userAnswer)
  const accepted = getAcceptedAnswers(mainAnswer, acceptedAnswers)

  return accepted.includes(cleanUser)
}

// Repair 04: Short-answer groups use the same item IDs as standalone Reading.
function getReadingShortAnswerItems(question) {
  return Array.isArray(question?.items) ? question.items : []
}

function getReadingShortAnswerWordLimit(question) {
  const maxWords = Number(question?.maxWords)
  return Number.isFinite(maxWords) && maxWords > 0 ? maxWords : 3
}

function getReadingQuestionCount(question) {
  if (question.type === 'shortAnswer') {
    return getReadingShortAnswerItems(question).length
  }

  if (question.type === 'matching') return question.paragraphs?.length || 0

  if (question.type === 'matchingInformation') return question.items?.length || 0

  if (question.type === 'sentenceEndings') return question.items?.length || 0

  if (question.type === 'summaryOptions') return question.items?.length || 0

  if (question.type === 'noteCompletion') {
    let count = 0

    question.paragraphs?.forEach(paragraph => {
      paragraph.parts?.forEach(part => {
        if (part.type === 'blank') count++
      })
    })

    return count || 1
  }

  if (question.type === 'mcq' && question.mode === 'multi') {
    return question.answerCount || question.answers?.length || 2
  }

  if (question.type === 'table' || question.type === 'summary') {
    let count = 0

    question.rows?.forEach(row => {
      row.cells?.forEach(cell => {
        if (cell.type === 'blank') count++
      })
    })

    return count || 1
  }

  return 1
}

function getTotalReadingQuestionCount(reading) {
  if (!reading?.questions?.length) return 0

  return reading.questions.reduce(
    (sum, question) => sum + getReadingQuestionCount(question),
    0
  )
}

function getQuestionRangeLabel(questions, question, index) {
  const start =
    questions
      .slice(0, index)
      .reduce((sum, item) => sum + getReadingQuestionCount(item), 0) + 1

  const count = getReadingQuestionCount(question)
  const end = start + count - 1

  return count > 1 ? `Q${start}-${end}` : `Q${start}`
}

function extractPromptText(value) {
  if (!value) return null
  if (typeof value === 'string') return value

  if (typeof value === 'object') {
    return value.prompt || value.title || value.text || value.question || null
  }

  return null
}

function extractPromptImage(value) {
  if (!value || typeof value !== 'object') return null

  return (
    value.image ||
    value.imageUrl ||
    value.url ||
    value.fileUrl ||
    value.downloadURL ||
    null
  )
}

function getWritingTask1Source(writing) {
  return (
    writing?.task1Prompt ||
    writing?.task1Question ||
    writing?.task1 ||
    writing?.taskOnePrompt ||
    writing?.taskOne ||
    writing?.prompt1 ||
    null
  )
}

function getWritingTask2Source(writing) {
  return (
    writing?.task2Prompt ||
    writing?.task2Question ||
    writing?.task2 ||
    writing?.taskTwoPrompt ||
    writing?.taskTwo ||
    writing?.prompt2 ||
    null
  )
}

function getWritingTask1Prompt(writing) {
  return extractPromptText(getWritingTask1Source(writing)) || 'Writing Task 1 prompt is missing.'
}

function getWritingTask2Prompt(writing) {
  return extractPromptText(getWritingTask2Source(writing)) || 'Writing Task 2 prompt is missing.'
}

function getWritingTask1Image(writing) {
  return (
    extractPromptImage(getWritingTask1Source(writing)) ||
    writing?.task1Image ||
    writing?.task1ImageUrl ||
    null
  )
}

function getWritingTask2Image(writing) {
  return (
    extractPromptImage(getWritingTask2Source(writing)) ||
    writing?.task2Image ||
    writing?.task2ImageUrl ||
    null
  )
}

function formatTime(seconds) {
  if (seconds < 0) seconds = 0
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function normalizeListeningParts(listening) {
  if (listening?.parts?.length) {
    return listening.parts.map((part, index) => ({
      id: part.id || `part-${index + 1}`,
      title: part.title || `Part ${index + 1}`,
      instructions: part.instructions || '',
      questions: part.questions?.length ? part.questions : []
    }))
  }

  return [
    {
      id: 'part-1',
      title: 'Part 1',
      instructions: '',
      questions: listening?.questions?.length ? listening.questions : []
    }
  ]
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

function getListeningPartQuestionTotal(part) {
  return (part.questions || []).reduce(
    (sum, question) => sum + getListeningQuestionCount(question),
    0
  )
}

function getListeningQuestionDisplayNumbers(parts, partId, targetQuestion) {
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

function getListeningQuestionRangeLabel(parts, partId, questionIndex) {
  const part = (parts || []).find(item => item.id === partId)
  const question = part?.questions?.[questionIndex]
  const numbers = getListeningQuestionDisplayNumbers(parts, partId, question)

  if (numbers.length > 1) {
    return `Q${numbers[0]}-${numbers[numbers.length - 1]}`
  }

  if (numbers.length === 1) {
    return `Q${numbers[0]}`
  }

  return `Q${questionIndex + 1}`
}

function getListeningSingleQuestionNumber(parts, partId, questionId) {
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

function getListeningMapQuestionNumber(parts, partId, questionId, itemId) {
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

function getListeningBlankQuestionNumber(parts, partId, questionId, rowId, cellIndex) {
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

function getListeningCompletionQuestionNumber(parts, partId, questionId, sectionId, itemId) {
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

function getListeningMatchingQuestionNumber(parts, partId, questionId, itemId) {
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

function getReadingBlankQuestionNumber(reading, questionId, rowId, cellIndex) {
  let number = 1

  for (const question of reading?.questions || []) {
    if (question.id === questionId) {
      for (const row of question.rows || []) {
        for (let index = 0; index < (row.cells || []).length; index++) {
          const cell = row.cells[index]

          if (cell.type !== 'blank') continue

          if (row.id === rowId && index === cellIndex) {
            return number
          }

          number++
        }
      }

      return number
    }

    number += getReadingQuestionCount(question)
  }

  return number
}

function getReadingNoteBlankQuestionNumber(reading, questionId, paragraphId, partId) {
  let number = 1

  for (const question of reading?.questions || []) {
    if (question.id === questionId) {
      for (const paragraph of question.paragraphs || []) {
        for (const part of paragraph.parts || []) {
          if (part.type !== 'blank') continue

          if (paragraph.id === paragraphId && part.id === partId) {
            return number
          }

          number++
        }
      }

      return number
    }

    number += getReadingQuestionCount(question)
  }

  return number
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

// REPAIR 08B: load a linked source without assigning it as standalone homework.
// Read-first keeps this client compatible with both pre-08B and 08B rules.
// If direct access is denied, request a source-scoped reference. The server
// independently verifies the LIVE mock assignment/link on write AND on read.
async function getAssignedMockResource({
  collectionName,
  sourceId,
  mockData,
  mockAccess,
  currentUser,
  profile,
  isCurrent = () => true
}) {
  const sectionByCollection = {
    readings: 'reading',
    listenings: 'listening',
    writingHomeworks: 'writing'
  }
  const section = sectionByCollection[collectionName]
  const validId = value => typeof value === 'string'
    && value.length > 0 && !value.includes('/') && value !== '.' && value !== '..'
  const ensureCurrent = () => {
    if (!isCurrent()) {
      const error = new Error('This mock load is no longer active.')
      error.code = 'cancelled'
      throw error
    }
  }

  ensureCurrent()
  if (
    !section || !validId(sourceId) || !validId(mockData?.id) ||
    !validId(currentUser?.uid) || profile?.role !== 'student' ||
    profile?.status !== 'approved' || profile?.deleted === true ||
    mockAccess?.uid !== currentUser.uid ||
    mockAccess?.contentType !== 'mock' ||
    mockAccess?.contentId !== mockData.id ||
    mockAccess?.status !== 'active' ||
    (mockAccess?.schoolId || 'maxima') !== (profile.schoolId || 'maxima') ||
    mockData.archived === true ||
    (mockData.schoolId || 'maxima') !== (profile.schoolId || 'maxima') ||
    !getMockEnabledSections(mockData)[section]
  ) {
    throw new Error('This mock resource is not available to this student.')
  }

  const linkedIds = section === 'writing'
    ? [mockData.writingId]
    : Array.isArray(mockData[`${section}Ids`])
      ? mockData[`${section}Ids`].filter(Boolean)
      : [mockData[`${section}Id`]].filter(Boolean)

  if (!linkedIds.includes(sourceId)) {
    throw new Error('The requested resource is not linked to this mock.')
  }

  if (section === 'reading' || section === 'listening') {
    try {
      await ensureMockObjectiveResourceCall({
        mockTestId: mockData.id,
        type: section,
        sourceId
      })
      ensureCurrent()

      const publicCollection =
        section === 'reading' ? 'studentReadings' : 'studentListenings'
      const snapshot = await getDocFromServer(
        doc(db, publicCollection, sourceId)
      )
      ensureCurrent()

      if (!snapshot.exists()) {
        throw new Error(
          `The sanitized ${section} resource could not be loaded for this mock.`
        )
      }

      return snapshot
    } catch (error) {
      ensureCurrent()
      const accessError = new Error(
        error?.message ||
        `The ${section} resource cannot be opened for this mock. ` +
          'Ask your teacher to check the mock assignment and the linked resource.'
      )
      accessError.code = error?.code
      throw accessError
    }
  }

  const sourceRef = doc(db, collectionName, sourceId)
  try {
    // Writing has no objective answer key, so the existing scoped mock access
    // remains in place for the linked writing resource.
    const snapshot = await getDocFromServer(sourceRef)
    ensureCurrent()
    return snapshot
  } catch (error) {
    ensureCurrent()
    if (error?.code !== 'permission-denied') throw error
  }

  try {
    await setDoc(
      doc(db, 'mockResourceAccess', currentUser.uid, collectionName, sourceId),
      {
        uid: currentUser.uid,
        mockTestId: mockData.id,
        sourceCollection: collectionName,
        sourceId,
        schemaVersion: 1,
        updatedAt: serverTimestamp()
      }
    )
    ensureCurrent()
    const snapshot = await getDocFromServer(sourceRef)
    ensureCurrent()
    return snapshot
  } catch (error) {
    ensureCurrent()
    if (error?.code === 'permission-denied') {
      const accessError = new Error(
        `The ${section} resource cannot be opened for this mock. ` +
        'Ask your teacher to check the mock assignment and the linked resource. ' +
        'No answers or results have been changed.'
      )
      accessError.code = error.code
      throw accessError
    }
    throw error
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

function baseGetMockProgressStorageKey(userId, mockId, attemptNumber = 1, mode = '') {
  return `mock_progress_${mockId}_${userId}${getAttemptStorageSuffix(attemptNumber, mode)}`
}

const mockDraftCall = httpsCallable(functions, 'mockDraft', { timeout: 12000 })

const saveLabels = {
  local: 'Saved on this device',
  synced: 'Saved on this device and backed up',
  cloud: 'Saved online. Device storage is unavailable. Stay connected.',
  pending: 'Device storage unavailable. Saving online… Keep this tab open.',
  offline: 'Saved on this device only. Reconnect to back up this attempt.',
  unsafe: 'Answers could not be saved. Keep this tab open and reconnect or free up device storage.'
}

export default function DoMockTest() {
  const attemptGeneration = useAttemptGeneration()
  const getMockProgressStorageKey = useCallback((...args) => baseGetMockProgressStorageKey(...args) + generationSuffix(attemptGeneration), [attemptGeneration])

  const { id } = useParams()
  const navigate = useNavigate()

  const [user, setUser] = useState(null)
  const [studentProfile, setStudentProfile] = useState(null)
  const [mock, setMock] = useState(null)
  const [listenings, setListenings] = useState([])
  const [readings, setReadings] = useState([])
  const [writing, setWriting] = useState(null)
  const [speakingAttempt, setSpeakingAttempt] = useState(null)
  const [loading, setLoading] = useState(true)
  const [progressHydrated, setProgressHydrated] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [reloadCount, setReloadCount] = useState(0)
  const [alreadySubmitted, setAlreadySubmitted] = useState(false)
  const [attemptState, setAttemptState] = useState(null)

  const [sectionIndex, setSectionIndex] = useState(0)
  const [maxUnlockedSectionIndex, setMaxUnlockedSectionIndex] = useState(0)
  const [listeningAnswers, setListeningAnswers] = useState({})
  const [readingAnswers, setReadingAnswers] = useState({})
  const [writingAnswers, setWritingAnswers] = useState({
    task1: '',
    task2: ''
  })

  const [listeningTimeLeft, setListeningTimeLeft] = useState(LISTENING_DURATION)
  const [readingTimeLeft, setReadingTimeLeft] = useState(READING_DURATION)
  const [writingTimeLeft, setWritingTimeLeft] = useState(WRITING_DURATION)

  const [listeningStarted, setListeningStarted] = useState(false)
  const [readingStarted, setReadingStarted] = useState(false)
  const [writingStarted, setWritingStarted] = useState(false)

  const [listeningLocked, setListeningLocked] = useState(false)
  const [readingLocked, setReadingLocked] = useState(false)
  const [writingLocked, setWritingLocked] = useState(false)

  const [finalResult, setFinalResult] = useState(null)
  const [completedSubmission, setCompletedSubmission] = useState(null)
  const [mockAiGateOutcome, setMockAiGateOutcome] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  // { text, retry }: retry holds the options of the submission to try again.
  const [problem, setProblem] = useState(null)

  const submittingRef = useRef(false)
  const handleSubmitMockRef = useRef(null)
  const restoredRef = useRef(false)
  const draftRef = useRef(null)
  const [checkpoint, setCheckpoint] = useState(null)
  const [saveStatus, setSaveStatus] = useState('')
  const [chooseCopy, setChooseCopy] = useState(null)
  const [leaving, setLeaving] = useState(false)
  const loadingRef = useRef(true)
  const audioRef = useRef(null)
  const audioLastTimeRef = useRef(0)
  const audioPlaybackStartedRef = useRef(false)
  const audioStreamFailedRef = useRef(false)
  const progressWriteAtRef = useRef(0)
  const audioSeekLockRef = useRef(false)
  const pendingAudioRestoreRef = useRef(null)
  const activeAudioKeyRef = useRef('')
  const listeningTickRef = useRef(null)
  const readingTickRef = useRef(null)
  const writingTickRef = useRef(null)
  const pendingListeningAutoPlayRef = useRef(false)
  const readingPassageScrollRef = useRef(null)
  const readingQuestionsScrollRef = useRef(null)

  const [audioReloadCount, setAudioReloadCount] = useState(0)
  const [audioStarted, setAudioStarted] = useState(false)
  const [audioLocked, setAudioLocked] = useState(false)
  const [audioWarning, setAudioWarning] = useState('')
  const [audioCurrentTime, setAudioCurrentTime] = useState(0)
  const [audioDuration, setAudioDuration] = useState(0)
  const [audioResumePending, setAudioResumePending] = useState(false)
  const [privateAudio, setPrivateAudio] = useState({ listeningId: '', url: '', error: '' })
  const [privateMapUrls, setPrivateMapUrls] = useState({})
  const [privateMapErrors, setPrivateMapErrors] = useState({})

  const activeDraftAttemptNumber = attemptState?.open
    ? Number(attemptState.nextAttemptNumber) || 2
    : attemptState && Number(attemptState.currentAttemptNumber) === 0
      ? 1
      : null

  const activeDraftMode = attemptState?.open ? attemptState.mode || '' : ''

  const storageKey = useMemo(() => {
    return user?.uid && id && activeDraftAttemptNumber
      ? getMockProgressStorageKey(
          user.uid,
          id,
          activeDraftAttemptNumber,
          activeDraftMode
        )
      : null
  }, [activeDraftAttemptNumber, activeDraftMode, id, user?.uid, getMockProgressStorageKey])

  useEffect(() => {
    loadingRef.current = loading
  }, [loading])

  useEffect(() => {
    let isActive = true
    let loadVersion = 0

    const unsub = onAuthStateChanged(auth, async currentUser => {
      const version = ++loadVersion
      const isCurrent = () => isActive && version === loadVersion

      setLoading(true)
      setProgressHydrated(false)
      setSaveStatus('')
      setChooseCopy(null)
      setCheckpoint(null)
      setStudentProfile(null)
      setLoadError('')
      setAttemptState(null)
      setAlreadySubmitted(false)
      setFinalResult(null)
      setCompletedSubmission(null)
      setMockAiGateOutcome(null)
      setProblem(null)
      setSectionIndex(0)
      setMaxUnlockedSectionIndex(0)
      setListeningAnswers({})
      setReadingAnswers({})
      setWritingAnswers({ task1: '', task2: '' })
      setListeningStarted(false)
      setReadingStarted(false)
      setWritingStarted(false)
      setAudioStarted(false)
      setAudioLocked(false)
      setAudioWarning('')
      setAudioCurrentTime(0)
      setSpeakingAttempt(null)
      setAudioDuration(0)
      setAudioResumePending(false)
      restoredRef.current = false
      pendingAudioRestoreRef.current = null
      audioLastTimeRef.current = 0
      audioPlaybackStartedRef.current = false
      audioStreamFailedRef.current = false
      activeAudioKeyRef.current = ''

      if (!currentUser) {
        navigate('/login')
        return
      }

      try {
        if (!isCurrent()) return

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

        setStudentProfile(profile)
        setUser(currentUser)

        // Stage 16F-G: studentAccess is the canonical Mock entitlement.
        const accessId = `${currentUser.uid}_mock_${id}`
        let accessSnap

        try {
          accessSnap = await getDocFromServer(doc(db, 'studentAccess', accessId))
        } catch (accessError) {
          if (!isCurrent()) return

          if (accessError?.code === 'permission-denied') {
            throw new Error('This Mock Test is not assigned to you.')
          }

          throw accessError
        }

        if (!isCurrent()) return

        if (!accessSnap.exists()) {
          throw new Error('This Mock Test is not assigned to you.')
        }

        const mockAccess = accessSnap.data() || {}

        if (
          mockAccess.uid !== currentUser.uid ||
          mockAccess.contentType !== 'mock' ||
          mockAccess.contentId !== id ||
          mockAccess.status !== 'active' ||
          (mockAccess.schoolId || 'maxima') !== (profile.schoolId || 'maxima')
        ) {
          throw new Error('This Mock Test is not active. Return to the dashboard and ask your teacher to check the assignment if you think this is a mistake.')
        }

        const mockSnap = await getDocFromServer(doc(db, 'mockTests', id))

        if (!isCurrent()) return

        if (!mockSnap.exists()) {
          throw new Error('Mock Test was not found. It may have been removed or archived by your teacher.')
        }

        const mockData = {
          id: mockSnap.id,
          ...mockSnap.data()
        }

        if (mockData.archived === true) {
          throw new Error('This Mock Test is archived or no longer available.')
        }

        setMock(mockData)
        setListeningTimeLeft(
          getMockSectionSeconds(mockData, 'listening')
        )
        setReadingTimeLeft(
          getMockSectionSeconds(mockData, 'reading')
        )
        setWritingTimeLeft(
          getMockSectionSeconds(mockData, 'writing')
        )

        const attemptResponse = await getStudentSubmissionAttemptStateCall({
          contentType: 'mock',
          contentId: id
        })

        if (!isCurrent()) return

        const nextAttemptState = attemptResponse?.data || {
          open: false,
          currentAttemptNumber: 0,
          resume: {}
        }

        setAttemptState(nextAttemptState)

        const retakeOpen = nextAttemptState.open === true
        const retakeResume = nextAttemptState.resume || {}
        const reopenAnswers =
          retakeOpen && nextAttemptState.mode === 'reopen_answers'

        if (retakeOpen) {
          setAlreadySubmitted(false)
          setCompletedSubmission(null)
          setFinalResult(null)
          setMockAiGateOutcome(null)
          setSectionIndex(0)
          setMaxUnlockedSectionIndex(0)
          setListeningAnswers(
            reopenAnswers ? (retakeResume.listeningAnswers || {}) : {}
          )
          setReadingAnswers(
            reopenAnswers ? (retakeResume.readingAnswers || {}) : {}
          )
          setWritingAnswers(
            reopenAnswers
              ? (retakeResume.writingAnswers || { task1: '', task2: '' })
              : { task1: '', task2: '' }
          )
          setListeningTimeLeft(getMockSectionSeconds(mockData, 'listening'))
          setReadingTimeLeft(getMockSectionSeconds(mockData, 'reading'))
          setWritingTimeLeft(getMockSectionSeconds(mockData, 'writing'))
          setListeningStarted(false)
          setReadingStarted(false)
          setWritingStarted(false)
          setAudioStarted(false)
          setAudioWarning('')
          setAudioCurrentTime(0)
          setAudioDuration(0)
          setAudioResumePending(false)
          pendingAudioRestoreRef.current = null
          audioLastTimeRef.current = 0
          audioPlaybackStartedRef.current = false
          audioStreamFailedRef.current = false
          activeAudioKeyRef.current = ''
        }

        let completedReviewSources = null

        if (!retakeOpen) {
          const existingSnap = await getStudentVisibleResultSnapshot('mock', id)

          if (!isCurrent()) return

          if (!existingSnap.empty) {
            setAlreadySubmitted(true)

            const submission = {
              id: existingSnap.docs[0].id,
              ...existingSnap.docs[0].data()
            }

            setCompletedSubmission(submission)
            setListeningAnswers(submission.listeningAnswers || {})
            setReadingAnswers(submission.readingAnswers || {})
            setWritingAnswers(
              submission.writingAnswers || {
                task1: '',
                task2: ''
              }
            )

            const reviewResponse = await getCompletedMockReviewCall({
              mockTestId: id
            })
            if (!isCurrent()) return
            const reviewPayload = reviewResponse?.data || {}
            completedReviewSources = reviewPayload.reviewSources || null
            setFinalResult(reviewPayload.result || submission.result || null)

            const key = getMockProgressStorageKey(currentUser.uid, id)
            try { localStorage.removeItem(key) } catch { /* no storage */ }
          }
        }

        const enabledSections = getMockEnabledSections(mockData)

        if (!Object.values(enabledSections).some(Boolean)) {
          throw new Error('Mini Mock does not include any enabled section.')
        }

        setListeningLocked(!enabledSections.listening)
        setReadingLocked(!enabledSections.reading)
        setWritingLocked(!enabledSections.writing)
        setAudioLocked(!enabledSections.listening)

        const readingIds = enabledSections.reading
          ? Array.isArray(mockData.readingIds)
            ? mockData.readingIds.filter(Boolean)
            : mockData.readingId
              ? [mockData.readingId]
              : []
          : []

        const listeningIds = enabledSections.listening
          ? Array.isArray(mockData.listeningIds)
            ? mockData.listeningIds.filter(Boolean)
            : mockData.listeningId
              ? [mockData.listeningId]
              : []
          : []

        if (enabledSections.listening && listeningIds.length === 0) {
          throw new Error('Mock test is missing a Listening resource.')
        }

        if (enabledSections.reading && readingIds.length === 0) {
          throw new Error('Mock test is missing a Reading resource.')
        }

        if (enabledSections.writing && !mockData.writingId) {
          throw new Error('Mock test is missing a Writing resource.')
        }

        if (completedReviewSources) {
          const reviewListenings = Array.isArray(completedReviewSources.listenings)
            ? completedReviewSources.listenings
            : []
          const reviewReadings = Array.isArray(completedReviewSources.readings)
            ? completedReviewSources.readings
            : []

          if (enabledSections.listening && reviewListenings.length !== listeningIds.length) {
            throw new Error('Completed Listening review data could not be loaded.')
          }

          if (enabledSections.reading && reviewReadings.length !== readingIds.length) {
            throw new Error('Completed Reading review data could not be loaded.')
          }

          if (enabledSections.writing && !completedReviewSources.writing) {
            throw new Error('Completed Writing review data could not be loaded.')
          }

          setListenings(reviewListenings)
          setReadings(reviewReadings)
          setWriting(completedReviewSources.writing || null)
          setLoading(false)
          return
        }

        const loadLinkedResource = (collectionName, sourceId) =>
          getAssignedMockResource({
            collectionName,
            sourceId,
            mockData,
            mockAccess,
            currentUser,
            profile,
            isCurrent
          })

        const [listeningDocs, readingDocs, writingSnap] = await Promise.all([
          enabledSections.listening
            ? Promise.all(
                listeningIds.map(listeningId =>
                  loadLinkedResource('listenings', listeningId)
                )
              )
            : Promise.resolve([]),
          enabledSections.reading
            ? Promise.all(
                readingIds.map(readingId =>
                  loadLinkedResource('readings', readingId)
                )
              )
            : Promise.resolve([]),
          enabledSections.writing
            ? loadLinkedResource('writingHomeworks', mockData.writingId)
            : Promise.resolve(null)
        ])

        if (!isCurrent()) return

        const loadedListenings = listeningDocs
          .filter(snap => snap.exists())
          .map(snap => ({ ...snap.data(), id: snap.id }))

        if (
          enabledSections.listening &&
          loadedListenings.length !== listeningIds.length
        ) {
          throw new Error(
            'One or more Listening tests linked to this mock could not be loaded.'
          )
        }

        const loadedReadings = readingDocs
          .filter(snap => snap.exists())
          .map(snap => ({ ...snap.data(), id: snap.id }))

        if (
          enabledSections.reading &&
          loadedReadings.length !== readingIds.length
        ) {
          throw new Error(
            'One or more Reading passages linked to this mock could not be loaded.'
          )
        }

        if (
          enabledSections.writing &&
          (!writingSnap || !writingSnap.exists())
        ) {
          throw new Error('Writing test was not found.')
        }

        setListenings(loadedListenings)
        setReadings(loadedReadings)
        setWriting(
          writingSnap && writingSnap.exists()
            ? { ...writingSnap.data(), id: writingSnap.id }
            : null
        )

        setLoading(false)
      } catch (error) {
        console.error('Could not load Mock Test:', error)
        if (isCurrent()) {
          setLoadError(
            error?.code === 'permission-denied'
              ? 'Mock Test access was denied. It may no longer be assigned to you, or one of its linked resources is no longer available.'
              : error?.message || 'Mock Test could not be loaded. Check your connection and retry.'
          )
          setLoading(false)
        }
      }
    })

    return () => {
      isActive = false
      unsub()
    }
  }, [id, navigate, reloadCount, getMockProgressStorageKey])

  useEffect(() => {
    if (!storageKey || loading || !mock || alreadySubmitted || finalResult || loadError) return
    const draft = openMockDraft({
      key: storageKey,
      request: data => mockDraftCall({ ...data, mockId: id, attempt: activeDraftAttemptNumber,
        generation: attemptGeneration }).then(result => result.data),
      status: setSaveStatus,
      ready: saved => { setChooseCopy(null); setCheckpoint({ key: storageKey, saved }) },
      decide: (local, cloud) => new Promise(resolve => setChooseCopy({ local, cloud, resolve }))
    })
    draftRef.current = draft
    return () => { draft.close(); draftRef.current = null }
  }, [storageKey, loading, mock, alreadySubmitted, finalResult, loadError, id, activeDraftAttemptNumber, attemptGeneration])

  useEffect(() => {
    if (alreadySubmitted || finalResult) return

    const handleBeforeUnload = event => {
      if (loadingRef.current) return
      event.preventDefault()
      event.returnValue = ''
    }

    window.addEventListener('beforeunload', handleBeforeUnload)

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
    }
  }, [alreadySubmitted, finalResult])

  const listeningParts = useMemo(() => {
    return listenings.flatMap((listeningItem, listeningIndex) => {
      const normalizedParts = normalizeListeningParts(listeningItem)

      return normalizedParts.map((part, partIndex) => {
        const sourcePartId = part.id || `part-${partIndex + 1}`

        return {
          ...part,
          id: `${listeningItem.id}_${sourcePartId}`,
          originalPartId: part.id,
          listeningId: listeningItem.id,
          listeningTitle: listeningItem.title || `Listening ${listeningIndex + 1}`,
          listeningAudioUrl: listeningItem.audioUrl || '',
          listeningAudioStoragePath: listeningItem.audioStoragePath || '',
          listeningInstructions: listeningItem.instructions || '',
          questions: (part.questions || []).map((question, questionIndex) => ({
            ...question,
            originalQuestionId: question.id || '',
            id: `${listeningItem.id}__${sourcePartId}__${question.id || questionIndex}`
          })),
          displayTitle:
            listenings.length > 1
              ? `L${listeningIndex + 1}`
              : part.title || `Part ${partIndex + 1}`
        }
      })
    })
  }, [listenings])

  const enabledSections = useMemo(
    () => getMockEnabledSections(mock),
    [mock]
  )

  const writingMode = useMemo(
    () => getMockWritingMode(mock, writing),
    [mock, writing]
  )

  const hasWritingTask1 =
    enabledSections.writing && writingMode !== 'task2_only'
  const hasWritingTask2 =
    enabledSections.writing && writingMode !== 'task1_only'
  const mockTypeLabel = getMockTypeLabel(mock)
  const isMiniMock = getMockType(mock) === 'mini_mock'
  const mockFlowLabel = getMockFlowLabel(mock, writingMode)

  const sections = useMemo(() => {
    const flow = [{ key: 'intro', label: 'Start' }]

    if (enabledSections.listening) {
      flow.push(
        ...listeningParts.map((part, index) => ({
          key: `listening-${index}`,
          label: `L${index + 1}`,
          listeningPart: part,
          listeningPartIndex: index
        }))
      )
    }

    if (enabledSections.reading) {
      if (enabledSections.listening) {
        flow.push({
          key: 'prepare-reading',
          label: 'Prepare Reading',
          transitionFrom: 'listening'
        })
      }

      flow.push(
        ...readings.map((reading, index) => ({
          key: `reading-${index}`,
          label: `Reading ${index + 1}`,
          reading,
          readingIndex: index
        }))
      )
    }

    if (enabledSections.writing) {
      if (enabledSections.reading || enabledSections.listening) {
        flow.push({
          key: 'prepare-writing',
          label: 'Prepare Writing',
          transitionFrom: enabledSections.reading
            ? 'reading'
            : 'listening'
        })
      }

      if (hasWritingTask1) {
        flow.push({
          key: 'writing-task1',
          label: 'Writing T1'
        })
      }

      if (hasWritingTask2) {
        flow.push({
          key: 'writing-task2',
          label: 'Writing T2'
        })
      }
    }

    if (mock?.speakingConfig?.enabled === true) flow.push({ key: 'speaking', label: 'Speaking' })
    flow.push({ key: 'review', label: 'Review' })

    return flow
  }, [
    readings,
    listeningParts,
    enabledSections,
    hasWritingTask1,
    hasWritingTask2,
    mock?.speakingConfig?.enabled
  ])

  const activeSection = sections[sectionIndex] || sections[0]
  const [ask, confirmDialog] = useExamConfirm(
    [id, activeSection.key, submitting, alreadySubmitted, saveStatus === 'conflict', listeningLocked, readingLocked, writingLocked].join('|'))
  useEffect(() => {
    if (!storageKey || restoredRef.current || loading || !mock || checkpoint?.key !== storageKey) return
    if (alreadySubmitted || finalResult) return

    const saved = checkpoint.saved

    if (!saved) {
      restoredRef.current = true
      setProgressHydrated(true)
      return
    }

    const restoredSectionIndex = resumeSection(sections, saved)
    setSectionIndex(restoredSectionIndex)
    setMaxUnlockedSectionIndex(Math.max(saved.maxUnlockedSectionIndex || 0, restoredSectionIndex))
    setListeningAnswers(saved.listeningAnswers || {})
    setReadingAnswers(saved.readingAnswers || {})
    setWritingAnswers(saved.writingAnswers || { task1: '', task2: '' })
    setSpeakingAttempt(saved.speakingAttempt || null)

    const restoredListeningStarted = Boolean(saved.listeningStarted)
    const restoredReadingStarted = Boolean(saved.readingStarted)
    const restoredWritingStarted = Boolean(saved.writingStarted)

    const savedAt = new Date(saved.updatedAt || 0).getTime()
    const elapsedSinceSave = Number.isFinite(savedAt) && savedAt > 0
      ? Math.max(0, Math.floor((Date.now() - savedAt) / 1000))
      : 0

    const enabledSections = getMockEnabledSections(mock)

    const savedListeningLocked =
      !enabledSections.listening ||
      Boolean(saved.listeningLocked) ||
      restoredReadingStarted ||
      restoredWritingStarted

    const savedReadingLocked =
      !enabledSections.reading ||
      Boolean(saved.readingLocked) ||
      restoredWritingStarted

    const savedWritingLocked =
      !enabledSections.writing ||
      Boolean(saved.writingLocked)

    const restoredListeningTime =
      restoredListeningStarted && !savedListeningLocked
        ? Math.max(
            (saved.listeningTimeLeft ?? getMockSectionSeconds(mock, 'listening')) -
              elapsedSinceSave,
            0
          )
        : saved.listeningTimeLeft ?? getMockSectionSeconds(mock, 'listening')

    const restoredReadingTime =
      restoredReadingStarted && !savedReadingLocked
        ? Math.max(
            (saved.readingTimeLeft ?? getMockSectionSeconds(mock, 'reading')) -
              elapsedSinceSave,
            0
          )
        : saved.readingTimeLeft ?? getMockSectionSeconds(mock, 'reading')

    const restoredWritingTime =
      restoredWritingStarted && !savedWritingLocked
        ? Math.max(
            (saved.writingTimeLeft ?? getMockSectionSeconds(mock, 'writing')) -
              elapsedSinceSave,
            0
          )
        : saved.writingTimeLeft ?? getMockSectionSeconds(mock, 'writing')

    setListeningTimeLeft(restoredListeningTime)
    setReadingTimeLeft(restoredReadingTime)
    setWritingTimeLeft(restoredWritingTime)

    setListeningStarted(
      enabledSections.listening && restoredListeningStarted
    )
    setReadingStarted(
      enabledSections.reading && restoredReadingStarted
    )
    setWritingStarted(
      enabledSections.writing && restoredWritingStarted
    )

    setListeningLocked(savedListeningLocked || restoredListeningTime <= 0)
    setReadingLocked(savedReadingLocked || restoredReadingTime <= 0)
    setWritingLocked(savedWritingLocked || restoredWritingTime <= 0)

    const { time: restoredAudioTime, duration: savedAudioDuration } = savedMockAudioPosition(saved)
    const hadAudioStarted = Boolean(saved.audioStarted)
    const restoredAudioLocked = Boolean(saved.audioLocked) ||
      savedListeningLocked || restoredListeningTime <= 0

    pendingAudioRestoreRef.current = hadAudioStarted
      ? {
          sourceUrl:
            typeof saved.audioSourceUrl === 'string'
              ? saved.audioSourceUrl
              : '',
          time: restoredAudioTime,
          duration: savedAudioDuration,
          shouldResume: !restoredAudioLocked
        }
      : null

    audioLastTimeRef.current = restoredAudioTime
    audioPlaybackStartedRef.current = hadAudioStarted
    setAudioCurrentTime(restoredAudioTime)
    setAudioDuration(savedAudioDuration)
    setAudioStarted(hadAudioStarted)
    setAudioLocked(restoredAudioLocked)
    setAudioResumePending(hadAudioStarted && !restoredAudioLocked)

    if (Boolean(saved.audioLocked)) {
      setAudioWarning(
        'Listening audio finished. You cannot replay it.'
      )
    } else if (hadAudioStarted && !restoredAudioLocked) {
      setAudioWarning(
        'Listening audio will resume from the saved position. If autoplay is blocked, click Resume Audio.'
      )
    }

    restoredRef.current = true
    setProgressHydrated(true)
  }, [storageKey, loading, alreadySubmitted, finalResult, mock, checkpoint, sections])

  const lastProgress = useRef([])
  useLayoutEffect(() => {
    if (!storageKey || loading || !progressHydrated || !mock || alreadySubmitted || finalResult) return

    const persistProgress = () => {
      const mediaTime = Number(audioRef.current?.currentTime)
      const mediaDuration = Number(audioRef.current?.duration)

      const data = {
        sectionIndex,
        sectionKey: activeSection.key,
        speakingAttempt: speakingAttempt ? {
          id: speakingAttempt.id, status: speakingAttempt.status,
          answers: (speakingAttempt.answers || []).map(({ questionId, duration, interrupted }) =>
            ({ questionId, duration, interrupted }))
        } : null,
        maxUnlockedSectionIndex,
        listeningAnswers,
        readingAnswers,
        writingAnswers,
        listeningTimeLeft,
        readingTimeLeft,
        writingTimeLeft,
        listeningStarted,
        readingStarted,
        writingStarted,
        listeningLocked,
        readingLocked,
        writingLocked,
        audioStarted,
        audioLocked,
        audioResumePending,
        audioCurrentTime: mockAudioCheckpoint(
          mediaTime, audioLastTimeRef.current, pendingAudioRestoreRef.current?.time
        ),
        audioDuration:
          Number.isFinite(mediaDuration) && mediaDuration > 0
            ? mediaDuration
            : Math.max(0, Number(audioDuration) || 0),
        // Persist a stable identity, never a temporary blob: URL or download token.
        audioSourceUrl: activeSection.key?.startsWith('listening-')
          ? (activeSection.listeningPart?.listeningAudioStoragePath
              ? `private:${activeSection.listeningPart.listeningId}`
              : activeSection.listeningPart?.listeningAudioUrl || '')
          : '',
        updatedAt: new Date().toISOString()
      }

      draftRef.current?.save(data, progressChanged)
      progressWriteAtRef.current = Date.now()
    }

    // Write answer and navigation changes synchronously. Throttle only transient media ticks.
    const trackedProgress = [sectionIndex, listeningAnswers, readingAnswers, writingAnswers, speakingAttempt,
      listeningLocked, readingLocked, writingLocked, listeningStarted, readingStarted, writingStarted, audioLocked, audioStarted]
    const progressChanged = !lastProgress.current.length || lastProgress.current.some((item, i) => item !== trackedProgress[i])
    lastProgress.current = trackedProgress
    if (progressChanged || Date.now() - progressWriteAtRef.current >= 1000) persistProgress()
    const onHidden = () => {
      if (document.hidden) { persistProgress(); void draftRef.current?.flush() }
    }
    window.addEventListener('pagehide', persistProgress, true)
    window.addEventListener('offline', persistProgress)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      window.removeEventListener('pagehide', persistProgress, true)
      window.removeEventListener('offline', persistProgress)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [
    storageKey,
    loading,
    progressHydrated,
    alreadySubmitted,
    finalResult,
    sectionIndex,
    maxUnlockedSectionIndex,
    listeningAnswers,
    readingAnswers,
    writingAnswers,
    listeningTimeLeft,
    readingTimeLeft,
    writingTimeLeft,
    listeningStarted,
    readingStarted,
    writingStarted,
    listeningLocked,
    readingLocked,
    writingLocked,
    audioStarted,
    audioLocked,
    audioResumePending,
    audioCurrentTime,
    audioDuration,
    speakingAttempt
  ])


  useEffect(() => {
    if (activeSection.key !== 'speaking') return
    setListeningLocked(true); setAudioLocked(true); setReadingLocked(true); setWritingLocked(true)
    audioRef.current?.pause()
  }, [activeSection.key])

  const activeListeningPart = activeSection.key?.startsWith('listening-')
    ? activeSection.listeningPart
    : null
  const activePrivateListeningId = activeListeningPart?.listeningAudioStoragePath
    ? activeListeningPart.listeningId
    : ''
  const activeListeningAudioKey = activeListeningPart
    ? `${activeListeningPart.listeningId}::${activeListeningPart.listeningAudioStoragePath || activeListeningPart.listeningAudioUrl || ''}`
    : ''
  const activeListeningAudioSrc = activePrivateListeningId
    ? (privateAudio.listeningId === activePrivateListeningId ? privateAudio.url : '')
    : (activeListeningPart?.listeningAudioUrl || '')

  const checkpointInterruptedAudio = () => {
    const time = mockAudioCheckpoint(
      audioRef.current?.currentTime, audioLastTimeRef.current,
      pendingAudioRestoreRef.current?.time
    )
    audioLastTimeRef.current = time
    const shouldResume = audioPlaybackStartedRef.current && !listeningLocked && !audioLocked
    pendingAudioRestoreRef.current = {
      sourceUrl: activePrivateListeningId
        ? `private:${activePrivateListeningId}`
        : activeListeningPart?.listeningAudioUrl || '',
      time, duration: audioDuration, shouldResume
    }
    setAudioCurrentTime(time)
    setAudioResumePending(shouldResume)
  }

  const retryInterruptedAudio = () => {
    if (!audioStreamFailedRef.current || listeningLocked || audioLocked ||
        !activeSection.key?.startsWith('listening-')) return
    checkpointInterruptedAudio()
    audioStreamFailedRef.current = false
    if (activePrivateListeningId) setAudioReloadCount(count => count + 1)
    else audioRef.current?.load()
  }

  useEffect(() => {
    window.addEventListener('online', retryInterruptedAudio)
    return () => window.removeEventListener('online', retryInterruptedAudio)
  }, [activeListeningAudioKey, audioDuration, listeningLocked, audioLocked])

  // Load protected audio only for the active Listening source. Keep Blob URLs
  // session-local, and retain the same audio object while moving between parts.
  useEffect(() => {
    const controller = new AbortController()
    let createdUrl = ''
    setPrivateAudio({ listeningId: activePrivateListeningId, url: '', error: '' })
    if (activePrivateListeningId) {
      loadPrivateListeningMedia({
        listeningId: activePrivateListeningId, mockTestId: id,
        asset: 'audio', parallelChunks: 3,
        progressive: shouldUseProgressiveMockAudio(audioLastTimeRef.current, pendingAudioRestoreRef.current),
          onStreamError: error => {
            if (controller.signal.aborted) return
            audioStreamFailedRef.current = true
            checkpointInterruptedAudio()
            console.error('Protected Mock Listening stream:', error)
            setPrivateAudio(previous => previous.listeningId === activePrivateListeningId
              ? { ...previous, error: 'Audio connection was interrupted. Reconnect and select Retry Audio to continue from the saved position. The exam timer continues.' }
              : previous)
          },
          signal: controller.signal
      }).then(url => {
        if (controller.signal.aborted) URL.revokeObjectURL(url)
        else { createdUrl = url; setPrivateAudio({ listeningId: activePrivateListeningId, url, error: '' }) }
      }).catch(error => {
        if (!controller.signal.aborted) {
          audioStreamFailedRef.current = true
          checkpointInterruptedAudio()
          console.error('Protected Mock Listening audio:', error)
          setPrivateAudio({ listeningId: activePrivateListeningId, url: '', error: 'Secure audio could not be loaded. Reconnect and select Retry Audio. The exam timer continues.' })
        }
      })
    }
    return () => { controller.abort(); if (createdUrl) URL.revokeObjectURL(createdUrl) }
  }, [id, activePrivateListeningId, activeListeningPart?.listeningAudioStoragePath, audioReloadCount])

  // Mock question IDs are namespaced. Authorization requires the ORIGINAL
  // Listening question and part IDs, not the Mock rendering IDs.
  useEffect(() => {
    const controller = new AbortController()
    const createdUrls = []
    setPrivateMapUrls({})
    setPrivateMapErrors({})
    const part = activeListeningPart
    if (part) {
      const source = listenings.find(item => item.id === part.listeningId)
      const sourcePart = Array.isArray(source?.parts)
        ? source.parts.find(item => item.id === part.originalPartId)
        : null
      for (const question of part.questions || []) {
        if (question.type !== 'map' || !question.mapImageStoragePath) continue
        const key = `${part.id}::${question.id}`
        if (!question.originalQuestionId) {
          setPrivateMapErrors(prev => ({ ...prev, [key]: true }))
          continue
        }
        loadPrivateListeningMedia({
          listeningId: part.listeningId, mockTestId: id,
          asset: 'map', questionId: question.originalQuestionId,
          partId: sourcePart?.id || '', signal: controller.signal
        }).then(url => {
          if (controller.signal.aborted) URL.revokeObjectURL(url)
          else { createdUrls.push(url); setPrivateMapUrls(prev => ({ ...prev, [key]: url })) }
        }).catch(error => {
          if (!controller.signal.aborted) {
            console.error('Protected Mock Listening map:', error)
            setPrivateMapErrors(prev => ({ ...prev, [key]: true }))
          }
        })
      }
    }
    return () => { controller.abort(); createdUrls.forEach(url => URL.revokeObjectURL(url)) }
  }, [id, activeListeningPart, listenings])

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

  const getListeningPartProgress = part => {
    let answered = 0
    let total = 0

    ;(part?.questions || []).forEach(question => {
      if (question.type === 'table' || question.type === 'note') {
        question.rows?.forEach(row => {
          row.cells?.forEach((cell, cellIndex) => {
            if (cell.type !== 'blank') return

            total++

            if (
              hasAnswerValue(
                listeningAnswers[
                  tableAnswerKey(question.id, row.id, cellIndex)
                ]
              )
            ) {
              answered++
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

            if (
              hasAnswerValue(
                listeningAnswers[
                  listeningCompletionAnswerKey(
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

        return
      }

      if (question.type === 'map') {
        question.mapItems?.forEach(item => {
          total++

          if (
            hasAnswerValue(
              listeningAnswers[mapAnswerKey(question.id, item.id)]
            )
          ) {
            answered++
          }
        })

        return
      }

      if (question.type === 'matching') {
        question.matchingItems?.forEach(item => {
          total++

          if (
            hasAnswerValue(
              listeningAnswers[
                matchingAnswerKey(question.id, item.id)
              ]
            )
          ) {
            answered++
          }
        })

        return
      }

      if (question.type === 'mcq' && question.mode === 'multi') {
        const required = question.answerCount || question.answers?.length || 2
        const selected = Array.isArray(listeningAnswers[question.id])
          ? listeningAnswers[question.id].filter(Boolean)
          : []

        total += required
        answered += Math.min(selected.length, required)
        return
      }

      total++

      if (hasAnswerValue(listeningAnswers[question.id])) {
        answered++
      }
    })

    return {
      answered,
      total,
      complete: total > 0 && answered >= total
    }
  }

  const getReadingProgress = reading => {
    let answered = 0
    let total = 0
    const answerSet = readingAnswers[reading?.id] || {}

    ;(reading?.questions || []).forEach(question => {
      if (question.type === 'shortAnswer') {
        getReadingShortAnswerItems(question).forEach(item => {
          total++

          if (hasAnswerValue(answerSet[question.id]?.[item.id])) {
            answered++
          }
        })

        return
      }

      if (question.type === 'matching') {
        question.paragraphs?.forEach(paragraph => {
          total++

          if (
            hasAnswerValue(
              answerSet[question.id]?.[paragraph.letter]
            )
          ) {
            answered++
          }
        })

        return
      }

      if (
        question.type === 'matchingInformation' ||
        question.type === 'sentenceEndings' ||
        question.type === 'summaryOptions'
      ) {
        question.items?.forEach(item => {
          total++

          if (hasAnswerValue(answerSet[question.id]?.[item.id])) {
            answered++
          }
        })

        return
      }

      if (question.type === 'noteCompletion') {
        question.paragraphs?.forEach(paragraph => {
          paragraph.parts?.forEach(part => {
            if (part.type !== 'blank') return

            total++

            if (
              hasAnswerValue(
                answerSet[
                  noteAnswerKey(
                    question.id,
                    paragraph.id,
                    part.id
                  )
                ]
              )
            ) {
              answered++
            }
          })
        })

        return
      }

      if (
        question.type === 'table' ||
        question.type === 'summary' ||
        question.type === 'note'
      ) {
        question.rows?.forEach(row => {
          row.cells?.forEach((cell, cellIndex) => {
            if (cell.type !== 'blank') return

            total++

            if (
              hasAnswerValue(
                answerSet[
                  tableAnswerKey(question.id, row.id, cellIndex)
                ]
              )
            ) {
              answered++
            }
          })
        })

        return
      }

      if (question.type === 'mcq' && question.mode === 'multi') {
        const required = question.answerCount || question.answers?.length || 2
        const selected = Array.isArray(answerSet[question.id])
          ? answerSet[question.id].filter(Boolean)
          : []

        total += required
        answered += Math.min(selected.length, required)
        return
      }

      total++

      if (hasAnswerValue(answerSet[question.id])) {
        answered++
      }
    })

    return {
      answered,
      total,
      complete: total > 0 && answered >= total
    }
  }

  const getListeningOverallProgress = () =>
    listeningParts.reduce(
      (summary, part) => {
        const progress = getListeningPartProgress(part)

        return {
          answered: summary.answered + progress.answered,
          total: summary.total + progress.total
        }
      },
      { answered: 0, total: 0 }
    )

  const getReadingOverallProgress = () =>
    readings.reduce(
      (summary, reading) => {
        const progress = getReadingProgress(reading)

        return {
          answered: summary.answered + progress.answered,
          total: summary.total + progress.total
        }
      },
      { answered: 0, total: 0 }
    )

  const getActiveSectionProgress = () => {
    if (activeSection.key?.startsWith('listening-')) {
      return getListeningPartProgress(activeSection.listeningPart)
    }

    if (activeSection.key?.startsWith('reading-')) {
      return getReadingProgress(activeSection.reading)
    }

    return null
  }


  useEffect(() => {
    const timeout = setTimeout(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' })

      if (readingPassageScrollRef.current) {
        readingPassageScrollRef.current.scrollTop = 0
      }

      if (readingQuestionsScrollRef.current) {
        readingQuestionsScrollRef.current.scrollTop = 0
      }
    }, 0)

    return () => clearTimeout(timeout)
  }, [sectionIndex])

  useEffect(() => {
    if (!activeListeningAudioKey) return

    if (activeAudioKeyRef.current === activeListeningAudioKey) {
      return
    }

    activeAudioKeyRef.current = activeListeningAudioKey

    const pendingRestore = pendingAudioRestoreRef.current
    const currentSourceUrl = activeListeningPart?.listeningAudioStoragePath
      ? `private:${activeListeningPart.listeningId}`
      : (activeListeningPart?.listeningAudioUrl || '')
    const restoreMatchesCurrentAudio =
      pendingRestore &&
      (!pendingRestore.sourceUrl ||
        pendingRestore.sourceUrl === currentSourceUrl ||
        (activeListeningPart?.listeningAudioStoragePath &&
          pendingRestore.sourceUrl === activeListeningPart.listeningAudioUrl))

    if (restoreMatchesCurrentAudio) {
      const restoredTime = Math.max(0, Number(pendingRestore.time) || 0)
      const restoredDuration = Math.max(
        0,
        Number(pendingRestore.duration) || 0
      )

      audioLastTimeRef.current = restoredTime
      audioSeekLockRef.current = false
      setAudioCurrentTime(restoredTime)
      setAudioDuration(restoredDuration)
      setAudioStarted(true)
      setAudioResumePending(Boolean(pendingRestore.shouldResume))

      if (pendingRestore.shouldResume) {
        setAudioWarning(
          'Listening audio will resume from the saved position. If autoplay is blocked, click Resume Audio.'
        )
      }

      return
    }

    pendingAudioRestoreRef.current = null
    audioPlaybackStartedRef.current = false
    audioStreamFailedRef.current = false
    setAudioStarted(false)
    setAudioLocked(false)
    setAudioResumePending(false)
    setAudioWarning('')
    setAudioCurrentTime(0)
    setAudioDuration(0)
    audioLastTimeRef.current = 0
    audioSeekLockRef.current = false

    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.currentTime = 0
    }
  }, [activeListeningAudioKey, activeListeningPart?.listeningAudioUrl, activeListeningPart?.listeningAudioStoragePath])

  useEffect(() => {
    if (!activeSection.key?.startsWith('listening-')) return
    if (!pendingListeningAutoPlayRef.current) return
    // Do not discard the initial autoplay intent while protected media loads.
    if (activePrivateListeningId && !activeListeningAudioSrc) return

    const timeout = setTimeout(() => {
      if (!audioRef.current || listeningLocked || audioLocked) {
        pendingListeningAutoPlayRef.current = false
        return
      }

      audioRef.current.play()
        .then(() => {
          setAudioStarted(true)
          setAudioWarning('')
        })
        .catch(() => {
          setAudioWarning('Your browser blocked automatic audio playback. Please click Play to start the listening audio.')
        })
        .finally(() => {
          pendingListeningAutoPlayRef.current = false
        })
    }, 250)

    return () => clearTimeout(timeout)
  }, [activeSection.key, listeningLocked, audioLocked, activePrivateListeningId, activeListeningAudioSrc])

  useEffect(() => {
    if (!listeningStarted || listeningLocked) return

    if (listeningTimeLeft <= 0) {
      setListeningLocked(true)
      setAudioLocked(true)
      return
    }

    listeningTickRef.current = Date.now()

    const interval = setInterval(() => {
      setListeningTimeLeft(prev => {
        const now = Date.now()
        const elapsed = Math.max(
          1,
          Math.floor((now - (listeningTickRef.current || now)) / 1000)
        )

        listeningTickRef.current = now

        const next = Math.max(prev - elapsed, 0)

        if (next <= 0) {
          setListeningLocked(true)
          setAudioLocked(true)
          return 0
        }

        return next
      })
    }, 1000)

    return () => clearInterval(interval)
  }, [listeningStarted, listeningLocked, listeningTimeLeft])

  useEffect(() => {
    if (!readingStarted || readingLocked) return

    if (readingTimeLeft <= 0) {
      setReadingLocked(true)
      return
    }

    readingTickRef.current = Date.now()

    const interval = setInterval(() => {
      setReadingTimeLeft(prev => {
        const now = Date.now()
        const elapsed = Math.max(
          1,
          Math.floor((now - (readingTickRef.current || now)) / 1000)
        )

        readingTickRef.current = now

        const next = Math.max(prev - elapsed, 0)

        if (next <= 0) {
          setReadingLocked(true)
          return 0
        }

        return next
      })
    }, 1000)

    return () => clearInterval(interval)
  }, [readingStarted, readingLocked, readingTimeLeft])

  useEffect(() => {
    if (!writingStarted || writingLocked) return

    if (writingTimeLeft <= 0) {
      setWritingLocked(true)
      return
    }

    writingTickRef.current = Date.now()

    const interval = setInterval(() => {
      setWritingTimeLeft(prev => {
        const now = Date.now()
        const elapsed = Math.max(
          1,
          Math.floor((now - (writingTickRef.current || now)) / 1000)
        )

        writingTickRef.current = now

        const next = Math.max(prev - elapsed, 0)

        if (next <= 0) {
          setWritingLocked(true)
          return 0
        }

        return next
      })
    }, 1000)

    return () => clearInterval(interval)
  }, [writingStarted, writingLocked, writingTimeLeft])

  useEffect(() => {
    if (
      !listeningStarted ||
      listeningTimeLeft > 0 ||
      !activeSection.key?.startsWith('listening-')
    ) {
      return
    }

    const nextSectionIndex = sections.findIndex(
      (section, index) =>
        index > sectionIndex &&
        !section.key.startsWith('listening-')
    )

    if (nextSectionIndex < 0) return

    setListeningLocked(true)
    setAudioLocked(true)

    if (audioRef.current) {
      audioRef.current.pause()
    }

    setSectionIndex(nextSectionIndex)
    setMaxUnlockedSectionIndex(previous =>
      Math.max(previous, nextSectionIndex)
    )
  }, [
    listeningStarted,
    listeningTimeLeft,
    activeSection.key,
    sections,
    sectionIndex
  ])

  useEffect(() => {
    if (
      !readingStarted ||
      readingTimeLeft > 0 ||
      !activeSection.key?.startsWith('reading-')
    ) {
      return
    }

    const nextSectionIndex = sections.findIndex(
      (section, index) =>
        index > sectionIndex &&
        !section.key.startsWith('reading-')
    )

    if (nextSectionIndex < 0) return

    setReadingLocked(true)
    setSectionIndex(nextSectionIndex)
    setMaxUnlockedSectionIndex(previous =>
      Math.max(previous, nextSectionIndex)
    )
  }, [
    readingStarted,
    readingTimeLeft,
    activeSection.key,
    sections,
    sectionIndex
  ])

  useEffect(() => {
    if (activeSection.key?.startsWith('listening-') && !listeningStarted && !listeningLocked) {
      setListeningStarted(true)
    }

    if (activeSection.key?.startsWith('reading-') && !readingStarted && !readingLocked) {
      setReadingStarted(true)
    }

    if (
      (activeSection.key === 'writing-task1' || activeSection.key === 'writing-task2') &&
      !writingStarted &&
      !writingLocked
    ) {
      setWritingStarted(true)
    }
  }, [
    activeSection.key,
    listeningStarted,
    readingStarted,
    writingStarted,
    listeningLocked,
    readingLocked,
    writingLocked,
    enabledSections
  ])

  const handleListeningAnswer = (questionId, value) => {
    if (listeningLocked) return

    setListeningAnswers(prev => ({
      ...prev,
      [questionId]: value
    }))
  }

  const handleListeningMultiAnswer = (question, letter) => {
    if (listeningLocked) return

    const maxSelections =
      question.answerCount || question.answers?.length || 2

    setListeningAnswers(prev => {
      const current = Array.isArray(prev[question.id]) ? prev[question.id] : []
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

  const handleListeningTableAnswer = (questionId, rowId, cellIndex, value) => {
    if (listeningLocked) return

    setListeningAnswers(prev => ({
      ...prev,
      [tableAnswerKey(questionId, rowId, cellIndex)]: value
    }))
  }

  const handleListeningCompletionAnswer = (questionId, sectionId, itemId, value) => {
    if (listeningLocked) return

    setListeningAnswers(prev => ({
      ...prev,
      [listeningCompletionAnswerKey(questionId, sectionId, itemId)]: value
    }))
  }

  const handleListeningMapAnswer = (questionId, itemId, value) => {
    if (listeningLocked) return

    setListeningAnswers(prev => ({
      ...prev,
      [mapAnswerKey(questionId, itemId)]: value
    }))
  }

  const handleListeningMatchingAnswer = (questionId, itemId, value) => {
    if (listeningLocked) return

    setListeningAnswers(prev => ({
      ...prev,
      [matchingAnswerKey(questionId, itemId)]: value
    }))
  }

  const handleReadingAnswer = (readingId, questionId, value) => {
    if (readingLocked) return

    setReadingAnswers(prev => ({
      ...prev,
      [readingId]: {
        ...(prev[readingId] || {}),
        [questionId]: value
      }
    }))
  }

  const handleReadingMultiAnswer = (readingId, question, letter) => {
    if (readingLocked) return

    const maxSelections =
      question.answerCount || question.answers?.length || 2

    setReadingAnswers(prev => {
      const readingSet = prev[readingId] || {}
      const current = Array.isArray(readingSet[question.id])
        ? readingSet[question.id]
        : []
      const updated = current.includes(letter)
        ? current.filter(item => item !== letter)
        : current.length < maxSelections
          ? [...current, letter]
          : current

      return {
        ...prev,
        [readingId]: {
          ...readingSet,
          [question.id]: updated
        }
      }
    })
  }

  const handleReadingMatching = (readingId, questionId, paragraphLetter, value) => {
    if (readingLocked) return

    setReadingAnswers(prev => {
      const readingSet = prev[readingId] || {}
      const currentQuestion = readingSet[questionId] || {}

      return {
        ...prev,
        [readingId]: {
          ...readingSet,
          [questionId]: {
            ...currentQuestion,
            [paragraphLetter]: value
          }
        }
      }
    })
  }

  const handleReadingMatchingInformation = (readingId, questionId, itemId, value) => {
    if (readingLocked) return

    setReadingAnswers(prev => {
      const readingSet = prev[readingId] || {}
      const currentQuestion = readingSet[questionId] || {}

      return {
        ...prev,
        [readingId]: {
          ...readingSet,
          [questionId]: {
            ...currentQuestion,
            [itemId]: value
          }
        }
      }
    })
  }

  const handleReadingShortAnswer = (readingId, questionId, itemId, value) => {
    if (readingLocked) return

    setReadingAnswers(prev => {
      const readingSet = prev[readingId] || {}
      const currentQuestion = readingSet[questionId] || {}

      return {
        ...prev,
        [readingId]: {
          ...readingSet,
          [questionId]: {
            ...currentQuestion,
            [itemId]: value
          }
        }
      }
    })
  }

  const handleReadingSentenceEnding = (readingId, questionId, itemId, value) => {
    if (readingLocked) return

    setReadingAnswers(prev => {
      const readingSet = prev[readingId] || {}
      const currentQuestion = readingSet[questionId] || {}

      return {
        ...prev,
        [readingId]: {
          ...readingSet,
          [questionId]: {
            ...currentQuestion,
            [itemId]: value
          }
        }
      }
    })
  }

  const handleReadingSummaryOption = (readingId, questionId, itemId, value) => {
    if (readingLocked) return

    setReadingAnswers(prev => {
      const readingSet = prev[readingId] || {}
      const currentQuestion = readingSet[questionId] || {}

      return {
        ...prev,
        [readingId]: {
          ...readingSet,
          [questionId]: {
            ...currentQuestion,
            [itemId]: value
          }
        }
      }
    })
  }

  const handleReadingTableAnswer = (readingId, questionId, rowId, cellIndex, value) => {
    if (readingLocked) return

    const key = tableAnswerKey(questionId, rowId, cellIndex)

    setReadingAnswers(prev => ({
      ...prev,
      [readingId]: {
        ...(prev[readingId] || {}),
        [key]: value
      }
    }))
  }

  const handleReadingNoteCompletion = (readingId, questionId, paragraphId, partId, value) => {
    if (readingLocked) return

    const key = noteAnswerKey(questionId, paragraphId, partId)

    setReadingAnswers(prev => ({
      ...prev,
      [readingId]: {
        ...(prev[readingId] || {}),
        [key]: value
      }
    }))
  }

  const isReadingNotePartCorrect = (readingId, question, paragraph, part) => {
    const key = noteAnswerKey(question.id, paragraph.id, part.id)
    const userAnswer = readingAnswers[readingId]?.[key]

    if (question.mode === 'choose') {
      return userAnswer?.toString() === part.answer?.toString()
    }

    return isBlankCorrect(
      userAnswer,
      part.answer,
      part.acceptedAnswers,
      part.maxWords
    )
  }

  const getReadingNoteOptionText = (question, letter) => {
    if (!letter) return 'No answer'
    const index = letters.indexOf(letter)
    return question.options?.[index] || `Option ${letter}`
  }

  const isReadingHeadingUsed = (readingId, question, headingValue) => {
    if (!headingValue) return false

    return Object.values(readingAnswers[readingId]?.[question.id] || {}).some(
      selected => selected?.toString() === headingValue?.toString()
    )
  }

  const isReadingHeadingUsedByOtherParagraph = (
    readingId,
    question,
    currentParagraphLetter,
    headingValue
  ) => {
    if (!headingValue) return false

    return Object.entries(readingAnswers[readingId]?.[question.id] || {}).some(
      ([paragraphLetter, selected]) =>
        paragraphLetter !== currentParagraphLetter &&
        selected?.toString() === headingValue?.toString()
    )
  }

  const getReadingHeadingOptionLabel = (
    readingId,
    question,
    currentParagraphLetter,
    headingValue,
    heading
  ) => {
    const usedByOther = isReadingHeadingUsedByOtherParagraph(
      readingId,
      question,
      currentParagraphLetter,
      headingValue
    )

    return usedByOther
      ? `${headingValue}. ${heading} — Used`
      : `${headingValue}. ${heading}`
  }

  const isReadingNormalCorrect = (readingId, question) => {
    const value = readingAnswers[readingId]?.[question.id]

    if (question.type === 'mcq' && question.mode === 'multi') {
      return sortAnswers(value).join('|') === sortAnswers(question.answers || []).join('|')
    }

    if (question.type === 'fitb') {
      return isBlankCorrect(value, question.answer, question.acceptedAnswers, question.maxWords)
    }

    return normalizeReadingBlank(value) === normalizeReadingBlank(question.answer)
  }

  const isReadingShortAnswerCorrect = (readingId, question, item) => {
    const value = readingAnswers[readingId]?.[question.id]?.[item.id]

    // Missing or blank answers must never match a missing answer key.
    if (typeof value !== 'string' && typeof value !== 'number') return false
    if (!normalize(value)) return false

    return isBlankCorrect(
      value,
      item.answer,
      item.acceptedAnswers || '',
      getReadingShortAnswerWordLimit(question)
    )
  }

  const isReadingSentenceEndingCorrect = (readingId, question, item) => {
    const value = readingAnswers[readingId]?.[question.id]?.[item.id]

    return value?.toString() === item.answer?.toString()
  }

  const isReadingSummaryOptionCorrect = (readingId, question, item) => {
    const value = readingAnswers[readingId]?.[question.id]?.[item.id]

    return value?.toString() === item.answer?.toString()
  }

  const isReadingMatchingInformationCorrect = (readingId, question, item) => {
    const value = readingAnswers[readingId]?.[question.id]?.[item.id]

    return value?.toString() === item.answer?.toString()
  }

  const getReadingMultiAnswerScore = (readingId, question) =>
    scoreMultipleAnswers(readingAnswers[readingId]?.[question.id], question.answers)

  const getListeningMultiAnswerScore = question =>
    scoreMultipleAnswers(listeningAnswers[question.id], question.answers)

  const isListeningCompletionPartCorrect = (question, section, item) => {
    const key = listeningCompletionAnswerKey(question.id, section.id, item.id)
    const userAnswer = listeningAnswers[key]

    if (question.completionMode === 'choose') {
      return userAnswer?.toString().trim() === item.answer?.toString().trim()
    }

    return isIELTSListeningBlankCorrect(
      userAnswer,
      item.answer,
      item.acceptedAnswers,
      item.maxWords
    )
  }

  const getListeningCompletionOptionText = (question, letter) => {
    if (!letter) return 'No answer'
    const index = letters.indexOf(letter)
    return question.options?.[index] || `Option ${letter}`
  }

  const isListeningMatchingItemCorrect = (question, item) => {
    const key = matchingAnswerKey(question.id, item.id)
    const userAnswer = listeningAnswers[key]

    return Boolean(normalizeIELTSListeningAnswer(userAnswer)) &&
      normalizeIELTSListeningAnswer(userAnswer) === normalizeIELTSListeningAnswer(item.answer)
  }

  const getListeningMatchingOptionText = (question, letter) => {
    if (!letter) return 'No answer'
    const index = letters.indexOf(letter)
    return question.options?.[index] || `Option ${letter}`
  }

  const isListeningNormalCorrect = question => {
    const value = listeningAnswers[question.id]

    if (question.type === 'mcq' && question.mode === 'multi') {
      return sortAnswers(value).join('|') === sortAnswers(question.answers || []).join('|')
    }

    return Boolean(normalizeIELTSListeningAnswer(value)) &&
      normalizeIELTSListeningAnswer(value) === normalizeIELTSListeningAnswer(question.answer)
  }

  const scoreListening = () => {
    if (!listenings.length) {
      return { correct: 0, total: 0, band: 0 }
    }

    let correct = 0
    let total = 0

    listeningParts.forEach(part => {
      part.questions?.forEach(question => {
      if (question.type === 'table' || question.type === 'note') {
        question.rows?.forEach(row => {
          row.cells?.forEach((cell, cellIndex) => {
            if (cell.type === 'blank') {
              total++
              const userAnswer = listeningAnswers[tableAnswerKey(question.id, row.id, cellIndex)]

              if (
                isIELTSListeningBlankCorrect(
                  userAnswer,
                  cell.answer,
                  cell.acceptedAnswers,
                  cell.maxWords
                )
              ) {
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

            if (isListeningCompletionPartCorrect(question, section, item)) {
              correct++
            }
          })
        })

        return
      }

      if (question.type === 'map') {
        question.mapItems?.forEach(item => {
          total++
          const userAnswer = listeningAnswers[mapAnswerKey(question.id, item.id)]

          if (Boolean(normalizeIELTSListeningAnswer(userAnswer)) &&
      normalizeIELTSListeningAnswer(userAnswer) === normalizeIELTSListeningAnswer(item.answer)) {
            correct++
          }
        })

        return
      }

      if (question.type === 'matching') {
        question.matchingItems?.forEach(item => {
          total++

          if (isListeningMatchingItemCorrect(question, item)) {
            correct++
          }
        })

        return
      }

      if (question.type === 'mcq' && question.mode === 'multi') {
        const score = getListeningMultiAnswerScore(question)

        correct += score.correct
        total += score.total

        return
      }

      total++

      if (isListeningNormalCorrect(question)) {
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

  const scoreReading = reading => {
    if (!reading || !Array.isArray(reading.questions)) {
      return { correct: 0, total: 0, band: 0 }
    }

    let correct = 0
    let total = 0

    reading.questions.forEach(question => {
      if (question.type === 'shortAnswer') {
        getReadingShortAnswerItems(question).forEach(item => {
          total++

          if (isReadingShortAnswerCorrect(reading.id, question, item)) {
            correct++
          }
        })

        return
      }

      if (question.type === 'matching') {
        question.paragraphs?.forEach(paragraph => {
          total++
          const userAnswer = readingAnswers[reading.id]?.[question.id]?.[paragraph.letter]

          if (userAnswer?.toString() === paragraph.answer?.toString()) {
            correct++
          }
        })

        return
      }

      if (question.type === 'matchingInformation') {
        question.items?.forEach(item => {
          total++

          if (isReadingMatchingInformationCorrect(reading.id, question, item)) {
            correct++
          }
        })

        return
      }

      if (question.type === 'sentenceEndings') {
        question.items?.forEach(item => {
          total++

          if (isReadingSentenceEndingCorrect(reading.id, question, item)) {
            correct++
          }
        })

        return
      }

      if (question.type === 'summaryOptions') {
        question.items?.forEach(item => {
          total++

          if (isReadingSummaryOptionCorrect(reading.id, question, item)) {
            correct++
          }
        })

        return
      }

      if (question.type === 'noteCompletion') {
        question.paragraphs?.forEach(paragraph => {
          paragraph.parts?.forEach(part => {
            if (part.type !== 'blank') return

            total++

            if (isReadingNotePartCorrect(reading.id, question, paragraph, part)) {
              correct++
            }
          })
        })

        return
      }

      if (question.type === 'mcq' && question.mode === 'multi') {
        const score = getReadingMultiAnswerScore(reading.id, question)

        correct += score.correct
        total += score.total

        return
      }

      if (question.type === 'table' || question.type === 'summary' || question.type === 'note') {
        question.rows?.forEach(row => {
          row.cells?.forEach((cell, cellIndex) => {
            if (cell.type === 'blank') {
              total++
              const userAnswer =
                readingAnswers[reading.id]?.[tableAnswerKey(question.id, row.id, cellIndex)]

              if (
                isBlankCorrect(
                  userAnswer,
                  cell.answer,
                  cell.acceptedAnswers,
                  cell.maxWords
                )
              ) {
                correct++
              }
            }
          })
        })

        return
      }

      total++

      if (isReadingNormalCorrect(reading.id, question)) {
        correct++
      }
    })

    return {
      correct,
      total,
      band: getReadingBand(correct, total)
    }
  }

  const getMockResult = () => {
    const listeningResult = enabledSections.listening
      ? scoreListening()
      : {
          enabled: false,
          correct: 0,
          total: 0,
          band: null
        }

    const readingResults = enabledSections.reading
      ? readings.map(reading => ({
          readingId: reading.id,
          title: reading.title,
          ...scoreReading(reading)
        }))
      : []

    const totalReadingCorrect = readingResults.reduce(
      (sum, item) => sum + item.correct,
      0
    )

    const totalReadingQuestions = readingResults.reduce(
      (sum, item) => sum + item.total,
      0
    )

    const readingBand = enabledSections.reading
      ? getReadingBand(
          totalReadingCorrect,
          totalReadingQuestions
        )
      : null

    const availableBands = [
      enabledSections.listening ? listeningResult.band : null,
      enabledSections.reading ? readingBand : null
    ].filter(
      value =>
        value !== null &&
        value !== undefined &&
        value !== '' &&
        Number.isFinite(Number(value)) && Number(value) > 0
    )

    const overallEstimate = availableBands.length
      ? Math.round(
          (availableBands.reduce((sum, band) => sum + Number(band), 0) /
            availableBands.length) *
            2
        ) / 2
      : null

    return {
      enabledSections: { ...enabledSections },
      listening: {
        ...listeningResult,
        enabled: enabledSections.listening
      },
      reading: {
        enabled: enabledSections.reading,
        correct: totalReadingCorrect,
        total: totalReadingQuestions,
        band: readingBand,
        passages: readingResults
      },
      writing: {
        enabled: enabledSections.writing,
        status: enabledSections.writing
          ? 'pending_review'
          : 'not_included',
        writingMode,
        task1Enabled: hasWritingTask1,
        task2Enabled: hasWritingTask2,
        task1WordCount: hasWritingTask1
          ? countWords(writingAnswers.task1)
          : 0,
        task2WordCount: hasWritingTask2
          ? countWords(writingAnswers.task2)
          : 0
      },
      overallEstimate
    }
  }

  const handleStartAudio = () => {
    if (
      !audioRef.current ||
      listeningLocked ||
      audioLocked ||
      (audioStarted && !audioResumePending)
    ) {
      return
    }

    if (audioStreamFailedRef.current) {
      retryInterruptedAudio()
      return
    }
    // Metadata restoration must seek before any playback is permitted.
    if (pendingAudioRestoreRef.current) return
    audioRef.current.play().catch(() => {
      setAudioWarning(
        audioResumePending
          ? 'Your browser blocked automatic resume. Click Resume Audio again.'
          : 'Your browser blocked audio playback. Please click Start Audio again.'
      )
    })
  }

  const handleAudioPlay = () => {
    if (listeningLocked || audioLocked) {
      audioRef.current?.pause()
      return
    }

    if (pendingAudioRestoreRef.current) {
      audioRef.current?.pause()
      return
    }
    audioPlaybackStartedRef.current = true
    setAudioStarted(true)
    setAudioResumePending(false)
    setAudioWarning('')
  }

  const handleAudioPause = () => {
    if (!audioStarted || listeningLocked || audioLocked || audioStreamFailedRef.current ||
        audioSeekLockRef.current || pendingAudioRestoreRef.current) return

    setAudioWarning('Audio cannot be paused during the listening section.')

    setTimeout(() => {
      if (!audioRef.current || listeningLocked || audioLocked) return
      audioRef.current.play().catch(() => {})
    }, 100)
  }

  const handleAudioSeeking = () => {
    if (!audioRef.current || audioSeekLockRef.current) return

    const currentTime = audioRef.current.currentTime
    const allowedTime = audioLastTimeRef.current
    const difference = currentTime - allowedTime

    if (Math.abs(difference) <= 0.35) return

    audioSeekLockRef.current = true
    audioRef.current.currentTime = allowedTime

    setAudioWarning(
      difference > 0
        ? 'Fast-forwarding is disabled during the listening section.'
        : 'Rewinding is disabled during the listening section.'
    )

    window.setTimeout(() => {
      audioSeekLockRef.current = false
    }, 120)
  }

  const handleAudioTimeUpdate = () => {
    if (!audioRef.current || audioRef.current.seeking || audioSeekLockRef.current) {
      return
    }

    const currentTime = audioRef.current.currentTime

    if (currentTime >= audioLastTimeRef.current) {
      audioLastTimeRef.current = currentTime
      setAudioCurrentTime(currentTime)
    }
  }

  const handleAudioDurationChange = () => {
    const duration = Number(audioRef.current?.duration)
    if (Number.isFinite(duration) && duration > 0) setAudioDuration(duration)
  }

  const handleAudioLoadedMetadata = () => {
    if (!audioRef.current) return

    const duration = Number(audioRef.current.duration)
    const safeDuration = Number.isFinite(duration) ? duration : 0
    const pendingRestore = pendingAudioRestoreRef.current ||
      (audioPlaybackStartedRef.current && audioLastTimeRef.current > 0
        ? { time: audioLastTimeRef.current, shouldResume: !listeningLocked && !audioLocked }
        : null)

    setAudioDuration(safeDuration)

    if (pendingRestore) {
      const requestedTime = Math.max(0, Number(pendingRestore.time) || 0)
      const targetTime =
        safeDuration > 0
          ? Math.min(requestedTime, safeDuration)
          : requestedTime
      const reachedEnd =
        safeDuration > 0 && targetTime >= Math.max(safeDuration - 0.25, 0)
      const shouldResume = pendingRestore.shouldResume && !reachedEnd

      audioSeekLockRef.current = true
      audioLastTimeRef.current = targetTime
      try {
        audioRef.current.currentTime = targetTime
      } catch {
        // Keep the pending checkpoint if this browser is not seekable yet.
        audioSeekLockRef.current = false
        return
      }
      setAudioCurrentTime(targetTime)
      pendingAudioRestoreRef.current = null

      if (reachedEnd) {
        setAudioLocked(true)
        setAudioResumePending(false)
        setAudioStarted(true)
        setAudioWarning(
          'Listening audio finished. You cannot replay it.'
        )
      } else if (shouldResume && !listeningLocked && !audioLocked) {
        setAudioResumePending(true)

        window.setTimeout(() => {
          audioSeekLockRef.current = false

          if (!audioRef.current || listeningLocked || audioLocked) return

          audioRef.current.play().catch(() => {
            setAudioWarning(
              'Your browser blocked automatic resume. Click Resume Audio to continue from the saved position.'
            )
          })
        }, 120)

        return
      }

      window.setTimeout(() => {
        audioSeekLockRef.current = false
      }, 120)
      return
    }

    setAudioCurrentTime(audioRef.current.currentTime || 0)
  }

  const handleAudioError = () => {
    if (!activeListeningAudioSrc || !activeSection.key?.startsWith('listening-')) return
    audioStreamFailedRef.current = true
    checkpointInterruptedAudio()
    setAudioWarning('Audio connection was interrupted. Reconnect and retry from the saved position. The exam timer continues.')
  }

  const handleAudioEnded = () => {
    // A failed progressive stream can emit ended with only a partial buffer.
    if (audioStreamFailedRef.current || pendingAudioRestoreRef.current) return
    if (audioDuration > 0) {
      setAudioCurrentTime(audioDuration)
    }

    setAudioResumePending(false)
    setAudioLocked(true)
    setAudioWarning('Listening audio finished. You cannot replay it.')
  }

  const handleSubmitMock = useCallback(async ({ auto = false, confirmed = false } = {}) => {
    if (submittingRef.current || !draftRef.current?.canWrite()) return

    if (alreadySubmitted) {
      if (!auto) setProblem({ text: 'You already submitted this mock test. These are your saved answers.' })
      return
    }

    if (!user || !mock) return

    if (!auto && !confirmed) {
      const shortWritingChecks = [
        hasWritingTask1
          ? {
              label: 'Task 1',
              words: countWords(writingAnswers.task1),
              minimum: 21
            }
          : null,
        hasWritingTask2
          ? {
              label: 'Task 2',
              words: countWords(writingAnswers.task2),
              minimum: 21
            }
          : null
      ]
        .filter(Boolean)
        .filter(item => item.words < item.minimum)

      if (shortWritingChecks.length > 0) {
        const warningLines = shortWritingChecks
          .map(item => `${item.label}: ${item.words} words`)
          .join('\n')

        const continueAnyway = await ask(
          `These tasks are below the 21-word minimum for AI feedback.\n\n${warningLines}\n\nYou may still submit your exam for teacher review. Short tasks will not be sent for AI evaluation. Continue?`,
          'Continue', 'Go back'
        )

        if (!continueAnyway) return
      }

      const ok = await ask(
        `Submit this ${mockTypeLabel} attempt? After submission, another attempt requires your teacher to reopen it.`,
        'Yes, submit', 'Go back'
      )

      // Submit through the ref: clocks and saving went on during the question.
      if (ok) handleSubmitMockRef.current?.({ confirmed: true })
      return
    }

    submittingRef.current = true
    setProblem(null)
    setMockAiGateOutcome(null)
    setSubmitting(true)

    try {
      if (!attemptState?.open) {
        const existingSnap = await getStudentVisibleResultSnapshot('mock', mock.id)

        if (!existingSnap.empty) {
          const existingSubmission = {
            id: existingSnap.docs[0].id,
            ...existingSnap.docs[0].data()
          }
          const reviewResponse = await getCompletedMockReviewCall({
            mockTestId: mock.id
          })
          const reviewPayload = reviewResponse?.data || {}

          setAlreadySubmitted(true)
          setCompletedSubmission(existingSubmission)
          setFinalResult(reviewPayload.result || existingSubmission.result || null)
          setListeningAnswers(existingSubmission.listeningAnswers || {})
          setReadingAnswers(existingSubmission.readingAnswers || {})
          setWritingAnswers(
            existingSubmission.writingAnswers || {
              task1: '',
              task2: ''
            }
          )
          setListenings(
            Array.isArray(reviewPayload.reviewSources?.listenings)
              ? reviewPayload.reviewSources.listenings
              : []
          )
          setReadings(
            Array.isArray(reviewPayload.reviewSources?.readings)
              ? reviewPayload.reviewSources.readings
              : []
          )
          setWriting(reviewPayload.reviewSources?.writing || null)

          draftRef.current?.close(true)
          setSectionIndex(sections.length - 1)

          if (!auto) {
            setProblem({ text: 'You already submitted this mock test. These are your saved answers.' })
          }

          return
        }
      }

      const writer = draftRef.current
      await writer?.flush()
      if (!writer?.canWrite()) return
      const response = await submitMockSecureCall({
        draftRevision: writer.revision(),
        attemptGeneration,
        mockTestId: mock.id,
        speakingAttemptId: speakingAttempt?.id || null,
        listeningAnswers: listeningAnswers || {},
        readingAnswers: readingAnswers || {},
        writingAnswers: {
          task1: writingAnswers?.task1 || '',
          task2: writingAnswers?.task2 || ''
        },
        autoSubmitted: auto,
        sectionTimeLimits: {
          listening: getMockSectionMinutes(mock, 'listening'),
          reading: getMockSectionMinutes(mock, 'reading'),
          writing: getMockSectionMinutes(mock, 'writing')
        },
        timing: {
          listeningTimeLeft,
          readingTimeLeft,
          writingTimeLeft,
          listeningLocked,
          readingLocked,
          writingLocked
        }
      })

      const payload = response?.data || {}
      const result = payload.result || null

      if (!result) {
        throw new Error('Secure grading did not return a mock result.')
      }

      let submissionForReview = {
        mockTestId: mock.id,
        attemptNumber: Number(payload.attemptNumber) ||
          (attemptState?.open ? Number(attemptState.nextAttemptNumber) :
            Number(attemptState?.currentAttemptNumber)) || 1,
        listeningAnswers: listeningAnswers || {},
        readingAnswers: readingAnswers || {},
        writingAnswers: {
          task1: writingAnswers?.task1 || '',
          task2: writingAnswers?.task2 || ''
        },
        result,
        speakingAttemptId: speakingAttempt?.id || null
      }

      if (payload.alreadySubmitted) {
        const deterministicSnap = await getStudentVisibleResultDoc('mock', mock.id)

        if (deterministicSnap.exists()) {
          submissionForReview = {
            id: deterministicSnap.id,
            ...deterministicSnap.data()
          }
          setListeningAnswers(submissionForReview.listeningAnswers || {})
          setReadingAnswers(submissionForReview.readingAnswers || {})
          setWritingAnswers(
            submissionForReview.writingAnswers || {
              task1: '',
              task2: ''
            }
          )
        }
      }

      const reviewSources = payload.reviewSources || {}
      setListenings(
        Array.isArray(reviewSources.listenings)
          ? reviewSources.listenings
          : []
      )
      setReadings(
        Array.isArray(reviewSources.readings)
          ? reviewSources.readings
          : []
      )
      setWriting(reviewSources.writing || null)

      draftRef.current?.close(true)

      setCompletedSubmission(submissionForReview)
      setFinalResult(payload.alreadySubmitted && submissionForReview.result
        ? submissionForReview.result : result)
      setAttemptState(previous => ({
        ...(previous || {}),
        open: false,
        currentAttemptNumber:
          Number(payload.attemptNumber) ||
          Number(previous?.nextAttemptNumber) ||
          Number(previous?.currentAttemptNumber) ||
          1
      }))
      setAlreadySubmitted(true)
      setSectionIndex(sections.length - 1)
    } catch (error) {
      if (error?.details?.draftConflict) {
        setSaveStatus('conflict')
        draftRef.current?.close()
        return
      }
      console.error('Could not submit mock test.', error)

      // If another tab won a normal first-attempt race, recover the immutable
      // submission. During an open retake, keep the attempt open on errors.
      if (!attemptState?.open) try {
        const existingSnap = await getStudentVisibleResultDoc('mock', mock.id)
        if (existingSnap.exists()) {
          const existingSubmission = {
            id: existingSnap.id,
            ...existingSnap.data()
          }
          const reviewResponse = await getCompletedMockReviewCall({
            mockTestId: mock.id
          })
          const reviewPayload = reviewResponse?.data || {}

          setCompletedSubmission(existingSubmission)
          setFinalResult(reviewPayload.result || existingSubmission.result || null)
          setListeningAnswers(existingSubmission.listeningAnswers || {})
          setReadingAnswers(existingSubmission.readingAnswers || {})
          setWritingAnswers(
            existingSubmission.writingAnswers || { task1: '', task2: '' }
          )
          setListenings(
            Array.isArray(reviewPayload.reviewSources?.listenings)
              ? reviewPayload.reviewSources.listenings
              : []
          )
          setReadings(
            Array.isArray(reviewPayload.reviewSources?.readings)
              ? reviewPayload.reviewSources.readings
              : []
          )
          setWriting(reviewPayload.reviewSources?.writing || null)
          setAlreadySubmitted(true)
          setSectionIndex(sections.length - 1)
          draftRef.current?.close(true)
          if (!auto) setProblem({ text: 'You already submitted this mock test. These are your saved answers.' })
          return
        }
      } catch (lookupError) {
        console.warn('Could not verify an existing mock submission:', lookupError)
      }

      setProblem({ text: `Submission unconfirmed. Your answers are still on this page. ${/ /.test(error?.message) ? error.message : 'Check your connection and retry.'}`, retry: { auto, confirmed: true } })
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }, [
    alreadySubmitted,
    attemptGeneration,
    attemptState,
    user,
    mock,
    writingAnswers,
    storageKey,
    listeningAnswers,
    readingAnswers,
    readings,
    listenings,
    listeningParts,
    sections.length,
    listeningTimeLeft,
    readingTimeLeft,
    writingTimeLeft,
    listeningLocked,
    readingLocked,
    writingLocked,
    writingMode,
    hasWritingTask1,
    hasWritingTask2,
    enabledSections,
    mockTypeLabel,
    speakingAttempt,
    ask
  ])

  useEffect(() => {
    handleSubmitMockRef.current = handleSubmitMock
  }, [handleSubmitMock])

  useEffect(() => {
    if (loading || alreadySubmitted || finalResult) return
    if (!listeningStarted && !readingStarted && !writingStarted) return

    const allEnabledSectionsLocked =
      (!enabledSections.listening || listeningLocked) &&
      (!enabledSections.reading || readingLocked) &&
      (!enabledSections.writing || writingLocked)

    if (allEnabledSectionsLocked) {
      // Speaking locks the earlier skills on entry. This is not a timeout.
      // Even after its recordings are committed the learner must confirm the full exam.
      if (mock?.speakingConfig?.enabled) {
        if (speakingAttempt) return
        const index = sections.findIndex(s => s.key === 'speaking')
        if (index >= 0) { setSectionIndex(index); setMaxUnlockedSectionIndex(v => Math.max(v,index)) }
        return
      }
      handleSubmitMockRef.current?.({ auto: true })
    }
  }, [
    loading,
    alreadySubmitted,
    finalResult,
    listeningStarted,
    readingStarted,
    writingStarted,
    listeningLocked,
    readingLocked,
    writingLocked,
    enabledSections,
    speakingAttempt, mock?.speakingConfig?.enabled, sections
  ])

  const handleExitMock = async () => {
    if (alreadySubmitted || finalResult) {
      navigate('/student')
      return
    }

    const draft = draftRef.current
    if (!draft?.active()) { navigate('/student'); return }
    if (!(await ask('Exit this mock? The active timer will continue while you are away.', 'Exit', 'Stay'))) return
    setLeaving(true)
    const saved = await draft.flush()
    setLeaving(false)
    if (!draft.canWrite()) return
    if (!saved && !draft.local()) {
      setProblem({ text: 'Your answers could not be saved. Stay on this page and retry after reconnecting.' })
      return
    }
    navigate('/student')
  }

  const isSectionAccessible = index => {
    if (index > maxUnlockedSectionIndex || (index === 0 && sectionIndex > 0)) return false

    const targetSection = sections[index]
    const key = targetSection?.key

    if (!key) return false

    if (key === 'speaking' && speakingAttempt) return false
    if (activeSection.key === 'speaking' && !speakingAttempt && key !== 'speaking') return false
    if (key === 'prepare-reading' || key === 'prepare-writing') {
      return index === sectionIndex
    }

    if (key.startsWith('listening-') && listeningLocked) {
      return index === sectionIndex
    }

    if (key.startsWith('reading-') && readingLocked) {
      return index === sectionIndex
    }

    if ((key === 'writing-task1' || key === 'writing-task2') && writingLocked) {
      return index === sectionIndex
    }

    return true
  }

  const lockListeningSection = () => {
    setListeningLocked(true)
    setAudioLocked(true)
    setAudioResumePending(false)
    setAudioWarning('Listening section is locked. You cannot return to Listening after starting Reading.')

    if (audioRef.current) {
      audioRef.current.pause()
    }
  }

  const lockReadingSection = () => {
    setReadingLocked(true)
  }

  const goToSection = nextIndex => {
    const safeIndex = Math.max(0, Math.min(nextIndex, sections.length - 1))
    const targetSection = sections[safeIndex]

    if (targetSection?.key?.startsWith('listening-')) {
      pendingListeningAutoPlayRef.current = true
    }

    setSectionIndex(safeIndex)
    setMaxUnlockedSectionIndex(prev => Math.max(prev, safeIndex))
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // Every question here belongs to the open section. If its time runs out first,
  // the question closes as "no", so a late answer cannot skip a section.
  const nextSection = async () => {
    if (
      activeSection.key === 'prepare-reading' ||
      activeSection.key === 'prepare-writing'
    ) {
      const targetLabel =
        activeSection.key === 'prepare-reading'
          ? 'Reading'
          : 'Writing'
      const previousLabel =
        activeSection.transitionFrom === 'reading'
          ? 'Reading'
          : 'Listening'
      const confirmed = await ask(
        `Start ${targetLabel} now?

${previousLabel} will be permanently locked and you will not be able to return to it.`,
        `Start ${targetLabel}`, 'Go back'
      )

      if (!confirmed) return

      if (activeSection.transitionFrom === 'reading') {
        lockReadingSection()
      } else {
        lockListeningSection()
      }

      goToSection(sectionIndex + 1)
      return
    }

    const progress = getActiveSectionProgress()

    if (
      progress &&
      !progress.complete &&
      !(
        activeSection.key?.startsWith('listening-')
          ? listeningLocked
          : readingLocked
      )
    ) {
      const confirmed = await ask(
        `This section has ${Math.max(
          progress.total - progress.answered,
          0
        )} unanswered question(s). Continue anyway?`,
        'Continue', 'Go back'
      )

      if (!confirmed) return
    }

    const enteringSpeaking = sections[sectionIndex + 1]?.key === 'speaking'
    const destination = enteringSpeaking ? 'Continue to Speaking? Writing will be locked.' : 'Continue to Review?'
    if (activeSection.key === 'writing-task1') {
      const task1Words = countWords(writingAnswers.task1)

      if (task1Words < 150) {
        const confirmed = await ask(
          `Task 1 currently has ${task1Words} words. The recommended minimum is 150 words. ${
            hasWritingTask2
              ? 'Continue to Task 2?'
              : destination
          }`,
          'Continue', 'Go back'
        )

        if (!confirmed) return
      }
    }

    if (activeSection.key === 'writing-task2') {
      const task2Words = countWords(writingAnswers.task2)

      if (task2Words < 250) {
        const confirmed = await ask(
          `Task 2 currently has ${task2Words} words. The recommended minimum is 250 words. ${destination}`,
          'Continue', 'Go back'
        )

        if (!confirmed) return
      }
    }

    const confirmedShortWriting =
      (activeSection.key === 'writing-task1' && countWords(writingAnswers.task1) < 150) ||
      (activeSection.key === 'writing-task2' && countWords(writingAnswers.task2) < 250)
    if (enteringSpeaking && !confirmedShortWriting &&
      !(await ask('Continue to Speaking? Previous sections will be locked. You will review the mock before final submission.', 'Continue', 'Go back'))) return
    goToSection(sectionIndex + 1)
  }

  const previousIndex = previousSection(sectionIndex, isSectionAccessible)
  const prevSection = () => {
    if (previousIndex !== null) goToSection(previousIndex)
  }

  const handleSectionTabClick = index => {
    if (!isSectionAccessible(index)) return

    const targetSection = sections[index]

    if (targetSection?.key?.startsWith('listening-')) {
      pendingListeningAutoPlayRef.current = true
    }

    setSectionIndex(index)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const getActiveTimerInfo = () => {
    if (activeSection.key?.startsWith('listening-')) {
      return {
        label: 'Listening',
        time: listeningTimeLeft,
        locked: listeningLocked,
        started: listeningStarted
      }
    }

    if (activeSection.key?.startsWith('reading-')) {
      return {
        label: 'Reading',
        time: readingTimeLeft,
        locked: readingLocked,
        started: readingStarted
      }
    }

    if (activeSection.key === 'writing-task1' || activeSection.key === 'writing-task2') {
      return {
        label: 'Writing',
        time: writingTimeLeft,
        locked: writingLocked,
        started: writingStarted
      }
    }

    return null
  }

  const timerInfo = getActiveTimerInfo()

  const renderSectionTimerCard = () => {
    if (!timerInfo) return null

    return (
      <div
        className={`border rounded-2xl p-5 mb-6 ${
          timerInfo.locked
            ? 'bg-red-50 border-red-100'
            : timerInfo.time < 300
              ? 'bg-amber-50 border-amber-100'
              : 'bg-purple-50 border-purple-100'
        }`}
      >
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">
              Active Section Timer
            </p>

            <p
              className={`text-lg font-bold ${
                timerInfo.locked
                  ? 'text-red-600'
                  : timerInfo.time < 300
                    ? 'text-amber-600'
                    : 'text-purple-700'
              }`}
            >
              {timerInfo.label}
            </p>
          </div>

          <div
            className={`font-mono text-4xl font-bold ${
              timerInfo.locked
                ? 'text-red-600'
                : timerInfo.time < 300
                  ? 'text-amber-600'
                  : 'text-purple-700'
            }`}
          >
            {timerInfo.locked ? 'TIME UP' : formatTime(timerInfo.time)}
          </div>
        </div>

        <p className="text-xs text-gray-500 mt-3">
          When the timer reaches zero, this section is locked and answers are saved as they are.
        </p>
      </div>
    )
  }

  const renderListeningCompletion = (question, partId) => (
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

                  const key = listeningCompletionAnswerKey(
                    question.id,
                    section.id,
                    item.id
                  )

                  const questionNumber = getListeningCompletionQuestionNumber(
                    listeningParts,
                    partId,
                    question.id,
                    section.id,
                    item.id
                  )

                  if (question.completionMode === 'choose') {
                    return (
                      <span key={item.id} className="inline-flex items-center gap-2 mx-1">
                        <span className="text-xs font-semibold text-gray-400">
                          Q{questionNumber}
                        </span>

                        <select
                          value={listeningAnswers[key] || ''}
                          onChange={e =>
                            handleListeningCompletionAnswer(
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
                        value={listeningAnswers[key] || ''}
                        onChange={e =>
                          handleListeningCompletionAnswer(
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

  const renderListeningMatching = (question, partId) => {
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

        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_320px] gap-4 md:items-start">
          <div className="space-y-3">
            {(question.matchingItems || []).map(item => {
              const key = matchingAnswerKey(question.id, item.id)
              const questionNumber = getListeningMatchingQuestionNumber(
                listeningParts,
                partId,
                question.id,
                item.id
              )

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
                    value={listeningAnswers[key] || ''}
                    onChange={e => handleListeningMatchingAnswer(question.id, item.id, e.target.value)}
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
        </div>
      </div>
    )
  }

  const renderListening = part => (
    <div className="space-y-6">
      {renderSectionTimerCard()}

      {(() => {
        const progress = getListeningPartProgress(part)

        return (
          <div className="bg-white border border-purple-100 rounded-2xl p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-xs text-gray-400 uppercase tracking-wider">
                Listening progress
              </p>

              <p className="text-sm font-semibold text-gray-800 mt-1">
                {progress.answered} of {progress.total} answered
              </p>
            </div>

            <span className={`text-xs px-3 py-1.5 rounded-full ${
              progress.complete
                ? 'bg-green-50 text-green-600'
                : 'bg-amber-50 text-amber-600'
            }`}>
              {progress.complete
                ? 'Complete'
                : `${Math.max(progress.total - progress.answered, 0)} remaining`}
            </span>
          </div>
        )
      })()}

      {listeningLocked && (
        <div className="bg-red-50 border border-red-100 text-red-600 rounded-2xl p-4 text-sm font-medium">
          ⏰ Listening time is up. Your answers are saved. Move to the next section.
        </div>
      )}

      <div className="bg-white border border-gray-100 rounded-2xl p-6">
        <h2 className="text-xl font-bold text-gray-900 mb-1">
          {part?.listeningTitle || 'Listening'}
        </h2>

        <p className="text-sm font-semibold text-purple-600 mb-2">
          {part?.title || 'Listening Part'} {part?.instructions ? `· ${part.instructions}` : ''}
        </p>

        {part?.listeningInstructions && (
          <p className="text-sm text-gray-500 mb-4 whitespace-pre-wrap">
            {part.listeningInstructions}
          </p>
        )}

        {activePrivateListeningId && privateAudio.listeningId === activePrivateListeningId && privateAudio.error && (
          <div role="alert" className="text-sm text-red-600 mb-3">
            <p>{privateAudio.error}</p>
            <button type="button" onClick={retryInterruptedAudio}
              disabled={listeningLocked || audioLocked}
              className="mt-2 rounded-lg border border-red-200 px-3 py-2 disabled:opacity-50">
              Retry Audio
            </button>
          </div>
        )}
        {activePrivateListeningId && !activeListeningAudioSrc && !privateAudio.error && (
          <p className="text-sm text-gray-500 mb-3">Loading secure Listening audio...</p>
        )}
        {audioWarning && (
          <div className="bg-amber-50 border border-amber-100 text-amber-700 rounded-xl p-3 mb-4 text-xs font-medium">
            {audioWarning}
          </div>
        )}

        <div className="border border-purple-100 bg-purple-50/60 rounded-2xl p-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3">
            <div>
              <p className="text-sm font-semibold text-gray-800">
                Listening Audio
              </p>

              <p className="text-xs text-gray-500 mt-1">
                The recording plays once. Pausing, rewinding and fast-forwarding are disabled.
              </p>
            </div>

            <button
              type="button"
              onClick={handleStartAudio}
              disabled={
                (audioStarted && !audioResumePending) ||
                listeningLocked ||
                audioLocked ||
                !activeListeningAudioSrc
              }
              className="bg-purple-600 text-white rounded-xl px-5 py-2.5 text-sm font-semibold hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {audioLocked
                ? 'Audio Finished'
                : audioResumePending
                  ? 'Resume Audio'
                  : audioStarted
                    ? 'Audio Playing'
                    : 'Start Audio'}
            </button>
          </div>

          <div className="h-2 bg-white rounded-full overflow-hidden border border-purple-100">
            <div
              className="h-full bg-purple-600 transition-[width] duration-300"
              style={{
                width: `${
                  audioDuration > 0
                    ? Math.min(
                        100,
                        Math.max(0, (audioCurrentTime / audioDuration) * 100)
                      )
                    : 0
                }%`
              }}
            />
          </div>

          <div className="flex justify-between mt-2 text-xs font-mono text-purple-700">
            <span>{formatTime(Math.floor(audioCurrentTime || 0))}</span>
            <span>
              {audioDuration > 0
                ? formatTime(Math.floor(audioDuration))
                : '--:--'}
            </span>
          </div>
        </div>

        <audio
          ref={audioRef}
          preload="metadata"
          src={activeListeningAudioSrc || undefined}
          className="hidden"
          onLoadedMetadata={handleAudioLoadedMetadata}
          onCanPlay={() => {
            if (pendingAudioRestoreRef.current) handleAudioLoadedMetadata()
          }}
          onError={handleAudioError}
          onDurationChange={handleAudioDurationChange}
          onPlay={handleAudioPlay}
          onPause={handleAudioPause}
          onSeeking={handleAudioSeeking}
          onTimeUpdate={handleAudioTimeUpdate}
          onEnded={handleAudioEnded}
        />
      </div>

      <fieldset disabled={listeningLocked} className={listeningLocked ? 'opacity-60' : ''}>
        {(part?.questions || []).map((question, index) => (
          <div
            key={question.id}
            className="bg-white border border-gray-100 rounded-2xl p-6 mb-6"
          >
            <p className="text-xs text-purple-600 font-semibold mb-2">
              Listening {getListeningQuestionRangeLabel(listeningParts, part?.id, index)}
            </p>

            {question.type === 'mcq' && (
              <div>
                <p className="text-sm text-gray-800 mb-3">
                  {question.question}
                </p>

                {question.mode === 'multi' && (
                  <p className="text-xs text-amber-600 bg-amber-50 rounded-xl p-3 mb-3">
                    Choose TWO answers.
                  </p>
                )}

                <div className="flex flex-col gap-2">
                  {question.options?.map((option, optionIndex) => {
                    const letter = letters[optionIndex]
                    const selectedMulti = Array.isArray(listeningAnswers[question.id])
                      ? listeningAnswers[question.id]
                      : []

                    const selected =
                      question.mode === 'multi'
                        ? selectedMulti.includes(letter)
                        : listeningAnswers[question.id] === letter

                    return (
                      <button
                        key={optionIndex}
                        type="button"
                        onClick={() =>
                          question.mode === 'multi'
                            ? handleListeningMultiAnswer(question, letter)
                            : handleListeningAnswer(question.id, letter)
                        }
                        className={`text-left px-4 py-3 rounded-xl text-sm border ${
                          selected
                            ? 'bg-purple-600 text-white border-purple-600'
                            : 'border-gray-200 text-gray-700'
                        }`}
                      >
                        <span className="font-semibold mr-2">{letter}.</span>
                        {option}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {question.type === 'tfng' && (
              <div>
                <p className="text-sm text-gray-800 mb-3">
                  {question.question}
                </p>

                <div className="flex gap-2">
                  {['True', 'False', 'Not Given'].map(option => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => handleListeningAnswer(question.id, option)}
                      className={`flex-1 py-2 rounded-xl text-xs font-medium border ${
                        listeningAnswers[question.id] === option
                          ? 'bg-purple-600 text-white border-purple-600'
                          : 'border-gray-200 text-gray-500'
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
                  value={listeningAnswers[question.id] || ''}
                  onChange={e => handleListeningAnswer(question.id, e.target.value)}
                  placeholder="Type your answer..."
                  {...typedAnswerProps}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm exam-answer outline-none focus:border-purple-400"
                />
              </div>
            )}

            {question.type === 'listeningCompletion' &&
              renderListeningCompletion(question, part?.id)}

            {(question.type === 'table' || question.type === 'note') && (
              <div>
                <p className="text-sm text-gray-700 mb-4">
                  {question.instruction}
                </p>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm border border-gray-100 rounded-xl overflow-hidden">
                    <thead>
                      <tr className="bg-gray-100">
                        {question.columns?.map((column, columnIndex) => (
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
                      {question.rows?.map(row => (
                        <tr key={row.id}>
                          {row.cells?.map((cell, cellIndex) => {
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

                            const key = tableAnswerKey(question.id, row.id, cellIndex)

                            return (
                              <td
                                key={cellIndex}
                                className="p-3 bg-gray-50 border border-white align-top"
                              >
                                {(cell.beforeText || cell.afterText) ? (
                                  <div className="text-sm text-gray-700 leading-8">
                                    <span className="inline-block bg-purple-50 border border-purple-100 text-purple-600 font-semibold rounded-md px-2 py-0.5 mr-1">
                                      Q{getListeningBlankQuestionNumber(listeningParts, part?.id, question.id, row.id, cellIndex)}
                                    </span>

                                    {cell.beforeText && (
                                      <span className="whitespace-pre-wrap">
                                        {cell.beforeText}{' '}
                                      </span>
                                    )}

                                    <input
                                      value={listeningAnswers[key] || ''}
                                      onChange={e =>
                                        handleListeningTableAnswer(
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
                                      Q{getListeningBlankQuestionNumber(listeningParts, part?.id, question.id, row.id, cellIndex)}
                                    </span>

                                    <input
                                      value={listeningAnswers[key] || ''}
                                    onChange={e =>
                                      handleListeningTableAnswer(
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

            {question.type === 'matching' &&
              renderListeningMatching(question, part?.id)}

            {question.type === 'map' && (
              <div>
                <p className="text-sm text-gray-700 mb-4">
                  {question.instruction}
                </p>

                <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.1fr)_minmax(320px,0.9fr)] gap-5 lg:items-start">
                  <div className="space-y-4 lg:sticky lg:top-[210px]">
                    {question.mapImageStoragePath && privateMapErrors[`${part.id}::${question.id}`] && (
                      <p role="alert" className="text-sm text-red-600">Secure map could not be loaded.</p>
                    )}
                    {question.mapImageStoragePath && !privateMapUrls[`${part.id}::${question.id}`] &&
                      !privateMapErrors[`${part.id}::${question.id}`] && (
                        <p className="text-sm text-gray-500">Loading secure map...</p>
                      )}
                    {(question.mapImageStoragePath
                      ? privateMapUrls[`${part.id}::${question.id}`]
                      : question.mapImage) && (
                      <div className="bg-white border border-gray-100 rounded-2xl p-4">
                        <img
                          src={question.mapImageStoragePath ? privateMapUrls[`${part.id}::${question.id}`] : question.mapImage}
                          alt="Map"
                          className="w-full max-h-[520px] object-contain rounded-xl bg-gray-50"
                        />
                      </div>
                    )}

                    <div className="bg-gray-50 border border-gray-100 rounded-2xl p-4">
                      <p className="text-xs font-semibold text-gray-400 mb-3">
                        Map letters
                      </p>

                      <div className="grid grid-cols-2 gap-2">
                        {question.mapLocations?.map(location => (
                          <p key={location.id} className="text-xs text-gray-600">
                            <span className="font-bold">{location.label}</span>{' '}
                            {location.text}
                          </p>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="bg-white border border-gray-100 rounded-2xl p-4">
                    <p className="text-xs font-semibold text-purple-600 uppercase tracking-wider mb-3">
                      Questions
                    </p>

                    <div className="flex flex-col gap-3">
                      {question.mapItems?.map(item => (
                        <div
                          key={item.id}
                          className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_140px] gap-3 items-center bg-gray-50 border border-gray-100 rounded-xl p-4"
                        >
                          <p className="text-sm text-gray-800">
                            <span className="font-bold text-purple-600 mr-2">
                              Q{getListeningMapQuestionNumber(listeningParts, part?.id, question.id, item.id)}
                            </span>
                            {item.prompt}
                          </p>

                          <select
                            value={listeningAnswers[mapAnswerKey(question.id, item.id)] || ''}
                            onChange={e =>
                              handleListeningMapAnswer(
                                question.id,
                                item.id,
                                e.target.value
                              )
                            }
                            className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-purple-400 bg-white"
                          >
                            <option value="">Choose</option>

                            {question.mapLocations?.map(location => (
                              <option key={location.id} value={location.label}>
                                {location.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        ))}
      </fieldset>
    </div>
  )

  const renderReadingNoteCompletion = (reading, question) => (
    <div>
      {question.instruction && (
        <p className="text-sm text-gray-700 mb-4">
          {question.instruction}
        </p>
      )}

      <div className="bg-white border border-gray-100 rounded-xl p-5">
        {question.title && (
          <p className="font-semibold text-gray-900 text-center mb-5">
            {question.title}
          </p>
        )}

        <div className="space-y-4">
          {question.paragraphs?.map(paragraph => (
            <div key={paragraph.id}>
              {paragraph.heading && (
                <p className="text-sm font-bold text-gray-900 mb-1">
                  {paragraph.heading}
                </p>
              )}

              <div className="text-sm md:text-[15px] text-gray-800 leading-8">
                {paragraph.parts?.map((part, partIndex) => {
                  if (part.type === 'text') {
                    return (
                      <span key={partIndex} className="whitespace-pre-wrap">
                        {part.content}
                      </span>
                    )
                  }

                  const key = noteAnswerKey(question.id, paragraph.id, part.id)
                  const questionNumber = getReadingNoteBlankQuestionNumber(
                    reading,
                    question.id,
                    paragraph.id,
                    part.id
                  )

                  if (question.mode === 'choose') {
                    return (
                      <span key={part.id} className="inline-flex items-center gap-2 mx-1">
                        <span className="text-xs font-semibold text-gray-400">
                          ({questionNumber})
                        </span>

                        <select
                          value={readingAnswers[reading.id]?.[key] || ''}
                          onChange={e =>
                            handleReadingNoteCompletion(
                              reading.id,
                              question.id,
                              paragraph.id,
                              part.id,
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
                    <span key={part.id} className="inline-flex items-center gap-2 mx-1">
                      <span className="text-xs font-semibold text-gray-400">
                        ({questionNumber})
                      </span>

                      <input
                        value={readingAnswers[reading.id]?.[key] || ''}
                        onChange={e =>
                          handleReadingNoteCompletion(
                            reading.id,
                            question.id,
                            paragraph.id,
                            part.id,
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

      {question.mode === 'choose' && (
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

  const renderReadingShortAnswers = (reading, question, questionIndex) => {
    const items = getReadingShortAnswerItems(question)
    const maxWords = getReadingShortAnswerWordLimit(question)
    const startNumber = (reading.questions || [])
      .slice(0, questionIndex)
      .reduce((sum, item) => sum + getReadingQuestionCount(item), 0) + 1

    return (
      <div>
        <h3 className="text-base font-bold text-gray-900 mb-2">
          {question.title || 'Short-answer Questions'}
        </h3>

        {question.instruction && (
          <p className="text-sm font-semibold text-gray-700 whitespace-pre-wrap mb-5">
            {question.instruction}
          </p>
        )}

        {items.length === 0 && (
          <p className="text-sm text-amber-700 bg-amber-50 rounded-xl p-4">
            No short-answer questions are available in this section.
          </p>
        )}

        <div className="space-y-4">
          {items.map((item, itemIndex) => {
            const inputId = `mock-short-answer-${reading.id}-${question.id}-${item.id}`
            const currentAnswer = readingAnswers[reading.id]?.[question.id]?.[item.id] ?? ''
            const wordCount = countWords(currentAnswer)
            const overLimit = wordCount > maxWords

            return (
              <div key={item.id} className="bg-white border border-gray-100 rounded-xl p-4">
                <label htmlFor={inputId} className="block text-sm text-gray-800 leading-7 whitespace-pre-wrap mb-3">
                  <span className="font-semibold mr-2">
                    {startNumber + itemIndex}.
                  </span>
                  {item.question}
                </label>

                <input
                  id={inputId}
                  value={currentAnswer}
                  disabled={readingLocked}
                  onChange={event =>
                    handleReadingShortAnswer(
                      reading.id,
                      question.id,
                      item.id,
                      event.target.value
                    )
                  }
                  placeholder="Type your answer..."
                  {...typedAnswerProps}
                  aria-invalid={overLimit}
                  aria-describedby={`${inputId}-help`}
                  className={`w-full min-w-0 border rounded-xl px-3 py-2.5 text-sm exam-answer outline-none ${
                    overLimit
                      ? 'border-red-300 focus:border-red-400 bg-red-50'
                      : 'border-gray-200 focus:border-purple-400 bg-white'
                  }`}
                />

                <div id={`${inputId}-help`} className="flex flex-wrap items-center justify-between gap-2 mt-2">
                  <span className={`text-xs ${overLimit ? 'text-red-600 font-semibold' : 'text-gray-400'}`}>
                    {overLimit
                      ? `Too many words - maximum ${maxWords}`
                      : `Maximum ${maxWords} word${maxWords === 1 ? '' : 's'}`}
                  </span>
                  <span className="text-xs text-gray-400">
                    {wordCount} word{wordCount === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  const renderReading = reading => (
    <div className="space-y-6">
      {renderSectionTimerCard()}

      {(() => {
        const progress = getReadingProgress(reading)

        return (
          <div className="bg-white border border-blue-100 rounded-2xl p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-xs text-gray-400 uppercase tracking-wider">
                Reading passage progress
              </p>

              <p className="text-sm font-semibold text-gray-800 mt-1">
                {progress.answered} of {progress.total} answered
              </p>
            </div>

            <span className={`text-xs px-3 py-1.5 rounded-full ${
              progress.complete
                ? 'bg-green-50 text-green-600'
                : 'bg-amber-50 text-amber-600'
            }`}>
              {progress.complete
                ? 'Complete'
                : `${Math.max(progress.total - progress.answered, 0)} remaining`}
            </span>
          </div>
        )
      })()}

      {readingLocked && (
        <div className="bg-red-50 border border-red-100 text-red-600 rounded-2xl p-4 text-sm font-medium">
          ⏰ Reading time is up. Your answers are saved. Move to the next section.
        </div>
      )}

      <fieldset disabled={readingLocked} className={readingLocked ? 'opacity-60' : ''}>
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] gap-6 min-w-0">
          <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden flex flex-col min-h-0 h-[72vh] lg:sticky lg:top-[150px] lg:h-[calc(100vh-11rem)]">
            <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-gray-100 bg-white shrink-0 z-10">
              <div className="min-w-0">
                <h2 className="font-semibold text-gray-900 truncate">
                  {reading.title}
                </h2>

                <p className="text-xs text-gray-400 mt-1">
                  Reading Passage
                </p>
              </div>

              <span className="text-xs bg-gray-100 text-gray-500 px-3 py-1 rounded-full flex-shrink-0">
                Scroll passage
              </span>
            </div>

            <div
              ref={readingPassageScrollRef}
              className="p-5 md:p-7 pb-24 md:pb-28 flex-1 min-h-0 overflow-y-auto overscroll-contain scroll-pb-24"
            >
              {reading.passageMode === 'sections' ? (
                <div className="space-y-8">
                  {reading.paragraphs?.map(paragraph => (
                    <div key={paragraph.id}>
                      <h3 className="font-semibold text-gray-900 mb-2">
                        Paragraph {paragraph.letter}
                      </h3>

                      <p className="text-sm md:text-[15px] text-gray-700 leading-8 whitespace-pre-wrap">
                        {paragraph.text}
                      </p>
                    </div>
                  ))}

                  <div className="pt-5 border-t border-gray-100 text-center text-xs font-medium text-gray-400">
                    End of passage
                  </div>
                </div>
              ) : (
                <div>
                  <div className="text-sm md:text-[15px] text-gray-700 leading-8 whitespace-pre-wrap">
                    {reading.passage}
                  </div>

                  <div className="mt-8 pt-5 border-t border-gray-100 text-center text-xs font-medium text-gray-400">
                    End of passage
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="bg-white border border-gray-100 rounded-2xl shadow-sm overflow-hidden flex flex-col min-h-0 h-[72vh] lg:h-[calc(100vh-11rem)]">
            <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-gray-100 bg-white shrink-0 z-10">
              <h2 className="font-semibold text-gray-800">
                Questions ({getTotalReadingQuestionCount(reading)})
              </h2>

              <span className="text-xs bg-blue-50 text-blue-600 px-3 py-1 rounded-full">
                Answer panel
              </span>
            </div>

            <div
              ref={readingQuestionsScrollRef}
              className="p-5 md:p-7 pb-24 md:pb-28 flex-1 min-h-0 overflow-y-auto overscroll-contain scroll-pb-24"
            >
              <div className="space-y-5">
                {reading.questions?.map((question, index) => (
                  <div
                    key={question.id}
                    className="bg-gray-50 border border-gray-100 rounded-2xl p-6"
                  >
                    <p className="text-xs text-blue-600 font-semibold mb-2">
                      {getQuestionRangeLabel(reading.questions, question, index)}
                    </p>

                    {question.type === 'matching' && (
                      <div>
                        <p className="font-medium text-sm text-gray-800 mb-4">
                          Choose the correct heading for each paragraph.
                        </p>

                        <div className="bg-white border border-gray-100 rounded-xl p-4 mb-5">
                          {reading.headings?.filter(Boolean).map((heading, headingIndex) => (
                            <div
                              key={headingIndex}
                              className={`flex gap-2 text-sm leading-5 rounded-lg px-2 py-1 mb-1 ${
                                isReadingHeadingUsed(reading.id, question, String(headingIndex + 1))
                                  ? 'bg-green-50 text-gray-400'
                                  : 'text-gray-700'
                              }`}
                            >
                              <span
                                className={`font-semibold min-w-6 ${
                                  isReadingHeadingUsed(reading.id, question, String(headingIndex + 1))
                                    ? 'text-green-600'
                                    : 'text-gray-500'
                                }`}
                              >
                                {headingIndex + 1}.
                              </span>

                              <span
                                className={
                                  isReadingHeadingUsed(reading.id, question, String(headingIndex + 1))
                                    ? 'line-through'
                                    : ''
                                }
                              >
                                {heading}
                              </span>

                              {isReadingHeadingUsed(reading.id, question, String(headingIndex + 1)) && (
                                <span className="ml-auto text-[10px] font-semibold text-green-600 uppercase tracking-wider">
                                  Used
                                </span>
                              )}
                            </div>
                          ))}
                        </div>

                        <div className="flex flex-col gap-3">
                          {question.paragraphs?.map(paragraph => (
                            <div
                              key={paragraph.letter}
                              className="grid grid-cols-[110px_1fr] gap-3 items-center"
                            >
                              <label className="text-sm font-medium text-gray-700">
                                Paragraph {paragraph.letter}
                              </label>

                              <select
                                value={
                                  readingAnswers[reading.id]?.[question.id]?.[
                                    paragraph.letter
                                  ] || ''
                                }
                                onChange={e =>
                                  handleReadingMatching(
                                    reading.id,
                                    question.id,
                                    paragraph.letter,
                                    e.target.value
                                  )
                                }
                                className="w-full min-w-0 border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-purple-400 bg-white"
                              >
                                <option value="">Select heading</option>

                                {reading.headings?.filter(Boolean).map((heading, headingIndex) => {
                                  const headingValue = String(headingIndex + 1)
                                  const usedByOther = isReadingHeadingUsedByOtherParagraph(
                                    reading.id,
                                    question,
                                    paragraph.letter,
                                    headingValue
                                  )

                                  return (
                                    <option
                                      key={headingIndex}
                                      value={headingValue}
                                      disabled={usedByOther}
                                    >
                                      {getReadingHeadingOptionLabel(
                                        reading.id,
                                        question,
                                        paragraph.letter,
                                        headingValue,
                                        heading
                                      )}
                                    </option>
                                  )
                                })}
                              </select>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {question.type === 'matchingInformation' && (
                      <div>
                        {question.instruction && (
                          <p className="text-sm text-gray-700 mb-4">
                            {question.instruction}
                          </p>
                        )}

                        <div className="bg-white border border-violet-100 rounded-xl p-4 mb-5">
                          <p className="text-xs font-semibold text-violet-600 uppercase tracking-wider mb-2">
                            Sections
                          </p>

                          <p className="text-xs text-gray-500">
                            Choose the section letter for each statement. Letters may be used more than once.
                          </p>
                        </div>

                        <div className="flex flex-col gap-3">
                          {(question.items || []).map(item => (
                            <div
                              key={item.id}
                              className="grid grid-cols-1 md:grid-cols-[1fr_150px] gap-3 items-center bg-white border border-gray-100 rounded-xl p-3"
                            >
                              <p className="text-sm text-gray-800">
                                {item.statement || item.question}
                              </p>

                              <select
                                value={
                                  readingAnswers[reading.id]?.[question.id]?.[
                                    item.id
                                  ] || ''
                                }
                                onChange={e =>
                                  handleReadingMatchingInformation(
                                    reading.id,
                                    question.id,
                                    item.id,
                                    e.target.value
                                  )
                                }
                                className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-purple-400 bg-white"
                              >
                                <option value="">Choose section</option>

                                {(question.sectionLetters?.length
                                  ? question.sectionLetters
                                  : reading.paragraphs?.map(paragraph => paragraph.letter) || []
                                ).map(letter => (
                                  <option key={letter} value={letter}>
                                    Section {letter}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {question.type === 'sentenceEndings' && (
                      <div>
                        {question.instruction && (
                          <p className="text-sm text-gray-700 mb-4">
                            {question.instruction}
                          </p>
                        )}

                        <div className="bg-white border border-gray-100 rounded-xl p-4 mb-5">
                          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                            Endings
                          </p>

                          <div className="space-y-2">
                            {question.endings?.filter(Boolean).map((ending, endingIndex) => (
                              <div
                                key={endingIndex}
                                className="flex gap-2 text-sm text-gray-700 leading-5"
                              >
                                <span className="font-semibold text-gray-500 min-w-6">
                                  {letters[endingIndex]}.
                                </span>

                                <span>{ending}</span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="flex flex-col gap-3">
                          {question.items?.map(item => (
                            <div
                              key={item.id}
                              className="grid grid-cols-1 md:grid-cols-[1fr_160px] gap-3 items-center bg-white border border-gray-100 rounded-xl p-3"
                            >
                              <p className="text-sm text-gray-800">
                                {item.sentence}
                              </p>

                              <select
                                value={
                                  readingAnswers[reading.id]?.[question.id]?.[
                                    item.id
                                  ] || ''
                                }
                                onChange={e =>
                                  handleReadingSentenceEnding(
                                    reading.id,
                                    question.id,
                                    item.id,
                                    e.target.value
                                  )
                                }
                                className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-purple-400 bg-white"
                              >
                                <option value="">Choose</option>

                                {question.endings?.map((ending, endingIndex) => {
                                  if (!ending?.trim()) return null

                                  const letter = letters[endingIndex]

                                  return (
                                    <option key={letter} value={letter}>
                                      {letter}. {ending}
                                    </option>
                                  )
                                })}
                              </select>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {question.type === 'summaryOptions' && (
                      <div>
                        {question.instruction && (
                          <p className="text-sm text-gray-700 mb-4">
                            {question.instruction}
                          </p>
                        )}

                        <div className="bg-white border border-gray-100 rounded-xl p-5 mb-5">
                          <p className="font-semibold text-gray-900 text-center mb-4">
                            {question.title}
                          </p>

                          <div className="text-sm text-gray-700 leading-8">
                            {question.items?.map(item => (
                              <span key={item.id}>
                                {item.beforeText && (
                                  <span className="whitespace-pre-wrap">
                                    {item.beforeText}{' '}
                                  </span>
                                )}

                                <span className="inline-flex items-center gap-2 mx-1">
                                  <span className="text-xs font-semibold text-gray-400">
                                    ({item.number})
                                  </span>

                                  <select
                                    value={
                                      readingAnswers[reading.id]?.[question.id]?.[
                                        item.id
                                      ] || ''
                                    }
                                    onChange={e =>
                                      handleReadingSummaryOption(
                                        reading.id,
                                        question.id,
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

                                {item.afterText && (
                                  <span className="whitespace-pre-wrap">
                                    {' '}{item.afterText}
                                  </span>
                                )}

                                {' '}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="bg-white border border-gray-100 rounded-xl p-4">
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
                      </div>
                    )}

                    {question.type === 'shortAnswer' &&
                      renderReadingShortAnswers(reading, question, index)}

                    {question.type === 'noteCompletion' &&
                      renderReadingNoteCompletion(reading, question)}

                    {(question.type === 'table' ||
                      question.type === 'summary' ||
                      question.type === 'note') && (
                      <div>
                        <p className="text-sm text-gray-700 mb-4">
                          {question.instruction}
                        </p>

                        <div className="overflow-x-auto">
                          <table className="w-full text-sm border border-gray-100 rounded-xl overflow-hidden">
                            <thead>
                              <tr className="bg-gray-100">
                                {question.columns?.map((column, columnIndex) => (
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
                              {question.rows?.map(row => (
                                <tr key={row.id}>
                                  {row.cells?.map((cell, cellIndex) => {
                                    if (cell.type !== 'blank') {
                                      return (
                                        <td
                                          key={cellIndex}
                                          className="p-3 bg-white border border-gray-100 text-gray-700 whitespace-pre-wrap align-top"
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
                                        className="p-3 bg-white border border-gray-100 align-top"
                                      >
                                        <input
                                          value={readingAnswers[reading.id]?.[key] || ''}
                                          onChange={e =>
                                            handleReadingTableAnswer(
                                              reading.id,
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

                    {question.type === 'tfng' && (
                      <div>
                        <p className="text-sm text-gray-800 mb-3">
                          {question.question}
                        </p>

                        <div className="flex gap-2">
                          {['True', 'False', 'Not Given'].map(option => (
                            <button
                              key={option}
                              type="button"
                              onClick={() =>
                                handleReadingAnswer(reading.id, question.id, option)
                              }
                              className={`flex-1 py-2 rounded-xl text-xs font-medium border ${
                                readingAnswers[reading.id]?.[question.id] === option
                                  ? 'bg-purple-600 text-white border-purple-600'
                                  : 'border-gray-200 text-gray-500'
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
                          value={readingAnswers[reading.id]?.[question.id] || ''}
                          onChange={e =>
                            handleReadingAnswer(reading.id, question.id, e.target.value)
                          }
                          placeholder="Type your answer..."
                          {...typedAnswerProps}
                          className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm exam-answer outline-none focus:border-purple-400 bg-white"
                        />
                      </div>
                    )}

                    {question.type === 'mcq' && (
                      <div>
                        <p className="text-sm text-gray-800 mb-3">
                          {question.question}
                        </p>

                        {question.mode === 'multi' && (
                          <p className="text-xs text-amber-600 bg-amber-50 rounded-xl p-3 mb-3">
                            Choose TWO answers.
                          </p>
                        )}

                        <div className="flex flex-col gap-2">
                          {question.options?.map((option, optionIndex) => {
                            const letter = letters[optionIndex]
                            const selectedMulti = Array.isArray(
                              readingAnswers[reading.id]?.[question.id]
                            )
                              ? readingAnswers[reading.id][question.id]
                              : []

                            const selected =
                              question.mode === 'multi'
                                ? selectedMulti.includes(letter)
                                : readingAnswers[reading.id]?.[question.id] === letter

                            return (
                              <button
                                key={optionIndex}
                                type="button"
                                onClick={() =>
                                  question.mode === 'multi'
                                    ? handleReadingMultiAnswer(
                                        reading.id,
                                        question,
                                        letter
                                      )
                                    : handleReadingAnswer(
                                        reading.id,
                                        question.id,
                                        letter
                                      )
                                }
                                className={`text-left px-4 py-3 rounded-xl text-sm border ${
                                  selected
                                    ? 'bg-purple-600 text-white border-purple-600'
                                    : 'border-gray-200 text-gray-700 bg-white'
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
            </div>
          </div>
        </div>
      </fieldset>
    </div>
  )

  const renderWritingTask1 = () => {
    if (!writing) {
      return (
        <div className="bg-white border border-gray-100 rounded-2xl p-10 text-center">
          <p className="text-gray-400">Writing section is loading...</p>
        </div>
      )
    }

    const task1Image = getWritingTask1Image(writing)
    const wordCount = countWords(writingAnswers.task1)

    return (
      <div className="space-y-6">
        {renderSectionTimerCard()}

        {writingLocked && (
          <div className="bg-red-50 border border-red-100 text-red-600 rounded-2xl p-4 text-sm font-medium">
            ⏰ Writing time is up. Your answers are saved. Move to the next section.
          </div>
        )}

        <div className="bg-white border border-gray-100 rounded-2xl p-6">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-xl font-bold text-gray-900">
              Writing Task 1
            </h2>

            <span className="text-xs bg-purple-50 text-purple-600 px-3 py-1 rounded-full">
              ~20 min · Min 150 words
            </span>
          </div>

          <p className="text-sm text-gray-500">
            {hasWritingTask2
              ? `Task 1 and Task 2 share a ${getMockSectionMinutes(mock, 'writing')}-minute timer.`
              : `This Task 1 section has a ${getMockSectionMinutes(mock, 'writing')}-minute timer.`}
          </p>
        </div>

        <fieldset disabled={writingLocked} className={writingLocked ? 'opacity-60' : ''}>
          <div className="bg-white border border-gray-100 rounded-2xl p-6">
            <h3 className="font-semibold text-gray-800 mb-3">
              Task 1 Prompt
            </h3>

            <p className="text-sm text-gray-600 whitespace-pre-wrap bg-gray-50 rounded-xl p-4 mb-4">
              {getWritingTask1Prompt(writing)}
            </p>

            {task1Image && (
              <img
                src={task1Image}
                alt="Task 1"
                className="w-full max-h-[420px] object-contain bg-gray-50 rounded-xl border border-gray-100 mb-4"
              />
            )}

            <textarea
              rows={14}
              value={writingAnswers.task1}
              onChange={e =>
                setWritingAnswers(prev => ({
                  ...prev,
                  task1: e.target.value
                }))
              }
              placeholder="Write your Task 1 answer here..."
              className="exam-answer w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:border-purple-400 resize-none"
            />

            <div className="flex justify-between mt-2">
              <p className="text-xs text-gray-400">{wordCount} words</p>

              <p
                className={`text-xs font-medium ${
                  wordCount >= 150 ? 'text-green-600' : 'text-amber-600'
                }`}
              >
                Minimum 150 words
              </p>
            </div>
          </div>
        </fieldset>
      </div>
    )
  }

  const renderWritingTask2 = () => {
    if (!writing) {
      return (
        <div className="bg-white border border-gray-100 rounded-2xl p-10 text-center">
          <p className="text-gray-400">Writing section is loading...</p>
        </div>
      )
    }

    const wordCount = countWords(writingAnswers.task2)

    return (
      <div className="space-y-6">
        {renderSectionTimerCard()}

        {writingLocked && (
          <div className="bg-red-50 border border-red-100 text-red-600 rounded-2xl p-4 text-sm font-medium">
            ⏰ Writing time is up. Your answers are saved. Move to the next section.
          </div>
        )}

        <div className="bg-white border border-gray-100 rounded-2xl p-6">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-xl font-bold text-gray-900">
              Writing Task 2
            </h2>

            <span className="text-xs bg-indigo-50 text-indigo-600 px-3 py-1 rounded-full">
              ~40 min · Min 250 words
            </span>
          </div>

          <p className="text-sm text-gray-500">
            {hasWritingTask1
              ? `Task 2 carries more weight than Task 1. Both tasks share a ${getMockSectionMinutes(mock, 'writing')}-minute timer.`
              : `This Task 2 section has a ${getMockSectionMinutes(mock, 'writing')}-minute timer.`}
          </p>
        </div>

        <fieldset disabled={writingLocked} className={writingLocked ? 'opacity-60' : ''}>
          <div className="bg-white border border-gray-100 rounded-2xl p-6">
            <h3 className="font-semibold text-gray-800 mb-3">
              Task 2 Prompt
            </h3>

            <p className="text-sm text-gray-600 whitespace-pre-wrap bg-gray-50 rounded-xl p-4 mb-4">
              {getWritingTask2Prompt(writing)}
            </p>

            {getWritingTask2Image(writing) && (
              <img
                src={getWritingTask2Image(writing)}
                alt="Task 2"
                className="w-full max-h-[420px] object-contain bg-gray-50 rounded-xl border border-gray-100 mb-4"
              />
            )}

            <textarea
              rows={18}
              value={writingAnswers.task2}
              onChange={e =>
                setWritingAnswers(prev => ({
                  ...prev,
                  task2: e.target.value
                }))
              }
              placeholder="Write your Task 2 answer here..."
              className="exam-answer w-full border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:border-purple-400 resize-none"
            />

            <div className="flex justify-between mt-2">
              <p className="text-xs text-gray-400">{wordCount} words</p>

              <p
                className={`text-xs font-medium ${
                  wordCount >= 250 ? 'text-green-600' : 'text-amber-600'
                }`}
              >
                Minimum 250 words
              </p>
            </div>
          </div>
        </fieldset>
      </div>
    )
  }

  const renderPrepareSection = ({ type }) => {
    const isReading = type === 'reading'
    const title = isReading
      ? 'Now prepare for the Reading Part'
      : 'Now prepare for the Writing Part'
    const previousSection = activeSection.transitionFrom === 'reading'
      ? 'Reading'
      : 'Listening'
    const targetMinutes = getMockSectionMinutes(mock, type)
    const description = `${previousSection} is complete. Your ${targetMinutes}-minute ${isReading ? 'Reading' : 'Writing'} timer has not started yet. When you continue, ${previousSection} will be locked.`
    const buttonLabel = isReading ? 'Start Reading →' : 'Start Writing →'

    return (
      <div className="bg-white border border-gray-100 rounded-2xl p-10 text-center max-w-3xl mx-auto">
        <p className="text-sm text-purple-600 font-semibold mb-3">
          Section Transition
        </p>

        <h1 className="text-3xl font-bold text-gray-900 mb-4">
          {title}
        </h1>

        <p className="text-gray-500 text-sm leading-7 mb-8">
          {description}
        </p>

        <button
          onClick={nextSection}
          className="bg-purple-600 text-white rounded-xl px-8 py-4 text-sm font-medium hover:bg-purple-700"
        >
          {buttonLabel}
        </button>
      </div>
    )
  }

  const renderReview = () => {
    const t1Words = countWords(writingAnswers.task1)
    const t2Words = countWords(writingAnswers.task2)
    const listeningProgress = getListeningOverallProgress()
    const readingProgress = getReadingOverallProgress()
    const includedCount = Object.values(enabledSections).filter(Boolean).length + Number(mock?.speakingConfig?.enabled === true)

    return (
      <div className="space-y-6">
        <div className="bg-white border border-gray-100 rounded-2xl p-8 text-center">
          <h2 className="text-2xl font-bold text-gray-900 mb-2">
            Review & Submit
          </h2>

          <p className="text-gray-500 text-sm mb-6">
            Your included sections are ready to submit. Scores and correct/incorrect counts will only be shown after final submission.
          </p>

          <div className={`grid grid-cols-1 ${
            includedCount >= 4
              ? 'md:grid-cols-2 xl:grid-cols-4'
              : includedCount >= 3
              ? 'md:grid-cols-3'
              : includedCount === 2
                ? 'md:grid-cols-2'
                : 'max-w-md mx-auto'
          } gap-4`}>
            {enabledSections.listening && (
              <div className="bg-purple-50 rounded-2xl p-5">
                <p className="text-xs text-gray-500 mb-1">Listening</p>
                <p className="text-xl font-bold text-purple-600">
                  {listeningProgress.answered}/{listeningProgress.total}
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  {listeningProgress.answered >= listeningProgress.total
                    ? 'All questions answered'
                    : `${Math.max(
                        listeningProgress.total - listeningProgress.answered,
                        0
                      )} unanswered`}
                </p>
              </div>
            )}

            {enabledSections.reading && (
              <div className="bg-blue-50 rounded-2xl p-5">
                <p className="text-xs text-gray-500 mb-1">Reading</p>
                <p className="text-xl font-bold text-blue-600">
                  {readingProgress.answered}/{readingProgress.total}
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  {readingProgress.answered >= readingProgress.total
                    ? 'All questions answered'
                    : `${Math.max(
                        readingProgress.total - readingProgress.answered,
                        0
                      )} unanswered`}
                </p>
              </div>
            )}

            {enabledSections.writing && (
              <div className="bg-amber-50 rounded-2xl p-5">
                <p className="text-xs text-gray-500 mb-1">Writing</p>
                <p className="text-xl font-bold text-amber-600">Pending</p>
                <p className="text-xs text-gray-500 mt-1">
                  Teacher review required
                </p>
              </div>
            )}
            {mock?.speakingConfig?.enabled === true && <MockSpeakingReviewCard attempt={speakingAttempt} config={mock.speakingConfig}/>}
          </div>
        </div>

        <div className="bg-amber-50 border border-amber-100 rounded-2xl p-5">
          <h3 className="font-semibold text-amber-700 mb-2">
            Important
          </h3>

          <p className="text-sm text-amber-700 leading-6">
            Once you submit, you cannot edit this mock again. Included objective sections will be scored immediately. Included Writing tasks will wait for teacher review.
            {mock?.speakingConfig?.enabled === true && ' Speaking recordings stay locked and can be reviewed in your results.'}
          </p>
        </div>

        {enabledSections.writing && (
          <div className="bg-white border border-gray-100 rounded-2xl p-5">
            <h3 className="font-semibold text-gray-800 mb-3">
              Writing Word Count
            </h3>

            <div className={`grid grid-cols-1 ${
              hasWritingTask1 && hasWritingTask2
                ? 'md:grid-cols-2'
                : ''
            } gap-4`}>
              {hasWritingTask1 && (
                <div className="bg-gray-50 rounded-xl p-4">
                  <p className="text-xs text-gray-500 mb-1">Task 1</p>
                  <p className="text-xl font-bold text-gray-800">
                    {t1Words} words
                  </p>
                  <p className={`text-xs mt-1 ${
                    t1Words >= 150 ? 'text-green-600' : 'text-amber-600'
                  }`}>
                    {t1Words >= 150 ? '✓ Above minimum' : 'Below 150 words'}
                  </p>
                </div>
              )}

              {hasWritingTask2 && (
                <div className="bg-gray-50 rounded-xl p-4">
                  <p className="text-xs text-gray-500 mb-1">Task 2</p>
                  <p className="text-xl font-bold text-gray-800">
                    {t2Words} words
                  </p>
                  <p className={`text-xs mt-1 ${
                    t2Words >= 250 ? 'text-green-600' : 'text-amber-600'
                  }`}>
                    {t2Words >= 250 ? '✓ Above minimum' : 'Below 250 words'}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        <button type="button" onClick={() => handleSubmitMock()}
          disabled={submitting} aria-busy={submitting}
          className="w-full min-h-12 rounded-xl bg-purple-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-purple-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
        >
          {submitting ? 'Submitting securely…' : `Submit ${mockTypeLabel}`}
        </button>
      </div>
    )
  }


  const formatReviewAnswer = (value, options = []) => {
    if (Array.isArray(value)) {
      if (value.length === 0) return 'No answer'

      return value
        .map(item => {
          const index = letters.indexOf(item)
          return index >= 0 && options[index]
            ? `${item}. ${options[index]}`
            : item
        })
        .join(', ')
    }

    if (value === undefined || value === null || value === '') {
      return 'No answer'
    }

    const cleanValue = value.toString()
    const optionIndex = letters.indexOf(cleanValue)

    if (optionIndex >= 0 && options[optionIndex]) {
      return `${cleanValue}. ${options[optionIndex]}`
    }

    return cleanValue
  }

  const getNearbyCompletionText = (parts, targetIndex) => {
    const previous = parts?.[targetIndex - 1]
    const next = parts?.[targetIndex + 1]

    return [
      previous?.content || previous?.text || '',
      '_____',
      next?.content || next?.text || ''
    ]
      .filter(Boolean)
      .join(' ')
      .trim()
  }

  const buildListeningReviewItems = () => {
    const items = []

    listeningParts.forEach(part => {
      ;(part.questions || []).forEach(question => {
        const displayNumbers = getListeningQuestionDisplayNumbers(
          listeningParts,
          part.id,
          question
        )

        let subIndex = 0

        const pushItem = ({
          prompt,
          userAnswer,
          correctAnswer,
          correct,
          options = [],
          status = null
        }) => {
          const number =
            displayNumbers[subIndex] ||
            displayNumbers[0] ||
            items.length + 1

          items.push({
            id: `listening-${part.id}-${question.id}-${subIndex}`,
            section: part.displayTitle || part.title || 'Listening',
            number,
            prompt:
              prompt ||
              question.question ||
              question.instruction ||
              'Listening question',
            userAnswer: formatReviewAnswer(userAnswer, options),
            correctAnswer: formatReviewAnswer(correctAnswer, options),
            correct,
            status
          })

          subIndex++
        }

        if (question.type === 'table' || question.type === 'note') {
          ;(question.rows || []).forEach(row => {
            const rowText = (row.cells || [])
              .filter(cell => cell.type === 'text')
              .map(cell => cell.text)
              .filter(Boolean)
              .join(' · ')

            ;(row.cells || []).forEach((cell, cellIndex) => {
              if (cell.type !== 'blank') return

              const key = tableAnswerKey(
                question.id,
                row.id,
                cellIndex
              )
              const userAnswer = listeningAnswers[key]

              pushItem({
                prompt:
                  [
                    rowText,
                    cell.beforeText,
                    '_____',
                    cell.afterText
                  ]
                    .filter(Boolean)
                    .join(' ') ||
                  question.instruction,
                userAnswer,
                correctAnswer: cell.answer,
                correct: isIELTSListeningBlankCorrect(
                  userAnswer,
                  cell.answer,
                  cell.acceptedAnswers,
                  cell.maxWords
                )
              })
            })
          })

          return
        }

        if (question.type === 'listeningCompletion') {
          ;(question.sections || []).forEach(section => {
            ;(section.parts || []).forEach((item, itemIndex) => {
              if (item.type !== 'blank') return

              const key = listeningCompletionAnswerKey(
                question.id,
                section.id,
                item.id
              )
              const options =
                question.completionMode === 'choose'
                  ? question.options || []
                  : []

              pushItem({
                prompt:
                  [
                    section.heading,
                    getNearbyCompletionText(
                      section.parts,
                      itemIndex
                    )
                  ]
                    .filter(Boolean)
                    .join(' — ') ||
                  question.instruction,
                userAnswer: listeningAnswers[key],
                correctAnswer: item.answer,
                options,
                correct: isListeningCompletionPartCorrect(
                  question,
                  section,
                  item
                )
              })
            })
          })

          return
        }

        if (question.type === 'map') {
          ;(question.mapItems || []).forEach(item => {
            const key = mapAnswerKey(question.id, item.id)
            const userAnswer = listeningAnswers[key]

            pushItem({
              prompt: item.prompt || question.instruction,
              userAnswer,
              correctAnswer: item.answer,
              correct:
                Boolean(normalizeIELTSListeningAnswer(userAnswer)) &&
                normalizeIELTSListeningAnswer(userAnswer) ===
                normalizeIELTSListeningAnswer(item.answer)
            })
          })

          return
        }

        if (question.type === 'matching') {
          ;(question.matchingItems || []).forEach(item => {
            const key = matchingAnswerKey(question.id, item.id)
            const userAnswer = listeningAnswers[key]

            pushItem({
              prompt: item.prompt || question.matchingTitle,
              userAnswer,
              correctAnswer: item.answer,
              options: question.options || [],
              correct: isListeningMatchingItemCorrect(
                question,
                item
              )
            })
          })

          return
        }

        if (question.type === 'mcq' && question.mode === 'multi') {
          const score = getListeningMultiAnswerScore(question)

          pushItem({
            prompt: question.question,
            userAnswer: listeningAnswers[question.id] || [],
            correctAnswer: question.answers || [],
            options: question.options || [],
            correct: score.correct === score.total,
            status:
              score.correct > 0 && score.correct < score.total
                ? `Partly correct (${score.correct}/${score.total})`
                : null
          })

          return
        }

        pushItem({
          prompt: question.question,
          userAnswer: listeningAnswers[question.id],
          correctAnswer: question.answer,
          options:
            question.type === 'mcq'
              ? question.options || []
              : [],
          correct: isListeningNormalCorrect(question)
        })
      })
    })

    return items
  }

  const buildReadingReviewItems = () => {
    const items = []

    readings.forEach(reading => {
      ;(reading.questions || []).forEach(
        (question, questionIndex) => {
          const questionStart =
            (reading.questions || [])
              .slice(0, questionIndex)
              .reduce(
                (sum, item) =>
                  sum + getReadingQuestionCount(item),
                0
              ) + 1

          let subIndex = 0

          const pushItem = ({
            prompt,
            userAnswer,
            correctAnswer,
            correct,
            options = [],
            status = null
          }) => {
            const number = questionStart + subIndex

            items.push({
              id: `reading-${reading.id}-${question.id}-${subIndex}`,
              section: reading.title || 'Reading',
              number,
              prompt:
                prompt ||
                question.question ||
                question.instruction ||
                'Reading question',
              userAnswer: formatReviewAnswer(
                userAnswer,
                options
              ),
              correctAnswer: formatReviewAnswer(
                correctAnswer,
                options
              ),
              correct,
              status
            })

            subIndex++
          }

          if (question.type === 'shortAnswer') {
            getReadingShortAnswerItems(question).forEach(item => {
              const userAnswer = readingAnswers[reading.id]?.[question.id]?.[item.id]
              const maxWords = getReadingShortAnswerWordLimit(question)

              pushItem({
                prompt: item.question,
                userAnswer,
                correctAnswer: item.answer,
                correct: isReadingShortAnswerCorrect(reading.id, question, item),
                status: countWords(userAnswer) > maxWords
                  ? `Word limit exceeded (maximum ${maxWords})`
                  : null
              })
            })

            return
          }

          if (question.type === 'matching') {
            ;(question.paragraphs || []).forEach(paragraph => {
              const userAnswer =
                readingAnswers[reading.id]?.[question.id]?.[
                  paragraph.letter
                ]

              pushItem({
                prompt: `Paragraph ${paragraph.letter}`,
                userAnswer,
                correctAnswer: paragraph.answer,
                options: reading.headings || [],
                correct:
                  userAnswer?.toString() ===
                  paragraph.answer?.toString()
              })
            })

            return
          }

          if (question.type === 'matchingInformation') {
            ;(question.items || []).forEach(item => {
              const userAnswer =
                readingAnswers[reading.id]?.[question.id]?.[
                  item.id
                ]

              pushItem({
                prompt:
                  item.statement ||
                  item.sentence ||
                  item.prompt ||
                  item.text,
                userAnswer,
                correctAnswer: item.answer,
                correct:
                  userAnswer?.toString() ===
                  item.answer?.toString()
              })
            })

            return
          }

          if (question.type === 'sentenceEndings') {
            ;(question.items || []).forEach(item => {
              const userAnswer =
                readingAnswers[reading.id]?.[question.id]?.[
                  item.id
                ]

              pushItem({
                prompt:
                  item.sentence ||
                  item.prompt ||
                  item.text,
                userAnswer,
                correctAnswer: item.answer,
                options: question.endings || [],
                correct:
                  userAnswer?.toString() ===
                  item.answer?.toString()
              })
            })

            return
          }

          if (question.type === 'summaryOptions') {
            ;(question.items || []).forEach(item => {
              const userAnswer =
                readingAnswers[reading.id]?.[question.id]?.[
                  item.id
                ]

              pushItem({
                prompt:
                  [
                    item.beforeText,
                    '_____',
                    item.afterText
                  ]
                    .filter(Boolean)
                    .join(' ') ||
                  item.prompt ||
                  item.text,
                userAnswer,
                correctAnswer: item.answer,
                options: question.options || [],
                correct:
                  userAnswer?.toString() ===
                  item.answer?.toString()
              })
            })

            return
          }

          if (question.type === 'noteCompletion') {
            ;(question.paragraphs || []).forEach(paragraph => {
              ;(paragraph.parts || []).forEach(
                (part, partIndex) => {
                  if (part.type !== 'blank') return

                  const key = noteAnswerKey(
                    question.id,
                    paragraph.id,
                    part.id
                  )
                  const userAnswer =
                    readingAnswers[reading.id]?.[key]
                  const options =
                    question.mode === 'choose'
                      ? question.options || []
                      : []

                  pushItem({
                    prompt:
                      [
                        paragraph.heading ||
                          paragraph.title,
                        getNearbyCompletionText(
                          paragraph.parts,
                          partIndex
                        )
                      ]
                        .filter(Boolean)
                        .join(' — ') ||
                      question.instruction,
                    userAnswer,
                    correctAnswer: part.answer,
                    options,
                    correct: isReadingNotePartCorrect(
                      reading.id,
                      question,
                      paragraph,
                      part
                    )
                  })
                }
              )
            })

            return
          }

          if (
            question.type === 'table' ||
            question.type === 'summary' ||
            question.type === 'note'
          ) {
            ;(question.rows || []).forEach(row => {
              const rowText = (row.cells || [])
                .filter(cell => cell.type === 'text')
                .map(cell => cell.text)
                .filter(Boolean)
                .join(' · ')

              ;(row.cells || []).forEach(
                (cell, cellIndex) => {
                  if (cell.type !== 'blank') return

                  const key = tableAnswerKey(
                    question.id,
                    row.id,
                    cellIndex
                  )
                  const userAnswer =
                    readingAnswers[reading.id]?.[key]

                  pushItem({
                    prompt:
                      [
                        rowText,
                        cell.beforeText,
                        '_____',
                        cell.afterText
                      ]
                        .filter(Boolean)
                        .join(' ') ||
                      question.instruction,
                    userAnswer,
                    correctAnswer: cell.answer,
                    correct: isBlankCorrect(
                      userAnswer,
                      cell.answer,
                      cell.acceptedAnswers,
                      cell.maxWords
                    )
                  })
                }
              )
            })

            return
          }

          if (
            question.type === 'mcq' &&
            question.mode === 'multi'
          ) {
            const score = getReadingMultiAnswerScore(
              reading.id,
              question
            )

            pushItem({
              prompt: question.question,
              userAnswer:
                readingAnswers[reading.id]?.[question.id] ||
                [],
              correctAnswer: question.answers || [],
              options: question.options || [],
              correct: score.correct === score.total,
              status:
                score.correct > 0 &&
                score.correct < score.total
                  ? `Partly correct (${score.correct}/${score.total})`
                  : null
            })

            return
          }

          pushItem({
            prompt: question.question,
            userAnswer:
              readingAnswers[reading.id]?.[question.id],
            correctAnswer: question.answer,
            options:
              question.type === 'mcq'
                ? question.options || []
                : [],
            correct: isReadingNormalCorrect(
              reading.id,
              question
            )
          })
        }
      )
    })

    return items
  }

  const renderIncorrectAnswerCard = item => (
    <div
      key={item.id}
      className="border border-red-100 bg-red-50 rounded-2xl p-5"
    >
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <p className="text-xs font-semibold text-red-500 uppercase tracking-wide">
            {item.section} · Q{item.number}
          </p>

          <p className="text-sm font-medium text-gray-900 mt-2 whitespace-pre-wrap">
            {item.prompt || 'Question text is not available.'}
          </p>
        </div>

        <span className="text-xs font-semibold text-red-600 bg-white px-3 py-1 rounded-full border border-red-100 flex-shrink-0">
          {item.status || 'Wrong'}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="bg-white border border-red-100 rounded-xl p-4">
          <p className="text-xs text-gray-400 mb-1">
            Your answer
          </p>
          <p className="text-sm font-medium text-red-700 whitespace-pre-wrap">
            {item.userAnswer}
          </p>
        </div>

        <div className="bg-white border border-green-100 rounded-xl p-4">
          <p className="text-xs text-gray-400 mb-1">
            Correct answer
          </p>
          <p className="text-sm font-medium text-green-700 whitespace-pre-wrap">
            {item.correctAnswer}
          </p>
        </div>
      </div>
    </div>
  )

  const examAlert = <ExamAlert message={problem?.text} onClose={() => setProblem(null)}
    onRetry={problem?.retry && (() => handleSubmitMock(problem.retry))} />

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#faf9f6] flex items-center justify-center px-6">
        <div className="bg-white border border-red-100 rounded-2xl p-7 max-w-xl w-full text-center shadow-sm">
          <h1 className="text-xl font-semibold text-gray-900 mb-3">Mock Test could not be opened</h1>
          <p role="alert" className="text-sm text-red-600 leading-6 mb-5">{loadError}</p>
          <p className="text-xs text-gray-400 leading-5 mb-5">
            Your saved local progress has not been deleted. Retry after checking your connection, or return to the dashboard.
          </p>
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

  if (chooseCopy) {
    return <main className="max-w-lg mx-auto my-20 p-6">
      <h1 className="text-xl font-bold">Choose the answers to resume</h1>
      <p className="my-4">Two different copies exist. The one you choose will replace the other.</p>
      {['local', 'cloud'].map(k => {
        const copy = chooseCopy[k]
        return <button className="w-full mb-3 border rounded-xl p-4 text-left" key={k}
          onClick={() => chooseCopy.resolve(copy)}>
          <strong>{k === 'local' ? 'This device' : 'Online backup'}</strong> · {new Date(copy.updatedAt).toLocaleString()}
          <p>{sections[resumeSection(sections, copy)]?.label} · Writing {countWords(copy.writingAnswers?.task1) + countWords(copy.writingAnswers?.task2)} words</p>
        </button>
      })}
    </main>
  }
  const blocked = {
    duplicate: 'This mock is already open in another tab. Finish there, or close that tab and retry here.',
    unavailable: 'We could not check your saved attempt. Reconnect and retry before starting.',
    conflict: 'This attempt changed elsewhere. Reload to check your saved answers before continuing.'
  }[saveStatus]
  if (blocked && !finalResult && !alreadySubmitted) {
    return <main className="max-w-lg mx-auto my-20 p-6"><p role="alert">{blocked}</p>
      <button className="mt-5 text-purple-700" onClick={() => window.location.reload()}>Retry</button>
      <button className="ml-5" onClick={() => navigate('/student')}>Back to dashboard</button></main>
  }
  if (loading || (!progressHydrated && !alreadySubmitted && !finalResult)) {
    return (
      <div className="min-h-screen bg-[#faf9f6] flex items-center justify-center">
        <p className="text-gray-400">Loading mock test...</p>
      </div>
    )
  }

  if (finalResult) {
    // The secure submission returns objective scores immediately. For an
    // institution student's Writing Mock, withhold the score screen until
    // the separate AI job has completed AND its Overall sync is saved.
    // A pre-existing complete AI or teacher score can be shown immediately.
    const waitingForMockAi = enabledSections.writing &&
      studentProfile && isInstitutionWritingStudent(studentProfile) &&
      !mockAiGateOutcome &&
      !savedMockWritingScoreReady(finalResult, completedSubmission)

    if (waitingForMockAi) {
      return (
        <MockAiResultsGate
          key={`${user?.uid || ''}:${id}:${completedSubmission?.attemptNumber ||
            attemptState?.currentAttemptNumber || 1}`}
          mockTestId={id}
          attemptNumber={Number(completedSubmission?.attemptNumber) ||
            Number(attemptState?.currentAttemptNumber) || 1}
          onRelease={({ result, outcome }) => {
            setFinalResult(result)
            setCompletedSubmission(previous => previous
              ? { ...previous, result } : previous)
            setMockAiGateOutcome(outcome)
          }}
          onBack={() => navigate('/student')}
        />
      )
    }

    const listeningReviewItems = buildListeningReviewItems()
    const readingReviewItems = buildReadingReviewItems()
    const listeningMistakes = listeningReviewItems.filter(
      item => !item.correct
    )
    const readingMistakes = readingReviewItems.filter(
      item => !item.correct
    )

    const writingReview =
      finalResult?.writing?.review ||
      completedSubmission?.writingReview ||
      completedSubmission?.result?.writing?.review ||
      null

    const writingStatus =
      finalResult?.writing?.status ||
      completedSubmission?.writingReview?.status ||
      'pending_review'

    const writingReviewed = writingStatus === 'reviewed'
    const teacherBandValue = writingReviewed
      ? (writingReview?.overall ?? finalResult?.writing?.band)
      : null
    const teacherBandNumber = teacherBandValue === null || teacherBandValue === undefined || teacherBandValue === ''
      ? null : Number(teacherBandValue)
    const teacherWritingBand = Number.isFinite(teacherBandNumber) &&
      teacherBandNumber >= 1 && teacherBandNumber <= 9
      ? teacherBandNumber : null
    const aiBandValue = finalResult?.writing?.aiEstimatedBand
    const aiBand = aiBandValue === null || aiBandValue === undefined || aiBandValue === ''
      ? null : Number(aiBandValue)
    const hasAiBand = Number.isFinite(aiBand) && aiBand > 0
    const pendingWritingScore = enabledSections.writing &&
      Boolean(mockAiGateOutcome) &&
      !savedMockWritingScoreReady(finalResult, completedSubmission)
    const pendingSpeakingScore = finalResult?.speaking?.enabled === true && finalResult?.speaking?.band == null
    const displayedOverall = pendingWritingScore || pendingSpeakingScore ? '-' :
      (finalResult?.finalOverall ||
        finalResult?.overall ||
        finalResult?.overallEstimate ||
        '-')
    const writingPresentationSubmission = { ...completedSubmission, result: finalResult, writingMode }
    const writingDisplayBand = teacherWritingBand ?? (hasAiBand ? aiBand : null)
    const writingBandLabel = teacherWritingBand !== null
      ? 'Teacher band (takes priority)'
      : hasAiBand ? 'AI estimate · Teacher may review' : partialWritingSummary(writingPresentationSubmission) ? 'Partial AI feedback ready · Combined band unavailable' : 'Not yet graded'

    const overallLabel = pendingSpeakingScore ? 'Overall unavailable until Speaking is reviewed' : pendingWritingScore
      ? 'Overall unavailable until Writing receives a valid band'
      : enabledSections.writing
        ? writingReviewed
          ? 'Overall uses teacher Writing band (priority over AI)'
          : hasAiBand
            ? 'Overall includes AI Writing estimate · Teacher grade optional'
            : enabledSections.listening || enabledSections.reading
              ? 'Current estimate from objective sections · Teacher grade optional'
              : 'Writing band not yet available · Teacher grade optional'
        : 'Overall from included objective sections'

    return (
      <div className="min-h-screen bg-[#faf9f6]">
        {examAlert}
        <nav className="flex justify-between items-center px-4 sm:px-8 py-4 bg-white border-b border-gray-100 sticky top-0 z-20">
          <img src="/1.png" alt="Maxima" className="h-12 sm:h-14 object-contain" />

          <button
            onClick={() => navigate('/student')}
            className="text-sm text-gray-500 hover:text-gray-700"
          >
            ← Back to Dashboard
          </button>
        </nav>

        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
          <div className="bg-white border border-gray-100 rounded-2xl p-5 sm:p-6 text-center mb-5">
            <p className="text-sm text-gray-400 mb-2">
              Mock Test Submitted
            </p>

            <div className="flex items-center justify-center gap-2 mb-3">
              <span className={`text-xs font-semibold px-3 py-1.5 rounded-full ${
                isMiniMock
                  ? 'bg-blue-50 text-blue-700'
                  : 'bg-purple-50 text-purple-700'
              }`}>
                {mockTypeLabel}{mock?.speakingConfig?.enabled === true ? ' + Speaking' : ''}
              </span>

              <span className="text-xs bg-gray-100 text-gray-600 px-3 py-1.5 rounded-full">
                {getWritingModeLabel(writingMode)}
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 mb-4">
              {mock?.title}
            </h1>

            <p className="text-5xl font-bold text-purple-600 mb-2">
              {displayedOverall}
            </p>

            <p className="text-sm text-gray-500">
              {overallLabel}
            </p>
          </div>

          <PartialWritingNotice submission={writingPresentationSubmission} />

          {(enabledSections.listening || enabledSections.reading || enabledSections.writing) && (
            <div className={`grid grid-cols-1 ${[
              enabledSections.listening, enabledSections.reading, enabledSections.writing
            ].filter(Boolean).length === 3 ? 'md:grid-cols-3' :
              [enabledSections.listening, enabledSections.reading, enabledSections.writing]
                .filter(Boolean).length === 2 ? 'md:grid-cols-2' : 'max-w-md mx-auto'} gap-4 mb-6`}>
              {enabledSections.listening && (
                <div className="bg-white border border-gray-100 rounded-2xl p-5">
                  <p className="text-xs text-gray-400 mb-1">Listening</p>
                  <p className="text-3xl font-bold text-purple-600">
                    {finalResult.listening.band ?? '-'}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    {finalResult.listening.correct}/{finalResult.listening.total}
                  </p>
                </div>
              )}
              {enabledSections.reading && (
                <div className="bg-white border border-gray-100 rounded-2xl p-5">
                  <p className="text-xs text-gray-400 mb-1">Reading</p>
                  <p className="text-3xl font-bold text-blue-600">
                    {finalResult.reading.band ?? '-'}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    {finalResult.reading.correct}/{finalResult.reading.total}
                  </p>
                </div>
              )}
              {enabledSections.writing && (
                <div className="bg-white border border-gray-100 rounded-2xl p-5">
                  <p className="text-xs text-gray-400 mb-1">Writing</p>
                  <p className="text-3xl font-bold text-indigo-600">
                    {writingDisplayBand ?? '-'}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    {writingBandLabel}
                  </p>
                </div>
              )}
            </div>
          )}
          {(enabledSections.listening || enabledSections.reading) && (
            <div className="bg-blue-50 border border-blue-100 rounded-2xl p-5 mb-6">
              <p className="text-sm text-blue-700 leading-6">
                Your incorrect answers are listed below. Correct answers are shown only after the mock has been submitted.
              </p>
            </div>
          )}

          <div className="space-y-5">
            {enabledSections.listening && (
              <details open className="bg-white border border-gray-100 rounded-2xl overflow-hidden">
              <summary className="cursor-pointer px-6 py-5 font-semibold text-gray-900 flex items-center justify-between gap-3">
                <span>Listening Mistakes</span>
                <span className="text-xs bg-red-50 text-red-600 px-3 py-1 rounded-full">
                  {listeningMistakes.length} wrong
                </span>
              </summary>

              <div className="border-t border-gray-100 p-5 space-y-4">
                {listeningMistakes.length > 0 ? (
                  listeningMistakes.map(renderIncorrectAnswerCard)
                ) : (
                  <div className="bg-green-50 border border-green-100 rounded-xl p-5 text-sm text-green-700">
                    Excellent — all Listening answers were correct.
                  </div>
                )}
              </div>
              </details>
            )}

            {enabledSections.reading && (
              <details open className="bg-white border border-gray-100 rounded-2xl overflow-hidden">
              <summary className="cursor-pointer px-6 py-5 font-semibold text-gray-900 flex items-center justify-between gap-3">
                <span>Reading Mistakes</span>
                <span className="text-xs bg-red-50 text-red-600 px-3 py-1 rounded-full">
                  {readingMistakes.length} wrong
                </span>
              </summary>

              <div className="border-t border-gray-100 p-5 space-y-4">
                {readingMistakes.length > 0 ? (
                  readingMistakes.map(renderIncorrectAnswerCard)
                ) : (
                  <div className="bg-green-50 border border-green-100 rounded-xl p-5 text-sm text-green-700">
                    Excellent — all Reading answers were correct.
                  </div>
                )}
              </div>
              </details>
            )}

          </div>

          {/* Read-only institution-sponsored AI report for a saved, completed
              Mock Writing attempt. Teacher band is authoritative when present. */}
          {enabledSections.writing && studentProfile && isInstitutionWritingStudent(studentProfile) &&
            completedSubmission && finalResult && (
              <AiWritingStudentPanel
                key={`${user?.uid || ''}:${id}:${completedSubmission.id || 'current'}:${completedSubmission.attemptNumber || attemptState?.currentAttemptNumber || 1}`}
                context="mock"
                contentId={id}
                teacherBand={teacherWritingBand}
                attemptNumber={Number(completedSubmission.attemptNumber) ||
                  Number(attemptState?.currentAttemptNumber) || 1}
                wordCounts={{
                  task1Enabled: hasWritingTask1,
                  task2Enabled: hasWritingTask2,
                  task1: countWords(completedSubmission.writingAnswers?.task1 || ''),
                  task2: countWords(completedSubmission.writingAnswers?.task2 || '')
                }}
              />
            )}

          {/* Keep submitted text available without repeating the large Writing score card. */}
          {enabledSections.writing && (
            <details className="mt-5 bg-white border border-gray-100 rounded-2xl overflow-hidden">
              <summary className="cursor-pointer px-5 py-4 font-semibold text-gray-900">
                View submitted Writing
              </summary>
              <div className="border-t border-gray-100 p-5 space-y-5">
                {hasWritingTask1 && (
                  <section>
                    <div className="flex items-center justify-between gap-3 mb-2">
                      <h3 className="text-sm font-semibold text-gray-900">Writing Task 1</h3>
                      <span className="text-xs text-gray-500">{countWords(writingAnswers.task1 || '')} words</span>
                    </div>
                    <div className="bg-gray-50 border border-gray-100 rounded-xl p-4 text-sm text-gray-700 whitespace-pre-wrap">
                      {writingAnswers.task1 || 'No Task 1 answer submitted.'}
                    </div>
                  </section>
                )}
                {hasWritingTask2 && (
                  <section>
                    <div className="flex items-center justify-between gap-3 mb-2">
                      <h3 className="text-sm font-semibold text-gray-900">Writing Task 2</h3>
                      <span className="text-xs text-gray-500">{countWords(writingAnswers.task2 || '')} words</span>
                    </div>
                    <div className="bg-gray-50 border border-gray-100 rounded-xl p-4 text-sm text-gray-700 whitespace-pre-wrap">
                      {writingAnswers.task2 || 'No Task 2 answer submitted.'}
                    </div>
                  </section>
                )}
              </div>
            </details>
          )}

          {/* Teacher comments are distinct from AI feedback and sit beneath it. */}
          {completedSubmission?.speakingAttemptId && <MockSpeakingFeedback key={completedSubmission.speakingAttemptId} user={user} attemptId={completedSubmission.speakingAttemptId} />}
          {enabledSections.writing && writingReviewed && (
            <section className="mt-5 bg-white border border-gray-200 rounded-2xl p-5 sm:p-6" aria-label="Teacher Writing feedback">
              <h3 className="text-base font-semibold text-gray-900 mb-3">Teacher feedback</h3>
              <div className="space-y-3">
                {hasWritingTask1 && writingReview?.task1Feedback && (
                  <div className="rounded-xl bg-gray-50 border border-gray-100 p-4">
                    <p className="text-xs font-semibold text-gray-500 mb-2">Task 1</p>
                    <p className="text-sm text-gray-800 whitespace-pre-wrap">{writingReview.task1Feedback}</p>
                  </div>
                )}
                {hasWritingTask2 && writingReview?.task2Feedback && (
                  <div className="rounded-xl bg-gray-50 border border-gray-100 p-4">
                    <p className="text-xs font-semibold text-gray-500 mb-2">Task 2</p>
                    <p className="text-sm text-gray-800 whitespace-pre-wrap">{writingReview.task2Feedback}</p>
                  </div>
                )}
                {writingReview?.generalFeedback && (
                  <div className="rounded-xl bg-gray-50 border border-gray-100 p-4">
                    <p className="text-xs font-semibold text-gray-500 mb-2">General feedback</p>
                    <p className="text-sm text-gray-800 whitespace-pre-wrap">{writingReview.generalFeedback}</p>
                  </div>
                )}
                {!writingReview?.task1Feedback && !writingReview?.task2Feedback && !writingReview?.generalFeedback && (
                  <p className="text-sm text-gray-500">Your teacher has graded this Writing without adding written comments.</p>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    )
  }


  return (
    <div className="min-h-screen bg-[#faf9f6]">
      <nav className="flex justify-between items-center gap-2 px-3 sm:px-8 py-3.5 sm:py-4 bg-white border-b border-gray-100 sticky top-0 z-30">
        <img src="/1.png" alt="Maxima" className="h-10 w-20 sm:w-auto object-contain" />

        <div className="flex min-w-0 items-center gap-1.5 sm:gap-4">
          <span className="min-w-0 truncate text-sm font-medium text-gray-700 hidden md:inline">
            {mock?.title}
          </span>

          {timerInfo && timerInfo.started && (
            <div
              className={`flex shrink-0 items-center gap-1 sm:gap-2 px-2 sm:px-4 py-2 rounded-xl text-sm font-bold ${
                timerInfo.locked
                  ? 'bg-red-50 text-red-600'
                  : timerInfo.time < 300
                    ? 'bg-amber-50 text-amber-600'
                    : 'bg-purple-50 text-purple-600'
              }`}
            >
              <span className="text-xs font-medium">
                {timerInfo.label}
              </span>

              <span className="font-mono">
                {timerInfo.locked ? 'TIME UP' : formatTime(timerInfo.time)}
              </span>
            </div>
          )}

          <button
            disabled={leaving || submitting} onClick={handleExitMock}
            className="min-h-11 min-w-11 shrink-0 rounded-lg text-sm text-gray-600 hover:text-gray-800 disabled:opacity-60"
          >
            {leaving ? 'Saving…' : 'Exit'}
          </button>
        </div>
      </nav>
      {timerInfo?.started && !timerInfo.locked && (
        <KeyboardTimer time={formatTime(timerInfo.time)} urgent={timerInfo.time <= 60} />
      )}

      {confirmDialog}
      {examAlert}
      <div inert={leaving || undefined} className="max-w-7xl mx-auto px-6 py-8">
        {attemptState?.open && (
          <div className="mb-5 bg-purple-50 border border-purple-100 rounded-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-purple-700">
                Attempt {attemptState.nextAttemptNumber || 2} reopened
              </p>
              <p className="text-xs text-purple-600 mt-1">
                {attemptState.mode === 'reopen_answers'
                  ? 'Your previous Listening, Reading and Writing answers were restored. Section timers, audio state and navigation restart for this new attempt.'
                  : 'This attempt starts fresh. Previous answers and the earlier submitted mock remain preserved in attempt history.'}
              </p>
            </div>
            <span className="text-xs bg-white text-purple-600 border border-purple-100 px-3 py-1.5 rounded-full font-semibold">
              {attemptState.mode === 'reopen_answers' ? 'Reopen Answers' : 'Start Fresh'}
            </span>
          </div>
        )}

        <div className="bg-white border border-gray-100 rounded-2xl p-4 mb-6 sticky top-[73px] z-20">
          {saveLabels[saveStatus] && <div role={saveStatus === 'unsafe' ? 'alert' : 'status'}
            className={'mb-2 text-xs ' + (['local','synced'].includes(saveStatus) ? 'text-slate-600' : 'text-amber-800')}>
            {saveLabels[saveStatus]}
            {['unsafe','offline'].includes(saveStatus) && <button className="ml-3 underline" onClick={() => draftRef.current?.flush()}>Retry saving</button>}
          </div>}
          <div className="flex gap-2 overflow-x-auto">
            {sections.map((section, index) => {
              if (index === 0 && sectionIndex > 0) return null
              const locked = !isSectionAccessible(index)

              return (
                <button
                  key={section.key}
                  type="button"
                  disabled={locked}
                  onClick={() => handleSectionTabClick(index)}
                  className={`text-xs px-4 py-2 rounded-full whitespace-nowrap ${
                    sectionIndex === index
                      ? 'bg-purple-600 text-white'
                      : locked
                        ? 'bg-gray-100 text-gray-400 cursor-not-allowed opacity-60'
                        : index < sectionIndex || index <= maxUnlockedSectionIndex
                          ? 'bg-green-50 text-green-600'
                          : 'bg-gray-100 text-gray-400 cursor-not-allowed opacity-60'
                  }`}
                  title={locked ? 'This section is locked.' : section.label}
                >
                  {section.label}
                </button>
              )
            })}
          </div>
        </div>

        {activeSection.key === 'intro' && (
          <div className="bg-white border border-gray-100 rounded-2xl p-10 text-center max-w-3xl mx-auto">
            <h1 className="text-3xl font-bold text-gray-900 mb-3">
              {mock?.title}
            </h1>

            <div className="flex items-center justify-center gap-2 mb-4">
              <span className={`text-xs font-semibold px-3 py-1.5 rounded-full ${
                isMiniMock
                  ? 'bg-blue-50 text-blue-700'
                  : 'bg-purple-50 text-purple-700'
              }`}>
                {mockTypeLabel}{mock?.speakingConfig?.enabled === true ? ' + Speaking' : ''}
              </span>

              <span className="text-xs bg-gray-100 text-gray-600 px-3 py-1.5 rounded-full">
                {getWritingModeLabel(writingMode)}
              </span>
            </div>

            <p className="text-gray-500 mb-6">
              {isMiniMock
                ? `This Mini Mock runs in order: ${mockFlowLabel}${mock?.speakingConfig?.enabled === true ? ' → Speaking' : ''} → Review.`
                : `This Full Mock runs in order: selected Listening part(s) → three Reading passages → ${getWritingModeLabel(writingMode)}${mock?.speakingConfig?.enabled === true ? ' → Speaking' : ''} → Review.`}
            </p>

            <div className={`grid grid-cols-1 ${
              Object.values(enabledSections).filter(Boolean).length + Number(mock?.speakingConfig?.enabled === true) >= 4
                ? 'sm:grid-cols-2 lg:grid-cols-4'
                : Object.values(enabledSections).filter(Boolean).length + Number(mock?.speakingConfig?.enabled === true) >= 3
                ? 'sm:grid-cols-3'
                : Object.values(enabledSections).filter(Boolean).length + Number(mock?.speakingConfig?.enabled === true) === 2
                  ? 'sm:grid-cols-2'
                  : 'max-w-md mx-auto'
            } gap-3 mb-8 text-left`}>
              {enabledSections.listening && (
                <div className="bg-purple-50 rounded-xl p-4">
                  <p className="text-xs text-gray-500 mb-1">Listening</p>
                  <p className="text-2xl font-bold text-purple-600">
                    {getMockSectionMinutes(mock, 'listening')} min
                  </p>
                </div>
              )}

              {enabledSections.reading && (
                <div className="bg-blue-50 rounded-xl p-4">
                  <p className="text-xs text-gray-500 mb-1">Reading</p>
                  <p className="text-2xl font-bold text-blue-600">
                    {getMockSectionMinutes(mock, 'reading')} min
                  </p>
                </div>
              )}

              {enabledSections.writing && (
                <div className="bg-amber-50 rounded-xl p-4">
                  <p className="text-xs text-gray-500 mb-1">Writing</p>
                  <p className="text-2xl font-bold text-amber-600">
                    {getMockSectionMinutes(mock, 'writing')} min
                  </p>
                </div>
              )}
              {mock?.speakingConfig?.enabled && (
                <div className="bg-emerald-50 rounded-xl p-4">
                  <p className="text-xs text-gray-500 mb-1">Speaking · Parts 1–3</p>
                  <p className="text-2xl font-bold text-emerald-700">~{speakingExamMinutes(mock.speakingConfig)} min</p>
                </div>
              )}
            </div>

            <p className="text-xs text-gray-400 mb-6">
              ⚠ When a section&apos;s timer runs out, that section is locked and cannot be edited.
            </p>

            <button
              onClick={nextSection}
              className="bg-purple-600 text-white rounded-xl px-8 py-4 text-sm font-medium hover:bg-purple-700"
            >
              Start {mockTypeLabel}
            </button>
          </div>
        )}

        {activeSection.key?.startsWith('listening-') &&
          renderListening(activeSection.listeningPart)}

        {activeSection.key === 'prepare-reading' &&
          renderPrepareSection({ type: 'reading' })}

        {activeSection.key?.startsWith('reading-') &&
          renderReading(activeSection.reading)}

        {activeSection.key === 'prepare-writing' &&
          renderPrepareSection({ type: 'writing' })}

        {activeSection.key === 'writing-task1' && renderWritingTask1()}

        {activeSection.key === 'writing-task2' && renderWritingTask2()}

        {activeSection.key === 'speaking' && <p className="mb-4 text-sm text-gray-600">After your last recording, review the mock and select Submit to finish.</p>}
        {activeSection.key === 'speaking' && <MockSpeakingSection user={user} mockId={mock.id} title={mock.title} config={mock.speakingConfig} onComplete={value => {
          setSpeakingAttempt(value)
          lockListeningSection(); lockReadingSection(); setWritingLocked(true)
          const index = sections.findIndex(s => s.key === 'review')
          setSectionIndex(index); setMaxUnlockedSectionIndex(v => Math.max(v,index))
        }} />}
        {activeSection.key === 'review' && renderReview()}

        {activeSection.key !== 'speaking' && activeSection.key !== 'intro' && activeSection.key !== 'review' && activeSection.key !== 'prepare-reading' && activeSection.key !== 'prepare-writing' && (
          <div className="flex justify-between mt-8">
            {previousIndex !== null ? <button
              onClick={prevSection}
              className="bg-white border border-gray-200 text-gray-600 rounded-xl px-6 py-3 text-sm font-medium hover:bg-gray-50"
            >
              ← Previous Section
            </button> : <span />}

            <button
              onClick={nextSection}
              className="bg-purple-600 text-white rounded-xl px-6 py-3 text-sm font-medium hover:bg-purple-700"
            >
              {sections[sectionIndex + 1]?.key === 'speaking' ? 'Continue to Speaking →' : 'Next Section →'}
            </button>
          </div>
        )}

        {activeSection.key === 'review' && (
          <div className="flex justify-start mt-8">
            {previousIndex !== null ? <button
              onClick={prevSection}
              className="bg-white border border-gray-200 text-gray-600 rounded-xl px-6 py-3 text-sm font-medium hover:bg-gray-50"
            >
              ← Previous Section
            </button> : <span />}
          </div>
        )}
      </div>
    </div>
  )
}
