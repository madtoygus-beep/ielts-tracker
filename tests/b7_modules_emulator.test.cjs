'use strict'
// Individual Listening and Vocabulary on the real callable handlers, rules and a
// storage emulator. Synthetic content and accounts in a demo project only.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing')
const { ref: storageRef, getBytes, uploadBytes } = require('firebase/storage')
const { sanitizeListening, sanitizeVocabulary, getMatchingLetter } = require('../functions/lib/grading')
const { entitlementId } = require('../functions/lib/selfStudyAccess')
const deps = createRequire(path.resolve(__dirname, '../functions/package.json'))
const projectId = 'demo-maxima-b7-modules'
const BUCKET = 'maxima-tracker.firebasestorage.app', VAULT = 'maxima-tracker-private-listening-demo01'
const schoolId = 'maxima', school = 'school-learner'
const denied = { code: 'permission-denied' }, refused = { code: 'failed-precondition' }, invalid = { code: 'invalid-argument' }
const first = 'browser-1-unique-session', second = 'browser-2-unique-session'

const typed = (answer, more) => ({ type: 'blank', answer, ...more })
const listening = () => ({
  title: 'Harbour tour', module: 'listening', contentType: 'full_listening', timeLimit: 25, instructions: 'Listen once.',
  schoolId, visibility: 'school', createdBy: 'teacher', teacherId: 'teacher', assignedTo: ['someone'],
  audioFileName: 'harbour-secret-name.mp3', audioUrl: '',
  parts: [
    { id: 'p1', title: 'Part 1', questions: [
      { id: 'one', type: 'mcq', mode: 'single', question: 'Where?', options: ['a', 'b'], answer: 'B' },
      { id: 'two', type: 'mcq', mode: 'multi', question: 'Which?', options: ['a', 'b', 'c'], answers: ['A', 'C'] },
      { id: 'tf', type: 'tfng', question: 'True?', answer: 'Not Given' },
      { id: 'gap', type: 'fitb', question: 'Say', answer: 'ferry', acceptedAnswers: 'the ferry', maxWords: 2 }
    ] },
    { id: 'p2', title: 'Part 2', questions: [
      { id: 'match', type: 'matching', options: ['x', 'y'], matchingItems: [{ id: 'm1', prompt: 'P', answer: 'B' }] },
      { id: 'map', type: 'map', mapImage: '', mapLocations: [{ id: 'l1', label: 'A' }, { id: 'l2', label: 'B' }],
        mapItems: [{ id: 'i1', prompt: 'Cafe', answer: 'A' }] },
      { id: 'comp', type: 'listeningCompletion', completionMode: 'type', sections: [{ id: 's', parts: [{ id: 't', type: 'text', text: 'x' }, { id: 'b', ...typed('seven') }] }] },
      { id: 'pick', type: 'listeningCompletion', completionMode: 'choose', options: ['x', 'y'], sections: [{ id: 's', parts: [{ id: 'b', ...typed('B') }] }] },
      { id: 'table', type: 'table', columns: ['c'], rows: [{ id: 'r', cells: [{ type: 'text', text: 'x' }, typed('pier')] }] },
      { id: 'note', type: 'note', columns: ['c'], rows: [{ id: 'r', cells: [typed('rope')] }] }
    ] }
  ], questions: []
})
const heard = { one: 'B', two: ['A', 'C'], tf: 'Not Given', gap: 'Ferry', match_m1: 'B', map_i1: 'A', comp_s_b: '7', pick_s_b: 'B', table_r_1: 'PİER', note_r_0: 'rope' }
const vocabulary = () => ({
  title: 'Sea words', module: 'vocabulary', contentType: 'vocabulary', timeLimit: 15, matchingShuffle: true, instructions: 'Read.',
  schoolId, visibility: 'school', createdBy: 'teacher', teacherId: 'teacher', assignedTo: ['someone'],
  questions: [
    { id: 'pick', type: 'mcq', question: 'Q', options: ['a', 'b'], answer: 'B' },
    ...['boat', 'dock', 'wave'].map(word => ({ id: word, type: 'match_definition', word, definition: 'meaning of ' + word })),
    { id: 'bank', type: 'word_bank', groupId: 'g', wordBank: 'ılık, sail', sentence: 'The water is ____', answerText: 'ılık' },
    { id: 'form', type: 'grammar_form', sentence: 'He ____', baseWord: 'swim', answerText: 'swam', acceptedAnswers: 'did swim' }
  ]
})
// Letters depend on the shuffled list each learner gets.
const wordAnswers = safe => ({ pick: 'B', bank: ' ılık ', form: 'did swim',
  ...Object.fromEntries(['boat', 'dock', 'wave'].map(word => [word, getMatchingLetter(safe.matchingDefinitions.indexOf('meaning of ' + word))])) })

