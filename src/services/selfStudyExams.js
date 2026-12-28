import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebaseCore'

const connect = name => {
  const call = httpsCallable(functions, name, { timeout: 30000 })
  return async data => (await call(data)).data
}

// The modules an individual learner can take. All of them follow the same rules.
export const EXAMS = {
  reading: { label: 'Reading', request: connect('selfStudyReading') },
  listening: { label: 'Listening', request: connect('selfStudyListening') },
  vocabulary: { label: 'Vocabulary', request: connect('selfStudyVocabulary') }
}
export const EXAM_TYPES = Object.keys(EXAMS)

export function examProblem(error, type) {
  const code = String(error?.code || error || '').replace('functions/', '')
  if (code === 'permission-denied') return `This ${EXAMS[type].label} is not available for your account.`
  if (code === 'unauthenticated') return 'Your session ended. Please sign in again.'
  if (code === 'failed-precondition') return `This ${EXAMS[type].label} cannot be started right now.`
  if (code === 'invalid-argument') return type === 'reading'
    ? 'Your latest change could not be accepted. Shorten your note or remove some highlights.'
    : 'Your latest change could not be accepted. Shorten your note or your last answer.'
  return 'Check your connection and try again.'
}
