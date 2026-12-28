'use strict'

const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { getFirestore } = require('firebase-admin/firestore')
const { idOf, validIndividual } = require('./selfStudyAccess')
const { listeningAssets, selfStudyMediaPath } = require('./selfStudyContent')
const { CHUNK_SIZE } = require('./p0bPrivateListeningMedia')
const { MEDIA_LIMITS, privateCopy } = require('./selfStudyMedia')

exports.selfStudyListening = require('./selfStudyExam').createSelfStudyExam('listening')

const FIELDS = new Set(['attemptId', 'asset', 'questionId', 'offset'])
const fail = (code, message) => { throw new HttpsError(code, message) }
const denied = () => fail('permission-denied', 'This recording is unavailable for this account.')
const invalid = () => fail('invalid-argument', 'Invalid media request.')

// One recording or map of the caller's own attempt, in the same chunks as the
// school player. Every chunk is authorized again. The browser never sends or
// receives a file path, and no link that works without this check is created.
exports.selfStudyListeningMedia = onCall({ invoker: 'public', maxInstances: 10, memory: '512MiB' }, async request => {
  const now = Date.now()
  const uid = request.auth?.uid
  if (!uid) fail('unauthenticated', 'Please sign in.')
  const data = request.data
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some(key => !FIELDS.has(key))) invalid()
  const { asset, questionId = '', offset = 0 } = data
  if (!Object.hasOwn(MEDIA_LIMITS, asset) || typeof questionId !== 'string' || (asset === 'map') !== Boolean(questionId) ||
      !Number.isSafeInteger(offset) || offset < 0 || offset % CHUNK_SIZE !== 0) invalid()
  const attemptId = idOf(data.attemptId, 'attempt ID')

  const db = getFirestore()
  const [user, attempt] = await db.getAll(db.doc('users/' + uid), db.doc('selfStudyAttempts/' + attemptId))
  const state = attempt.data()
  if (!validIndividual(user.data()) || state?.userId !== uid || state.schemaVersion !== 3 || state.contentType !== 'listening') denied()
  // The recording belongs to the exam. Maps stay visible in the learner's review.
  const running = state.status === 'active' && now < state.deadlineMs
  if (!running && !(asset === 'map' && ['active', 'submitted'].includes(state.status))) denied()

  const pinned = (await db.doc('selfStudyReadingSources/' + attemptId).get()).data()
  if (pinned?.userId !== uid || !pinned.source) denied()
  const path = listeningAssets(pinned.source)
    .find(item => item.asset === asset && String(item.questionId ?? '') === questionId)?.path
  if (!selfStudyMediaPath(path, asset, state.masterContentId)) denied()

  const copy = await privateCopy({ asset, path })
  if (!copy) fail('failed-precondition', 'The stored media is missing or failed its integrity check.')
  const { file, size, mime } = copy
  if (offset >= size) invalid()
  const end = Math.min(offset + CHUNK_SIZE, size) - 1
  const [bytes] = await file.download({ start: offset, end })
  if (!Buffer.isBuffer(bytes) || bytes.length !== end - offset + 1) fail('internal', 'The media chunk was incomplete.')
  return {
    attemptId, asset, mime, totalBytes: size, offset, chunkBytes: bytes.length, chunkSize: CHUNK_SIZE,
    base64: bytes.toString('base64')
  }
})