let env, api, db, bucket, vault
const files = {}, masters = {}
const call = (name, uid, data) => api[name].run({ auth: uid ? { uid, token: {} } : null, data })
const exam = (type, uid, action, data = {}) => call(type === 'listening' ? 'selfStudyListening' : 'selfStudyVocabulary', uid,
  { masterId: masters[type], packageId: 'p', writerId: first, generation: 0, action, ...data })
const media = (uid, attemptId, data = {}) => call('selfStudyListeningMedia', uid, { attemptId, asset: 'audio', ...data })
const fields = s => ({ attemptId: s.attemptId, revision: s.revision, writerEpoch: s.writerEpoch })
const draft = answers => ({ answers, studentNote: 'mine', flaggedQuestions: [], highlights: [] })
const pilot = (type, enabled, masterIds = [masters[type]]) => db.doc(`selfStudySettings/${type}Pilot`).set({ enabled, masterIds })
const importContent = (contentType, sourceContentId) => call('importMaximaToMasterContent', 'manager', { contentType, sourceContentId })
const owned = async (name, uid) => (await db.collection(name).where('userId', '==', uid).get()).size
async function learner(uid) {
  await db.doc('users/' + uid).set({ role: 'student', status: 'approved', schoolId: '__individual__', accountType: 'individual' })
  await db.doc('selfStudyEntitlements/' + entitlementId(uid, 'p')).set({ schemaVersion: 1, userId: uid, packageId: 'p', source: 'admin_grant', status: 'active' })
}
const put = (where, name, bytes, contentType, metadata) => where.file(name).save(bytes, { resumable: false, contentType, metadata: { metadata } })
// A finalized private upload, as the school's editor leaves it in the vault.
async function lesson(id) {
  const audio = `private-listening-media/teacher/${id}/audio/${randomUUID()}`, map = `private-listening-media/teacher/${id}/map/${randomUUID()}`
  const custom = { createdBy: 'teacher', schoolId, listeningId: id, privateMediaV1: 'ready_private_v1' }
  await put(vault, audio, files.audio, 'audio/mpeg', custom)
  await put(vault, map, files.map, 'image/png', custom)
  const data = listening()
  data.audioStoragePath = audio
  data.parts[1].questions[1].mapImageStoragePath = map
  await db.doc('listenings/' + id).set(data)
  return { data, audio, map }
}

before(async () => {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8081', 'Run via npm test')
  assert.equal(process.env.FIREBASE_STORAGE_EMULATOR_HOST, '127.0.0.1:9217', 'Run via npm test')
  process.env.GCLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT = projectId
  process.env.FIREBASE_CONFIG = JSON.stringify({ projectId, storageBucket: BUCKET })
  process.env.MAXIMA_PRIVATE_MEDIA_BUCKET = VAULT
  api = require('../functions/index.js')
  db = deps('firebase-admin/firestore').getFirestore()
  assert.equal(deps('firebase-admin/app').getApp().options.projectId, projectId)
  const storage = deps('firebase-admin/storage').getStorage()
  bucket = storage.bucket(BUCKET)
  // The emulator has no bucket policies. Report the protected one for the vault only.
  const open = storage.bucket.bind(storage)
  storage.bucket = name => {
    const found = open(name)
    if (name === VAULT) found.getMetadata = async () => [{ name: VAULT, iamConfiguration: { uniformBucketLevelAccess: { enabled: true }, publicAccessPrevention: 'enforced' } }]
    return found
  }
  vault = storage.bucket(VAULT)
  const read = name => fs.readFileSync(path.resolve(__dirname, '..', name), 'utf8')
  env = await initializeTestEnvironment({ projectId, firestore: { host: '127.0.0.1', port: 8081, rules: read('firestore.rules') },
    storage: { host: '127.0.0.1', port: 9217, rules: read('storage.rules') } })
  await env.clearFirestore()
  files.audio = Buffer.alloc(2 * 1024 * 1024 + 1000, 7)
  files.map = Buffer.from('synthetic map')
  await db.doc('schools/' + schoolId).set({ status: 'active' })
  await db.doc('users/teacher').set({ role: 'teacher', status: 'approved', schoolId })
  await db.doc('users/' + school).set({ role: 'student', status: 'approved', schoolId, accountType: 'institution', teacherId: 'teacher' })
  await db.doc('users/manager').set({ role: 'selfStudyManager', status: 'approved', accountType: 'platform', schoolId: '__platform__', scope: 'selfStudy' })
  files.data = (await lesson('lesson')).data
  await db.doc('vocabularyTests/words').set(vocabulary())
  masters.listening = (await importContent('listening', 'lesson')).masterId
  masters.vocabulary = (await importContent('vocabulary', 'words')).masterId
  await db.doc('selfStudyPackages/p').set({ schemaVersion: 1, status: 'active', accessType: 'free', priceMinor: 0, contentIds: Object.values(masters) })
  for (const type of ['listening', 'vocabulary']) await pilot(type, true)
})
after(async () => {
  if (env) await env.cleanup()
  if (db) await deps('firebase-admin/app').deleteApp(deps('firebase-admin/app').getApp())
})

