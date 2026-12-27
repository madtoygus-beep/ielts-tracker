import { doc, getDoc, getFirestore } from 'firebase/firestore'
import { app } from './firebaseCore'

export const db = getFirestore(app)
export const readAccountProfile = uid => getDoc(doc(db, 'users', uid))
