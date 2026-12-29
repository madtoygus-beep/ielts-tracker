'use strict'
// Individual Speaking on the real callable handlers. Synthetic accounts and
// generated tones in a demo project: no microphone, no AI and no other network.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const path = require('node:path')
const { entitlementId } = require('../functions/lib/selfStudyAccess')
const deps = createRequire(path.resolve(__dirname, '../functions/package.json'))
const projectId = 'demo-maxima-b9-speaking', schoolId = 'maxima'
const denied = { code: 'permission-denied' }, refused = { code: 'failed-precondition' }, invalid = { code: 'invalid-argument' }
const config = { enabled: true, questions: [
  { id: 'q1', part: 1, text: 'What do you enjoy?', seconds: 20 },
  { id: 'q2', part: 2, text: 'Describe a place.', seconds: 120 },
  { id: 'q3', part: 3, text: 'Why do people travel?', seconds: 40 }
] }
const mock = (extra = {}) => ({ title: 'Shared mock', mockType: 'full_mock', readingIds: ['r'], speakingConfig: config, schoolId,
  visibility: 'school', createdBy: 'teacher', teacherId: 'teacher', assignedTo: ['pupil'], ...extra })
// A tone, or silence, in the only format the server accepts.
function wav(seconds, seed = 1) {
  const data = Buffer.alloc(Math.round(seconds * 16000) * 2)
  for (let i = 0; seed && i < data.length; i += 2) data.writeInt16LE(Math.round(6000 * Math.sin(i * seed / 40)), i)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(16000, 24); head.writeUInt32LE(32000, 28)
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data]).toString('base64')
}

let api, db, bucket, masterId, ahead = 0
const realNow = Date.now, realFetch = globalThis.fetch, outside = []
const wait = seconds => { ahead += seconds * 1000 }
const call = (name, uid, data) => api[name].run({ auth: uid ? { uid, token: {} } : null, data })
const TAB = 'browser-1-unique-session', PHONE = 'browser-2-unique-session'
// What the page adds by itself: which tab it is and the hand-over it has seen.
const holder = { open: ['writerId'], finish: ['writerId'], begin: ['writerId', 'writerEpoch'], answer: ['writerId', 'writerEpoch'], takeover: ['writerId', 'writerEpoch'] }
const speak = (uid, action, data = {}) => call('selfStudySpeaking', uid,
  { action, ...Object.fromEntries((holder[action] || []).map(key => [key, { writerId: TAB, writerEpoch: 1 }[key]])), ...data })
const open = (uid, extra = {}) => speak(uid, 'start', { masterId, packageId: 'p', writerId: TAB, generation: 0, ...extra })
const stored = async id => (await db.doc('selfStudyAttempts/' + id).get()).data()
const files = async uid => (await bucket.getFiles({ prefix: `speaking-private/__individual__/${uid}/` }))[0].map(file => file.name)
const pilot = (value = { enabled: true, masterIds: [masterId] }) => db.doc('selfStudySettings/speakingPilot').set(value)
async function learner(uid) {
  await db.doc('users/' + uid).set({ role: 'student', status: 'approved', schoolId: '__individual__', accountType: 'individual', name: uid, email: uid + '@example.com' })
  await db.doc('selfStudyEntitlements/' + entitlementId(uid, 'p')).set({ schemaVersion: 1, userId: uid, packageId: 'p', source: 'admin_grant', status: 'active' })
}
const remove = uid => call('permanentlyDeleteManagedUser', 'admin', { userId: uid, confirmPermanentDelete: true, confirmEmail: uid + '@example.com' })
// Lets something else happen between storing a recording and committing its answer.
async function during(action, run) {
  const real = db.runTransaction
  let happened = false
  db.runTransaction = async function (...args) {
    db.runTransaction = real
    await action()
    happened = true
    return real.apply(db, args)
  }
  try { await run() } finally { db.runTransaction = real }
  assert.equal(happened, true)
}
async function started(uid) { await learner(uid); return (await open(uid)).attemptId }
// Waits through the prompt and any preparation, records, and finishes early.
async function answered(uid, attemptId, index, seconds, extra = {}) {
  const current = await speak(uid, 'begin', { attemptId })
  wait((current.recordAt - current.startedAt) / 1000 + seconds)
  return speak(uid, 'answer', { attemptId, index, audio: wav(seconds, index + 1), interrupted: false, finishEarly: true, ...extra })
}
async function whole(uid) {
  const attemptId = await started(uid)
  await answered(uid, attemptId, 0, 5)
  await answered(uid, attemptId, 1, 61)
  return answered(uid, attemptId, 2, 6)
}

