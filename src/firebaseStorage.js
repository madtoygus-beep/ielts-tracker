import { getDownloadURL, getStorage, ref } from 'firebase/storage'
import { app } from './firebaseCore'

export const storage = getStorage(app)
export const getSchoolLogoUrl = path => getDownloadURL(ref(storage, path))
