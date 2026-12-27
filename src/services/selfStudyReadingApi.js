import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebaseCore'

const call = httpsCallable(functions, 'selfStudyReading', { timeout: 30000 })
export const selfStudyReading = async data => (await call(data)).data

export function readingProblem(error) {
  const code = String(error?.code || error || '').replace('functions/', '')
  if (code === 'permission-denied') return 'This Reading is not available for your account.'
  if (code === 'unauthenticated') return 'Your session ended. Please sign in again.'
  if (code === 'failed-precondition') return 'This Reading cannot be started right now.'
  if (code === 'invalid-argument') return 'Your latest change could not be accepted. Shorten your note or remove some highlights.'
  return 'Check your connection and try again.'
}