test('B7: importing a Listening makes private copies, keeps the school file and can be repeated', async () => {
  const master = (await db.doc('masterContent/' + masters.listening).get()).data()
  assert.equal(master.assetCount, 2)
  assert.equal(master.blockCount, 10)
  assert.equal(master.content.audioUrl, '')
  assert.doesNotMatch(JSON.stringify(master.content), /private-listening-media|teacher|someone/)
  const copy = bucket.file(master.content.audioStoragePath)
  const [meta] = await copy.getMetadata()
  assert.equal(meta.metadata.importedForSelfStudy, 'true')
  assert.equal(meta.metadata.firebaseStorageDownloadTokens, undefined)
  assert.equal((await vault.file(files.data.audioStoragePath).exists())[0], true)
  assert.equal((await importContent('listening', 'lesson')).alreadyImported, true)
  for (const uid of ['anyone', 'manager', 'teacher']) {
    const target = storageRef(env.authenticatedContext(uid).storage('gs://' + BUCKET), master.content.audioStoragePath)
    await assertFails(getBytes(target))
    await assertFails(uploadBytes(target, new Uint8Array([1])))
  }
})

test('B7: a file that is missing, foreign or unprotected stops the import and leaves no library item', async () => {
  const count = async () => (await db.collection('masterContent').get()).size
  const start = await count()
  const copied = (await bucket.getFiles({ prefix: 'self-study-master/' }))[0].length
  const { data, audio, map } = await lesson('broken')
  const custom = { createdBy: 'teacher', schoolId, listeningId: 'broken', privateMediaV1: 'ready_private_v1' }
  for (const change of [{ listeningId: 'other' }, { createdBy: 'other' }, { schoolId: 'other' }, { privateMediaV1: 'pending' }]) {
    await put(vault, audio, files.map, 'audio/mpeg', { ...custom, ...change })
    await assert.rejects(importContent('listening', 'broken'), refused, JSON.stringify(change))
  }
  await put(vault, audio, files.map, 'text/plain', custom)
  await assert.rejects(importContent('listening', 'broken'), refused)
  await put(vault, audio, files.map, 'audio/mpeg', custom)
  await vault.file(map).delete()
  await assert.rejects(importContent('listening', 'broken'), refused)
  await put(vault, map, files.map, 'image/png', custom)
  const kept = process.env.MAXIMA_PRIVATE_MEDIA_BUCKET
  try {
    // Without the exact protected vault nothing is copied, and the reason is clear.
    for (const name of [undefined, '', BUCKET, 'some-other-bucket', VAULT + '-storage-backups', 'maxima-tracker-private-listening-other99']) {
      if (name === undefined) delete process.env.MAXIMA_PRIVATE_MEDIA_BUCKET
      else process.env.MAXIMA_PRIVATE_MEDIA_BUCKET = name
      await assert.rejects(importContent('listening', 'broken'), { ...refused, message: 'Secure Listening media storage is not configured.' }, String(name))
    }
    assert.equal((await bucket.getFiles({ prefix: 'self-study-master/' }))[0].length, copied)
  } finally { process.env.MAXIMA_PRIVATE_MEDIA_BUCKET = kept }
  await db.doc('listenings/broken').set({ ...data, audioStoragePath: '', audioUrl: 'https://example.test/a.mp3' })
  await assert.rejects(importContent('listening', 'broken'), refused)
  // A mock has no individual delivery yet.
  await db.doc('listenings/broken').set(data)
  await db.doc('mockTests/mock').set({ title: 'Mock', schoolId, visibility: 'school', createdBy: 'teacher', listeningIds: ['broken'] })
  await assert.rejects(importContent('mock', 'mock'), refused)
  assert.equal(await count(), start)

  // Left behind by an earlier try: only an identical private copy may be reused.
  const { createHash } = require('node:crypto')
  const sha = value => createHash('sha256').update(value).digest('hex').slice(0, 40)
  const version = (await db.doc('listenings/broken').get()).updateTime.toDate().toISOString()
  const target = `self-study-master/mc_${sha(`p4c-v1|listening:broken:${version}`)}/assets/audio-${sha(audio)}.bin`
  for (const [bytes, mime, metadata] of [
    [files.map, 'audio/mpeg', {}],
    [files.map, 'audio/mpeg', { importedForSelfStudy: 'true', firebaseStorageDownloadTokens: 'token' }],
    [files.map, 'audio/wav', { importedForSelfStudy: 'true' }],
    [Buffer.from('another map!!'), 'audio/mpeg', { importedForSelfStudy: 'true' }]
  ]) {
    await put(bucket, target, bytes, mime, metadata)
    await assert.rejects(importContent('listening', 'broken'), refused, mime + JSON.stringify(metadata))
  }
  assert.equal(await count(), start)
  await put(bucket, target, files.map, 'audio/mpeg', { importedForSelfStudy: 'true' })
  assert.equal((await importContent('listening', 'broken')).createdCount, 1)
})

