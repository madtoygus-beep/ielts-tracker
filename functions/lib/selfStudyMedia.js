'use strict'

// Rules for the private media copies. The library import writes them; an exam
// start and every learner request check them again.
const { getStorage } = require('firebase-admin/storage')
const STORAGE_BUCKET = 'maxima-tracker.firebasestorage.app'
const MEDIA_LIMITS = Object.freeze({ audio: 30 * 1024 * 1024, map: 8 * 1024 * 1024 })
const PRIVATE_COPY = Object.freeze({ importedForSelfStudy: 'true' })
const mediaTypeAllowed = (asset, mime) => asset === 'audio'
  ? mime.startsWith('audio/')
  : ['image/jpeg', 'image/png', 'image/webp'].includes(mime)

// null when the copy is missing or is not a private, playable file.
async function privateCopy({ asset, path }) {
  const file = getStorage().bucket(STORAGE_BUCKET).file(path)
  let meta
  try { [meta] = await file.getMetadata() } catch (error) {
    if (Number(error?.code) === 404) return null
    throw error
  }
  const size = Number(meta.size), mime = String(meta.contentType || '')
  // A download token would open the file to anyone who has the link.
  return mediaTypeAllowed(asset, mime) && Number.isSafeInteger(size) && size > 0 && size <= MEDIA_LIMITS[asset] &&
    meta.metadata?.importedForSelfStudy === 'true' && !meta.metadata.firebaseStorageDownloadTokens
    ? { file, size, mime, md5Hash: meta.md5Hash } : null
}

module.exports = { STORAGE_BUCKET, MEDIA_LIMITS, PRIVATE_COPY, mediaTypeAllowed, privateCopy }