before(async () => {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8081', 'Run via npm test')
  assert.equal(process.env.FIREBASE_STORAGE_EMULATOR_HOST, '127.0.0.1:9217', 'Run via npm test')
  process.env.GCLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT = projectId
  process.env.FIREBASE_CONFIG = JSON.stringify({ projectId, storageBucket: 'maxima-tracker.firebasestorage.app' })
  globalThis.fetch = (url, options) => {
    if (!String(url).startsWith('http://127.0.0.1')) { outside.push(String(url)); throw new Error('No outside requests.') }
    return realFetch(url, options)
  }
  api = require('../functions/index.js')
  db = deps('firebase-admin/firestore').getFirestore()
  bucket = deps('firebase-admin/storage').getStorage().bucket('maxima-tracker.firebasestorage.app')
  assert.equal(deps('firebase-admin/app').getApp().options.projectId, projectId)
  Object.assign(deps('firebase-admin/auth').getAuth(), { deleteUser: async () => {}, getUser: async uid => ({ uid, email: uid + '@example.com' }) })
  await realFetch(`http://127.0.0.1:8081/emulator/v1/projects/${projectId}/databases/(default)/documents`, { method: 'DELETE' })
  await bucket.deleteFiles({ prefix: 'speaking-private/__individual__/' })
  await db.doc('schools/' + schoolId).set({ status: 'active' })
  await db.doc('users/admin').set({ role: 'admin', status: 'approved', schoolId })
  await db.doc('users/teacher').set({ role: 'teacher', status: 'approved', schoolId })
  await db.doc('users/pupil').set({ role: 'student', status: 'approved', schoolId, accountType: 'institution', teacherId: 'teacher' })
  await db.doc('users/manager').set({ role: 'selfStudyManager', status: 'approved', accountType: 'platform', schoolId: '__platform__', scope: 'selfStudy' })
  await db.doc('mockTests/shared').set(mock())
  await db.doc('mockTests/private').set(mock({ visibility: 'private' }))
  await db.doc('mockTests/silent').set(mock({ speakingConfig: { enabled: false, questions: [] } }))
  await db.doc('speakingTasks/own').set({ title: 'Private set', schoolId, teacherId: 'teacher', mode: 'mock', config, assignedTo: [] })
  masterId = (await call('importMaximaToMasterContent', 'manager', { contentType: 'speaking', sourceContentId: 'shared' })).masterId
  await db.doc('selfStudyPackages/p').set({ schemaVersion: 1, status: 'active', accessType: 'free', priceMinor: 0, contentIds: [masterId] })
  await pilot()
  Date.now = () => realNow() + ahead
})
after(async () => {
  Date.now = realNow
  globalThis.fetch = realFetch
  if (db) await deps('firebase-admin/app').deleteApp(deps('firebase-admin/app').getApp())
})

test('B9: only the Speaking section of a shared Mock can be copied, without school identities', async () => {
  const { items } = await call('listMaximaSourceContent', 'manager', { contentType: 'speaking' })
  assert.deepEqual(items.map(item => [item.id, item.blocks]), [['shared', 3]])
  await assert.rejects(call('importMaximaToMasterContent', 'manager', { contentType: 'speaking', sourceContentId: 'private' }), denied)
  await assert.rejects(call('importMaximaToMasterContent', 'manager', { contentType: 'speaking', sourceContentId: 'silent' }), refused)
  await assert.rejects(call('importMaximaToMasterContent', 'manager', { contentType: 'speaking', sourceContentId: 'own' }), { code: 'not-found' })
  const master = (await db.doc('masterContent/' + masterId).get()).data()
  assert.deepEqual([master.contentType, master.sourceCollection, master.blockCount, Object.keys(master.content).sort()],
    ['speaking', 'mockTests', 3, ['speakingConfig', 'title']])
  assert.doesNotMatch(JSON.stringify(master.content), /teacher|pupil/)
  const { preview } = await call('getSelfStudyMasterPreview', 'manager', { masterId })
  assert.deepEqual(preview.questions.map(q => q.type), ['Part 1', 'Part 2', 'Part 3'])
})