test('B7: a lost or altered recording or map refuses the start and spends no use', async () => {
  await learner('lost')
  const content = (await db.doc('masterContent/' + masters.listening).get()).get('content')
  const good = { importedForSelfStudy: 'true' }
  for (const [name, bytes, mime] of [[content.audioStoragePath, files.audio, 'audio/mpeg'],
    [content.parts[1].questions[1].mapImageStoragePath, files.map, 'image/png']]) {
    const original = (await bucket.file(name).download())[0]
    try {
      await bucket.file(name).delete()
      for (const action of ['prepare', 'start']) await assert.rejects(exam('listening', 'lost', action), refused)
      await put(bucket, name, original, 'text/plain', good)
      await assert.rejects(exam('listening', 'lost', 'start'), refused)
      await put(bucket, name, original, mime, { ...good, firebaseStorageDownloadTokens: 'token' })
      await assert.rejects(exam('listening', 'lost', 'start'), refused)
    } finally { await put(bucket, name, original, mime, good) }
    assert.equal(original.length, bytes.length)
  }
  for (const name of ['selfStudyReadingSlots', 'selfStudyAttempts', 'selfStudyReadingSources']) assert.equal(await owned(name, 'lost'), 0, name)
  assert.equal((await exam('listening', 'lost', 'start')).status, 'active')
})

test('B7: the exam shows neither answers nor file locations, the result shows answers only', async () => {
  await learner('safe')
  const hidden = /self-study-master|StoragePath|audioUrl|harbour-secret-name|private-listening-media/
  const prep = await exam('listening', 'safe', 'prepare')
  assert.equal(prep.durationMs, 25 * 60000)
  assert.doesNotMatch(JSON.stringify(prep), /question|ferry/)
  const started = await exam('listening', 'safe', 'start')
  assert.doesNotMatch(JSON.stringify(started.source), hidden)
  assert.doesNotMatch(JSON.stringify(started.source), /"answers?"|acceptedAnswers|ferry|rope|pier|seven/)
  assert.equal(started.source.protectedAudio, true)
  assert.equal(started.source.parts[1].questions[1].protectedMap, true)
  assert.equal(started.source.parts[0].questions[1].answerCount, 2)
  const done = await exam('listening', 'safe', 'submit', fields(started))
  assert.equal(done.source.parts[0].questions[3].answer, 'ferry')
  assert.doesNotMatch(JSON.stringify(done.source), hidden)
  assert.equal(done.source.protectedAudio, undefined)
  assert.equal(done.source.parts[1].questions[1].protectedMap, true)

  const words = await exam('vocabulary', 'safe', 'start')
  assert.equal(words.deadlineMs - words.startedAtMs, 15 * 60000)
  assert.doesNotMatch(JSON.stringify(words.source), /"answer(Text)?"|acceptedAnswers|"definition"|swam|did swim/)
  assert.equal(words.source.answerKeySeparated, true)
  assert.notDeepEqual(words.source.matchingDefinitions, ['boat', 'dock', 'wave'].map(word => 'meaning of ' + word))
})

