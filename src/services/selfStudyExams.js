import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebaseCore'
import { outbox } from './speakingAudio'

const connect = (name, timeout = 30000) => {
  const call = httpsCallable(functions, name, { timeout })
  return async data => (await call(data)).data
}

// The modules an individual learner can take. All of them follow the same rules.
// unscored: submitting gives no score, because a Writing or Speaking needs an assessment.
export const EXAMS = {
  reading: { label: 'Reading', request: connect('selfStudyReading') },
  listening: { label: 'Listening', request: connect('selfStudyListening') },
  writing: { label: 'Writing', request: connect('selfStudyWriting'), unscored: true },
  speaking: { label: 'Speaking', request: connect('selfStudySpeaking'), unscored: true },
  vocabulary: { label: 'Vocabulary', request: connect('selfStudyVocabulary') }
}
export const EXAM_TYPES = Object.keys(EXAMS)

// The AI report on a submitted Writing. It can take more than a minute.
export const requestWritingFeedback = connect('selfStudyWritingFeedback', 180000)

// Answering a Speaking. A two-minute recording can take a while to send.
export const speakingRequest = connect('selfStudySpeaking', 120000)
// The screen keeps unsent recordings under these names.
export const forgetSpeakingRecordings = (uid, attemptId, count) =>
  Promise.all(Array.from({ length: count }, (_, index) => outbox(`${uid}:${attemptId}:${index}`, null).catch(() => {})))

const band = value => Number.isFinite(value) ? value.toFixed(1) : ''
// One line for lists: a score, or what is known about a Writing or Speaking.
export function describeResult(type, result) {
  if (!result) return ''
  if (type === 'speaking') return `${result.answered} of ${result.total} answers recorded`
  if (!EXAMS[type].unscored) return `${result.correct} / ${result.total} correct`
  const words = (result.task1Words || 0) + (result.task2Words || 0)
  return `${words} ${words === 1 ? 'word' : 'words'}${band(result.band) && ` · Estimated band ${band(result.band)}`}`
}

export function examProblem(error, type) {
  const code = String(error?.code || error || '').replace('functions/', '')
  if (code === 'permission-denied') return `This ${EXAMS[type].label} is not available for your account.`
  if (code === 'unauthenticated') return 'Your session ended. Please sign in again.'
  if (code === 'failed-precondition') return `This ${EXAMS[type].label} cannot be started right now.`
  if (code === 'invalid-argument' && type === 'writing') return 'Your latest change could not be accepted. Shorten your text.'
  if (code === 'invalid-argument') return type === 'reading'
    ? 'Your latest change could not be accepted. Shorten your note or remove some highlights.'
    : 'Your latest change could not be accepted. Shorten your note or your last answer.'
  return 'Check your connection and try again.'
}