test('B9: closed without its own pilot, a grant and an individual account; looking spends nothing', async () => {
  await learner('gate')
  await pilot({ enabled: false, masterIds: [masterId] })
  await assert.rejects(open('gate'), refused)
  assert.deepEqual((await speak('gate', 'list')).available, [])
  await pilot()
  for (const uid of ['pupil', 'teacher', 'manager', 'admin']) await assert.rejects(open(uid), denied, uid)
  await assert.rejects(speak(null, 'list'), { code: 'unauthenticated' })
  const [item] = (await speak('gate', 'list')).available
  assert.equal(item.durationMs, 5 * 60000) // 24 s of prompts, 60 s of preparation and 180 s of speaking.
  assert.equal((await speak('gate', 'prepare', { masterId, packageId: 'p' })).status, 'ready')
  assert.deepEqual((await speak('gate', 'list')).attempts, [])
  await db.doc('masterContent/' + masterId).update({ 'content.speakingConfig.questions': config.questions.slice(0, 2) })
  try { await assert.rejects(open('gate'), refused) } finally { await db.doc('masterContent/' + masterId).update({ 'content.speakingConfig': config }) }
  assert.equal((await speak('gate', 'list')).available.length, 1)
  await db.doc('selfStudyEntitlements/' + entitlementId('gate', 'p')).delete()
  await assert.rejects(open('gate'), denied)
})

test('B9: a whole Speaking is recorded, submitted once and can be heard only by its learner', async () => {
  const done = await whole('voice')
  assert.deepEqual([done.status, done.nextIndex, done.answers.map(a => a.duration)], ['submitted', 3, [5, 61, 6]])
  assert.doesNotMatch(JSON.stringify(done), /speaking-private|storagePath|sha256/)
  assert.equal((await speak('voice', 'finish', { attemptId: done.id })).status, 'submitted')
  assert.equal((await open('voice')).attemptId, done.id) // One use: the same attempt, not a second one.
  assert.deepEqual((await speak('voice', 'list')).attempts[0].result, { answered: 3, total: 3 })

  const { audio, mimeType } = await speak('voice', 'audio', { attemptId: done.id, questionId: 'q2' })
  assert.deepEqual([audio, mimeType], [wav(61, 2), 'audio/wav'])
  await learner('stranger')
  for (const uid of ['stranger', 'pupil', 'teacher', 'manager', 'admin']) {
    await assert.rejects(speak(uid, 'audio', { attemptId: done.id, questionId: 'q2' }), denied, uid)
    await assert.rejects(speak(uid, 'open', { attemptId: done.id }), denied, uid)
  }
  await assert.rejects(speak('voice', 'audio', { attemptId: done.id, questionId: '../q2' }), { code: 'not-found' })
  const names = await files('voice')
  assert.equal(names.length, 3)
  const [meta] = await bucket.file(names[0]).getMetadata()
  assert.equal(meta.cacheControl, 'private, no-store')
  // Neither a stored link nor a download token exists for a recording.
  assert.equal(Object.values((await stored(done.id)).answers[0]).some(value => /https?:/.test(String(value))), false)
  const row = (await speak('manager', 'attempts')).attempts.find(a => a.attemptId === done.id)
  assert.deepEqual([row.result, row.deadlineMs], [{ answered: 3, total: 3 }, null])
  assert.doesNotMatch(JSON.stringify(row), /speaking-private|What do you/)
})

test('B9: closing and opening the page keeps saved answers and never adds time', async () => {
  const attemptId = await started('return')
  const current = await speak('return', 'begin', { attemptId })
  wait(10)
  const again = await speak('return', 'begin', { attemptId })
  assert.deepEqual([again.startedAt, again.deadline], [current.startedAt, current.deadline])
  assert.equal((await speak('return', 'open', { attemptId })).current.deadline, current.deadline)
  wait(8)
  const sent = { attemptId, index: 0, audio: wav(8), interrupted: true, finishEarly: true }
  const saved = await speak('return', 'answer', sent)
  assert.deepEqual([saved.nextIndex, saved.answers[0].interrupted], [1, true])
  // The reply was lost, so the page sends the same answer again.
  assert.equal((await speak('return', 'answer', sent)).nextIndex, 1)
  await assert.rejects(speak('return', 'answer', { ...sent, audio: wav(8, 9) }), refused) // Locked.
  assert.equal((await files('return')).length, 1)

  // Away for days during the cue card: the question is over, the exam is not.
  const second = await speak('return', 'begin', { attemptId })
  wait(3 * 86400)
  assert.deepEqual([(await speak('return', 'list')).attempts[0].status, (await speak('return', 'open', { attemptId })).status], ['active', 'recording'])
  assert.equal((await speak('return', 'begin', { attemptId })).deadline, second.deadline)
  assert.equal((await speak('return', 'answer', { attemptId, index: 1, audio: '', interrupted: true, finishEarly: false })).nextIndex, 2)
  const done = await answered('return', attemptId, 2, 4)
  assert.deepEqual((await stored(done.id)).result, { answered: 2, total: 3 })
  await assert.rejects(speak('return', 'audio', { attemptId, questionId: 'q2' }), { code: 'not-found' })
})