test('B7: only the learner of a running attempt gets the recording, in checked pieces', async () => {
  await Promise.all([learner('hears'), learner('nosy')])
  await assert.rejects(media('hears', 'none'), denied)
  const { attemptId, ...state } = await exam('listening', 'hears', 'start')
  const [a, b] = [await media('hears', attemptId), await media('hears', attemptId, { offset: 2 * 1024 * 1024 })]
  assert.deepEqual(Buffer.concat([a, b].map(part => Buffer.from(part.base64, 'base64'))), files.audio)
  assert.deepEqual([a.totalBytes, a.mime, a.attemptId, b.chunkBytes], [files.audio.length, 'audio/mpeg', attemptId, 1000])
  assert.doesNotMatch(JSON.stringify({ ...a, base64: '' }), /self-study-master|http/)
  const map = await media('hears', attemptId, { asset: 'map', questionId: 'map' })
  assert.equal(Buffer.from(map.base64, 'base64').toString(), 'synthetic map')

  await assert.rejects(media(null, attemptId), { code: 'unauthenticated' })
  for (const uid of ['nosy', school, 'teacher', 'manager']) await assert.rejects(media(uid, attemptId), denied, uid)
  for (const extra of [{ path: 'x' }, { offset: 5 }, { offset: -1 }, { offset: 4 * 1024 * 1024 }, { asset: 'video' }, { asset: 'map' }, { questionId: 'map' }]) {
    await assert.rejects(media('hears', attemptId, extra), invalid, JSON.stringify(extra))
  }
  await assert.rejects(media('hears', attemptId, { asset: 'map', questionId: 'one' }), denied)
  // The school callable keeps refusing individual accounts.
  await assert.rejects(call('getPrivateListeningMediaChunk', 'hears', { listeningId: 'lesson', asset: 'audio' }))

  // A path outside this library copy is never read, whatever the stored source says.
  const pinned = db.doc('selfStudyReadingSources/' + attemptId)
  const source = (await pinned.get()).get('source')
  for (const other of [files.data.audioStoragePath, `self-study-master/${masters.listening}/assets/../secret`, 'users/x.mp3', `self-study-master/other/assets/audio-${'a'.repeat(40)}.mp3`]) {
    await pinned.update({ 'source.audioStoragePath': other })
    await assert.rejects(media('hears', attemptId), denied, other)
  }
  await pinned.update({ source })
  await db.doc('users/hears').update({ archived: true })
  await assert.rejects(media('hears', attemptId), denied)
  await db.doc('users/hears').update({ archived: false })

  await exam('listening', 'hears', 'submit', fields({ attemptId, ...state }))
  await assert.rejects(media('hears', attemptId), denied)
  assert.equal((await media('hears', attemptId, { asset: 'map', questionId: 'map' })).mime, 'image/png')
  await exam('listening', 'manager', 'refund', { attemptId, reason: 'test' })
  await assert.rejects(media('hears', attemptId, { asset: 'map', questionId: 'map' }), denied)
})

test('B7: the recording stops with the clock', async () => {
  await learner('late')
  const { attemptId } = await exam('listening', 'late', 'start')
  await db.doc('selfStudyAttempts/' + attemptId).update({ deadlineMs: Date.now() - 1 })
  await assert.rejects(media('late', attemptId), denied)
})