test('B9: the server decides how long an answer takes and what it accepts', async () => {
  const attemptId = await started('rules')
  const base = { attemptId, index: 0, interrupted: false, finishEarly: true }
  await assert.rejects(speak('rules', 'answer', { ...base, audio: wav(2) }), refused) // Not begun.
  const first = await speak('rules', 'begin', { attemptId })
  await assert.rejects(speak('rules', 'answer', { ...base, audio: wav(2) }), refused) // Longer than the time that passed.
  wait(8 + 5)
  await assert.rejects(speak('rules', 'answer', { ...base, audio: wav(5), finishEarly: false }), refused)
  await assert.rejects(speak('rules', 'answer', { ...base, audio: '' }), refused)
  await assert.rejects(speak('rules', 'answer', { ...base, audio: wav(24) }), invalid)
  await assert.rejects(speak('rules', 'answer', { ...base, audio: Buffer.from('not audio').toString('base64') }), invalid)
  for (const bad of [{ index: 1 }, { index: -1 }, { index: 9 }, { path: 'x' }]) {
    await assert.rejects(speak('rules', 'answer', { ...base, audio: wav(5), ...bad }), error => ['invalid-argument', 'failed-precondition'].includes(error.code))
  }
  await assert.rejects(speak('rules', 'finish', { attemptId }), refused)
  await assert.rejects(speak('rules', 'evaluate', { attemptId }), invalid)
  await assert.rejects(speak('rules', 'save', { attemptId, draft: {} }), invalid)
  await assert.rejects(speak('rules', 'audio', { attemptId, questionId: 'q1' }), denied) // Not submitted yet.
  assert.deepEqual(await files('rules'), []) // Nothing refused was stored.
  wait((first.deadline - Date.now()) / 1000)
  await speak('rules', 'answer', { ...base, audio: wav(20), finishEarly: false })
  const cue = await speak('rules', 'begin', { attemptId })
  assert.equal(cue.recordAt - cue.startedAt, 68000)
  wait(68 + 40)
  await assert.rejects(speak('rules', 'answer', { ...base, index: 1, audio: wav(40) }), refused) // One minute is the least.
})

test('B9: two pages answering at once save one recording and one answer', async () => {
  const attemptId = await started('twice')
  await speak('twice', 'begin', { attemptId })
  wait(8 + 6)
  const send = seed => speak('twice', 'answer', { attemptId, index: 0, audio: wav(5, seed), interrupted: false, finishEarly: true })
  const results = await Promise.allSettled([send(1), send(2)])
  assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected'])
  const { answers, nextIndex } = await stored(attemptId)
  assert.deepEqual([answers.length, nextIndex, await files('twice')], [1, 1, [answers[0].storagePath]])
  // The losing page sends its different recording again: refused, and the saved voice stays.
  const winner = results.findIndex(r => r.status === 'fulfilled') + 1
  await assert.rejects(send(3 - winner), { ...refused, message: /already saved/ })
  const [bytes] = await bucket.file(answers[0].storagePath).download()
  assert.equal(bytes.toString('base64'), wav(5, winner))
  assert.equal((await files('twice')).length, 1)
})

const moved = { ...refused, details: { reason: 'changed' } }
test('B9.1: one tab answers at a time, and a second device continues without extra time', async () => {
  const attemptId = await started('moving')
  const current = await speak('moving', 'begin', { attemptId })
  const phone = { attemptId, writerId: PHONE }
  const looking = await speak('moving', 'open', phone)
  assert.deepEqual([looking.canWrite, looking.writerEpoch, looking.current.deadline], [false, 1, current.deadline])
  assert.equal((await speak('moving', 'open', { attemptId })).canWrite, true) // Looking takes nothing away.
  wait(8 + 6)
  const said = { index: 0, audio: wav(5), interrupted: false, finishEarly: true }
  await assert.rejects(speak('moving', 'begin', phone), moved)
  await assert.rejects(speak('moving', 'answer', { ...phone, ...said }), moved)
  await assert.rejects(speak('moving', 'takeover', phone), moved) // Not confirmed.
  await assert.rejects(speak('moving', 'takeover', { ...phone, confirm: true, writerEpoch: 9 }), moved)
  await learner('other')
  await assert.rejects(speak('other', 'takeover', { ...phone, confirm: true }), denied)
  for (const writerId of ['short', '', null, 7]) await assert.rejects(speak('moving', 'open', { attemptId, writerId }), invalid)
  assert.deepEqual(await files('moving'), [])

  const taken = await speak('moving', 'takeover', { ...phone, confirm: true })
  assert.deepEqual([taken.canWrite, taken.writerEpoch, taken.current.deadline], [true, 2, current.deadline])
  assert.equal((await speak('moving', 'takeover', { ...phone, confirm: true })).writerEpoch, 2) // Its reply was lost.
  await assert.rejects(speak('moving', 'answer', { attemptId, ...said }), moved)
  assert.deepEqual(await files('moving'), [])
  // Back on the first device in time: its kept recording is still accepted, once.
  const back = await speak('moving', 'takeover', { attemptId, writerEpoch: 2, confirm: true })
  await assert.rejects(speak('moving', 'answer', { attemptId, ...said }), moved) // Sent before the two moves.
  const saved = await speak('moving', 'answer', { attemptId, ...said, writerEpoch: back.writerEpoch })
  assert.deepEqual([saved.nextIndex, saved.canWrite], [1, true])
  assert.equal((await files('moving')).length, 1)
  const [row] = (await speak('moving', 'list')).attempts
  assert.deepEqual([row.status, row.progress], ['active', { done: 1, total: 3 }])
  assert.deepEqual((await speak('manager', 'attempts')).attempts.find(a => a.attemptId === attemptId).progress, { done: 1, total: 3 })
})

test('B9.1: moving the exam while a recording is being sent refuses it and leaves no file', async () => {
  const attemptId = await started('crossing')
  await speak('crossing', 'begin', { attemptId })
  wait(8 + 6)
  const said = { attemptId, index: 0, audio: wav(5), interrupted: false, finishEarly: true }
  await during(async () => {
    assert.equal((await files('crossing')).length, 1)
    await speak('crossing', 'takeover', { attemptId, writerId: PHONE, confirm: true })
  }, () => assert.rejects(speak('crossing', 'answer', said), moved))
  assert.deepEqual([await files('crossing'), (await stored(attemptId)).nextIndex], [[], 0])
  const answeredThere = await speak('crossing', 'answer', { ...said, writerId: PHONE, writerEpoch: 2 })
  assert.equal(answeredThere.nextIndex, 1)
  // The first device learns that this very recording was saved, and may not go on.
  const replay = await speak('crossing', 'answer', said)
  assert.deepEqual([replay.nextIndex, replay.canWrite], [1, false])
  await assert.rejects(speak('crossing', 'begin', { attemptId }), moved)
  // Returned: every device is told, and nobody can take it over again.
  await speak('manager', 'refund', { attemptId, reason: 'connection fault' })
  await assert.rejects(speak('crossing', 'begin', { attemptId, writerId: PHONE, writerEpoch: 2 }), moved)
  assert.equal((await speak('crossing', 'takeover', { attemptId, writerEpoch: 2, confirm: true })).status, 'refunded')
})

test('B9.1: an attempt started before tabs were named can still be continued', async () => {
  const attemptId = await started('earlier')
  const { FieldValue } = deps('firebase-admin/firestore')
  await db.doc('selfStudyAttempts/' + attemptId).update({ writerId: FieldValue.delete(), writerEpoch: FieldValue.delete(), questionCount: FieldValue.delete() })
  const view = await speak('earlier', 'open', { attemptId })
  assert.deepEqual([view.canWrite, view.writerEpoch], [false, 0])
  assert.equal((await speak('earlier', 'list')).attempts[0].progress, undefined)
  assert.equal((await speak('earlier', 'takeover', { attemptId, writerEpoch: 0, confirm: true })).canWrite, true)
  assert.equal((await answered('earlier', attemptId, 0, 5)).nextIndex, 1)
})