test('B7: the same answers get the same score through the school and the individual flow', async () => {
  const assign = async (type, id, collection, projection, data, safe) => {
    const assigned = { ...data, assignedTo: [school] }
    await db.doc(`${collection}/${id}`).set(assigned)
    await db.doc(`${projection}/${id}`).set(safe(assigned))
    await db.doc(`studentAccess/${school}_${type}_${id}`).set({ uid: school, studentId: school, contentType: type, contentId: id,
      sourceCollection: collection, accessType: 'assignment', schoolId, status: 'active' })
  }
  const own = async (type, uid, build) => {
    await learner(uid)
    const state = await exam(type, uid, 'start')
    const saved = await exam(type, uid, 'save', { ...fields(state), draft: draft(build(state.source)) })
    return (await exam(type, uid, 'submit', fields(saved))).result
  }
  const totals = []
  for (const [i, answers] of [heard, {}, { ...heard, two: ['A'], gap: 'a big ferry' }, { ...heard, two: ['A', 'B', 'C'], comp_s_b: 'eight' }].entries()) {
    const id = 'heard-' + i
    await assign('listening', id, 'listenings', 'studentListenings', { ...files.data }, sanitizeListening)
    const { result } = await call('submitListeningSecure', school, { listeningId: id, answers })
    assert.deepEqual(await own('listening', id, () => answers), result, id)
    totals.push(result.correct)
  }
  assert.deepEqual(totals, [11, 0, 9, 8])
  for (const [i, change] of [a => a, () => ({}), a => ({ ...a, boat: a.dock, bank: 'ilik' })].entries()) {
    const id = 'words-' + i
    await assign('vocabulary', id, 'vocabularyTests', 'studentVocabularyTests', vocabulary(), sanitizeVocabulary)
    const { result } = await call('submitVocabularySecure', school, { vocabularyTestId: id, answers: change(wordAnswers(sanitizeVocabulary({ ...vocabulary(), id }))) })
    assert.deepEqual(await own('vocabulary', id, safe => change(wordAnswers(safe))), result, id)
    assert.equal(result.correct, [6, 0, 4][i])
  }
  assert.equal(await owned('selfStudyAttempts', school), 0)
})

for (const type of ['listening', 'vocabulary']) {
  test(`B7: ${type} keeps one use, one writer, the last timely answers and a refundable attempt`, async () => {
    const uid = 'flow-' + type
    await learner(uid)
    await assert.rejects(exam(type, school, 'start'), denied)
    await assert.rejects(exam(type, uid, 'start', { packageId: 'other' }), denied)
    const [a, b] = await Promise.all([exam(type, uid, 'start'), exam(type, uid, 'start', { writerId: second })])
    assert.equal(a.attemptId, b.attemptId)
    assert.notEqual(a.canWrite, b.canWrite)
    assert.equal(await owned('selfStudyReadingSlots', uid), 1)
    const [mine, theirs] = a.canWrite ? [first, second] : [second, first]
    const answers = { pick: 'B' }
    const saved = await exam(type, uid, 'save', { ...fields(a), writerId: mine, draft: draft(answers) })
    const peer = await exam(type, uid, 'resume', { attemptId: a.attemptId, writerId: theirs })
    assert.deepEqual([peer.draft.answers, peer.draft.studentNote, peer.canWrite], [answers, 'mine', false])
    const taken = await exam(type, uid, 'takeover', { ...fields(peer), writerId: theirs, confirm: true })
    await assert.rejects(exam(type, uid, 'save', { ...fields(saved), writerId: mine, draft: draft({ pick: 'A' }) }), refused)

    // Another module cannot open, close or return this attempt.
    for (const name of ['selfStudyReading', type === 'listening' ? 'selfStudyVocabulary' : 'selfStudyListening']) {
      await assert.rejects(call(name, uid, { action: 'resume', attemptId: a.attemptId, writerId: theirs }), denied)
      await assert.rejects(call(name, 'manager', { action: 'refund', attemptId: a.attemptId, reason: 'x' }), denied)
      assert.deepEqual((await call(name, uid, { action: 'list' })).attempts, [])
    }
    await pilot(type, false)
    try {
      await learner(uid + '-waits')
      await assert.rejects(exam(type, uid + '-waits', 'start'), refused)
      await db.doc('selfStudyAttempts/' + a.attemptId).update({ deadlineMs: Date.now() - 1 })
      const late = await exam(type, uid, 'save', { ...fields(taken), writerId: theirs, draft: draft({ pick: 'A' }) })
      assert.deepEqual([late.status, late.timedOut, late.saved, late.draft.answers], ['submitted', true, false, answers])
      assert.equal(late.result.correct, type === 'vocabulary' ? 1 : 0)
    } finally { await pilot(type, true) }
    const [row] = (await exam(type, uid, 'list')).attempts
    assert.equal(row.status, 'submitted')
    assert.deepEqual((await exam(type, uid, 'list')).available, [])
    await exam(type, 'manager', 'refund', { attemptId: a.attemptId, reason: 'power cut' })
    assert.equal((await exam(type, uid, 'list')).available.length, 1)
    await assert.rejects(exam(type, uid, 'start'), refused)
    assert.notEqual((await exam(type, uid, 'start', { generation: 1 })).attemptId, a.attemptId)
  })
}

test('B7: a question nobody could see or answer is refused before a use is spent', async () => {
  await learner('layout')
  const change = (type, edit) => {
    const content = type === 'listening' ? structuredClone(masterContent.listening) : structuredClone(masterContent.vocabulary)
    edit(content)
    return content
  }
  const masterContent = {}
  for (const type of ['listening', 'vocabulary']) masterContent[type] = (await db.doc('masterContent/' + masters[type]).get()).get('content')
  const cases = {
    listening: [
      c => { c.parts[0].questions[0].answer = 'C' }, c => { c.parts[0].questions[0].type = 'essay' }, c => { c.parts[0].questions[1].answers = ['A'] },
      c => { c.parts[0].questions[1].id = 'one' }, c => { c.parts[1].questions[0].matchingItems = [] }, c => { c.parts[1].questions[1].mapItems[0].answer = 'Z' },
      c => { c.parts[1].questions[1].mapImageStoragePath = files.data.parts[1].questions[1].mapImageStoragePath },
      c => { c.parts[1].questions[2].sections[0].parts[1].answer = ' ' }, c => { c.parts[1].questions[4].rows[0].cells.pop() },
      c => { c.audioStoragePath = '' }, c => { c.parts[1].id = 'p1' }, c => { c.timeLimit = 0 }
    ],
    vocabulary: [
      c => { c.questions[0].answer = 'D' }, c => { c.questions[1].definition = '' }, c => { c.questions[4].answerText = '' },
      c => { c.questions[5].id = 'pick' }, c => { c.questions[0].type = 'other' }, c => { c.questions = [] }
    ]
  }
  for (const [type, edits] of Object.entries(cases)) {
    const master = db.doc('masterContent/' + masters[type])
    try {
      for (const [i, edit] of edits.entries()) {
        await master.update({ content: change(type, edit) })
        await assert.rejects(exam(type, 'layout', 'start'), error => ['failed-precondition', 'permission-denied'].includes(error.code), type + i)
      }
    } finally { await master.update({ content: masterContent[type] }) }
  }
  assert.equal(await owned('selfStudyReadingSlots', 'layout'), 0)
})

test('B7: each module lists its own attempts, however many the others have', async () => {
  const batch = db.batch(), now = Date.now()
  for (let i = 0; i < 450; i++) {
    batch.set(db.doc('selfStudyAttempts/busy-' + i), { schemaVersion: 3, contentType: 'reading', userId: 'busy', masterContentId: 'm',
      title: 'Busy', status: 'refunded', startedAtMs: now + 1000 + i, deadlineMs: now + 2000, refund: { reason: 'x', refundedAtMs: now } })
  }
  await batch.commit()
  const listed = await exam('listening', 'manager', 'attempts')
  assert.equal(listed.limited, false)
  assert.equal(listed.attempts.length, (await db.collection('selfStudyAttempts').where('contentType', '==', 'listening').get()).size)
  assert.doesNotMatch(JSON.stringify(listed), /"mine"|"answers"|audioStoragePath/)
  const busy = await call('selfStudyReading', 'manager', { action: 'attempts' })
  assert.deepEqual([busy.limited, busy.attempts.length, busy.attempts[0].attemptId], [true, 200, 'busy-449'])
  await learner('busy')
  const attempt = await exam('vocabulary', 'busy', 'start')
  assert.deepEqual((await exam('vocabulary', 'busy', 'list')).attempts.map(row => row.attemptId), [attempt.attemptId])
})