test('B9: a technical return closes the attempt and gives one new use', async () => {
  const attemptId = await started('refund')
  await speak('refund', 'begin', { attemptId })
  await assert.rejects(speak('refund', 'refund', { attemptId, reason: 'mine' }), denied)
  await speak('manager', 'refund', { attemptId, reason: 'microphone fault' })
  assert.deepEqual(Object.keys(await speak('refund', 'open', { attemptId })).sort(), ['id', 'mode', 'nextIndex', 'serverNow', 'startedAt', 'status', 'title'])
  await assert.rejects(speak('refund', 'begin', { attemptId }), { ...refused, message: /given back/ })
  wait(20)
  await assert.rejects(speak('refund', 'answer', { attemptId, index: 0, audio: wav(5), finishEarly: true }), { ...refused, message: /given back/ })
  await assert.rejects(speak('refund', 'audio', { attemptId, questionId: 'q1' }), denied)
  const again = (await open('refund', { generation: 1 })).attemptId
  assert.notEqual(again, attemptId)

  // Returned while a recording is being sent: the file that has just arrived is removed.
  await answered('refund', again, 0, 5)
  await speak('refund', 'begin', { attemptId: again })
  wait(68 + 61)
  await during(async () => {
    assert.equal((await files('refund')).length, 2)
    await speak('manager', 'refund', { attemptId: again, reason: 'connection fault' })
  }, () => assert.rejects(speak('refund', 'answer', { attemptId: again, index: 1, audio: wav(61), finishEarly: true }), { ...refused, message: /given back/ }))
  // The answer saved before stays with the closed attempt, and nobody can hear it.
  const { answers } = await stored(again)
  assert.deepEqual(await files('refund'), [answers[0].storagePath])
  for (const uid of ['refund', 'manager', 'admin']) await assert.rejects(speak(uid, 'audio', { attemptId: again, questionId: 'q1' }), denied, uid)
  const third = (await open('refund', { generation: 2 })).attemptId
  assert.deepEqual((await speak('refund', 'open', { attemptId: third })).answers, [])
  // Deleting the account also clears what a returned attempt kept.
  await remove('refund')
  assert.deepEqual(await files('refund'), [])
})

test('B9: deleting the account removes its recordings, and an upload in progress leaves none', async () => {
  const { id } = await whole('leaving')
  await whole('staying')
  const school = bucket.file('speaking-private/maxima/pupil/attempt/q1-a.wav')
  await school.save('invented')
  assert.equal((await call('getManagedUserDeletionPreview', 'admin', { userId: 'leaving' })).storageObjects, 3)
  // A school upload under the same ID still stops the deletion.
  const linked = bucket.file('materials/leaving/note.txt')
  await linked.save('invented')
  await assert.rejects(remove('leaving'), { ...refused, message: /linked to school records/ })
  assert.equal((await files('leaving')).length, 3)
  await linked.delete()
  assert.equal((await remove('leaving')).deletedStorageObjects, 3)
  assert.deepEqual([await files('leaving'), (await db.doc('selfStudyAttempts/' + id).get()).exists], [[], false])
  assert.deepEqual([(await files('staying')).length, (await school.exists())[0]], [3, true])
  await school.delete()

  // The whole deletion runs after a recording was stored and before it is committed,
  // and once more with only its lock in place.
  for (const [uid, action] of [['racing', () => remove('racing')], ['locked', () => db.doc('users/locked').update({ permanentDeleteInProgress: true })]]) {
    const attemptId = await started(uid)
    await speak(uid, 'begin', { attemptId })
    wait(14)
    await during(async () => {
      assert.equal((await files(uid)).length, 1)
      await action()
    }, () => assert.rejects(speak(uid, 'answer', { attemptId, index: 0, audio: wav(5), finishEarly: true }), denied))
    assert.deepEqual(await files(uid), [], uid)
  }
  assert.equal((await db.doc('users/racing').get()).exists, false)
})

test('B9: nothing reached the school records, the AI or any outside address', async () => {
  for (const name of ['speakingAttempts', 'speakingAttemptUsage', 'speakingAttemptControls', 'speakingAiUsage', 'mockSubmissions', 'scores']) {
    assert.equal((await db.collection(name).get()).size, 0, name)
  }
  assert.deepEqual((await db.doc('mockTests/shared').get()).data(), mock())
  // The school's own Speaking refuses an individual learner and this attempt.
  await learner('outsider')
  await assert.rejects(call('speakingWorkspace', 'outsider', { op: 'list' }))
  assert.deepEqual(outside, [])
})
