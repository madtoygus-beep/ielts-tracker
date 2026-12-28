'use strict'
// Preview and permanent deletion of an invented self-study learner. Only in a
// demo project; Auth is replaced, so no account outside this file is reachable.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const path = require('node:path')
const { entitlementId } = require('../functions/lib/selfStudyAccess')
const deps = createRequire(path.resolve(__dirname, '../functions/package.json'))
const projectId = 'demo-maxima-b6-deletion'
const own = ['selfStudyAttempts', 'selfStudyEntitlements', 'selfStudyReadingSlots', 'selfStudyReadingSources']
let removedAuth = [], onAuthDelete = null, onAuthUpdate = null, api, db

const call = (name, uid, data) => api[name].run({ auth: { uid, token: {} }, data })
const email = uid => uid + '@example.com'
const remove = (uid, extra = {}) => call('permanentlyDeleteManagedUser', 'admin',
  { userId: uid, confirmPermanentDelete: true, confirmEmail: email(uid), ...extra })
async function snapshot() {
  const out = {}
  for (const collection of await db.listCollections()) {
    for (const row of (await collection.get()).docs) out[row.ref.path] = JSON.stringify(row.data())
  }
  return out
}
async function granted(uid) {
  await db.doc('users/' + uid).set({ role: 'student', status: 'approved', schoolId: '__individual__', accountType: 'individual', email: email(uid) })
  await db.doc('selfStudyEntitlements/' + entitlementId(uid, 'p')).set({ schemaVersion: 1, userId: uid, packageId: 'p', source: 'admin_grant', status: 'active' })
}
const start = uid => call('selfStudyReading', uid, { action: 'start', masterId: 'm', packageId: 'p', writerId: uid + '-unique-session', generation: 0 })
async function learner(uid) { await granted(uid); await start(uid) }
const restore = uid => call('restoreManagedUser', 'admin', { userId: uid })
const archived = uid => db.doc('users/' + uid).update({ status: 'deleted', deleted: true })
const leftOf = async uid => Object.entries(await snapshot()).filter(([, value]) => value.includes(uid)).map(([key]) => key)
before(async () => {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8081', 'Run via npm test')
  assert.equal(process.env.FIREBASE_STORAGE_EMULATOR_HOST, '127.0.0.1:9217', 'Run via npm test')
  process.env.GCLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT = projectId
  process.env.FIREBASE_CONFIG = JSON.stringify({ projectId, storageBucket: projectId + '.appspot.com' })
  api = require('../functions/index.js')
  db = deps('firebase-admin/firestore').getFirestore()
  assert.equal(deps('firebase-admin/app').getApp().options.projectId, projectId)
  Object.assign(deps('firebase-admin/auth').getAuth(), {
    deleteUser: async uid => { await onAuthDelete?.(); removedAuth.push(uid) },
    getUser: async uid => ({ uid, email: email(uid), disabled: true }),
    updateUser: async (uid, change) => { await onAuthUpdate?.(change) }
  })
  await db.doc('users/admin').set({ role: 'admin', status: 'approved', schoolId: 'maxima' })
  await db.doc('masterContent/m').set({ schemaVersion: 1, status: 'draft', sourceType: 'institution', sourceCollection: 'readings', contentType: 'reading',
    content: { title: 'Invented', timeLimit: 20, passage: 'Invented passage.', questions: [{ id: 'one', type: 'mcq', mode: 'single', options: ['a', 'b'], answer: 'B' }] } })
  await db.doc('selfStudyPackages/p').set({ schemaVersion: 1, status: 'active', accessType: 'free', priceMinor: 0, contentIds: ['m'] })
  await db.doc('selfStudySettings/readingPilot').set({ enabled: true, masterIds: ['m'] })
  await learner('leaving')
  await learner('staying')
  await db.doc('readings/shared').set({ schoolId: 'maxima', title: 'Shared', assignedTo: ['school-learner'] })
  await db.doc('users/school-learner').set({ role: 'student', status: 'approved', schoolId: 'maxima', accountType: 'institution', email: email('school-learner') })
  await db.doc('users/old-teacher').set({ role: 'teacher', status: 'deleted', deleted: true, schoolId: 'maxima', email: email('old-teacher') })
  await db.doc('classes/c').set({ schoolId: 'maxima', teacherId: 'old-teacher', studentIds: ['school-learner'] })
  await db.doc('readingSubmissions/other').set({ uid: 'school-learner', studentId: 'school-learner', score: 5 })
})
after(async () => {
  if (db) await deps('firebase-admin/app').deleteApp(deps('firebase-admin/app').getApp())
})

test('B6: the preview counts all four self-study records and changes nothing', async () => {
  const start = await snapshot()
  const preview = await call('getManagedUserDeletionPreview', 'admin', { userId: 'leaving' })
  for (const name of own) assert.equal(preview.collections[name], 1, name)
  assert.equal(preview.linkedFirestoreRecords, 4)
  assert.equal(preview.totalFirestoreDocumentsToDelete, 5)
  await assert.rejects(call('getManagedUserDeletionPreview', 'staying', { userId: 'leaving' }), { code: 'permission-denied' })
  assert.deepEqual(await snapshot(), start)
})

test('B6: school students and teachers stay paused and nothing changes', async () => {
  const start = await snapshot()
  for (const uid of ['school-learner', 'old-teacher']) {
    await assert.rejects(remove(uid), { code: 'failed-precondition', message: /paused pending an index-safe/ })
  }
  // A half-labelled account is not a self-study learner.
  await db.doc('users/mixed').set({ role: 'student', status: 'approved', schoolId: 'maxima', accountType: 'individual', email: email('mixed') })
  await assert.rejects(remove('mixed'), { message: /paused pending an index-safe/ })
  await db.doc('users/mixed').delete()
  assert.deepEqual(await snapshot(), start)
  assert.deepEqual(removedAuth, [])
})

test('B6: a wrong confirmation, a learner or a school link stops the deletion untouched', async () => {
  const start = await snapshot()
  await assert.rejects(remove('leaving', { confirmEmail: email('staying') }), { code: 'failed-precondition' })
  await assert.rejects(remove('leaving', { confirmPermanentDelete: false }), { code: 'failed-precondition' })
  await assert.rejects(call('permanentlyDeleteManagedUser', 'staying', { userId: 'leaving', confirmPermanentDelete: true, confirmEmail: email('leaving') }), { code: 'permission-denied' })
  assert.deepEqual(await snapshot(), start)
  // One school link of each kind, including an old staff upload under this ID.
  const file = deps('firebase-admin/storage').getStorage().bucket('maxima-tracker.firebasestorage.app').file('materials/leaving/note.txt')
  await file.save('invented')
  await assert.rejects(remove('leaving'), { code: 'failed-precondition', message: /linked to school records/ })
  assert.deepEqual(await file.exists(), [true])
  await file.delete()
  await db.doc('users/leaving').update({ teacherIds: ['old-teacher'] })
  await assert.rejects(remove('leaving'), { message: /linked to school records/ })
  await db.doc('users/leaving').set(JSON.parse(start['users/leaving']))
  for (const [ref, data] of [['classes/linked', { schoolId: 'maxima', studentIds: ['leaving'] }], ['scores/linked', { studentId: 'leaving' }],
    ['messages/linked', { recipientIds: ['leaving'] }], ['materials/linked', { recipientIds: ['leaving'] }],
    ['mockResourceAccess/leaving', {}], ['mockResourceAccess/leaving/readings/linked', {}]]) {
    await db.doc(ref).set(data)
    const linked = await snapshot()
    await assert.rejects(remove('leaving'), { code: 'failed-precondition', message: /linked to school records/ })
    assert.deepEqual(await snapshot(), linked)
    await db.doc(ref).delete()
  }
  assert.deepEqual(await snapshot(), start)
  assert.deepEqual(removedAuth, [])
})

test('B6: exactly one self-study learner is removed and no other document changes', async () => {
  const start = await snapshot()
  const result = await remove('leaving')
  for (const name of own) assert.equal(result.deletedCollectionRecords[name], 1, name)
  assert.deepEqual(removedAuth.splice(0), ['leaving'])
  const end = await snapshot()
  const gone = Object.keys(start).filter(key => !(key in end))
  assert.deepEqual(gone.map(key => key.split('/')[0]).sort(), [...own, 'users'].sort())
  for (const key of Object.keys(end)) assert.equal(end[key], start[key], key)
  assert.deepEqual(await leftOf('leaving'), [])
  await assert.rejects(remove('leaving'), { code: 'not-found' })
})

test('B6: an exam started just before the lock is removed too, a later one is refused', async () => {
  await granted('racer')
  const real = db.runTransaction
  // The first transaction of the deletion is the lock. Land a start before it.
  db.runTransaction = async function (...args) {
    db.runTransaction = real
    await start('racer')
    return real.apply(db, args)
  }
  onAuthDelete = () => assert.rejects(start('racer'), { code: 'permission-denied' })
  try {
    const result = await remove('racer')
    for (const name of own) assert.equal(result.deletedCollectionRecords[name], 1, name)
  } finally { db.runTransaction = real; onAuthDelete = null }
  assert.deepEqual(await leftOf('racer'), [])
})

test('B6: real simultaneous starts never leave a record behind', async () => {
  for (let i = 0; i < 8; i++) {
    const uid = 'simultaneous-' + i
    await granted(uid)
    const [removed] = await Promise.allSettled([remove(uid), new Promise(r => setTimeout(r, i * 12)).then(() => start(uid))])
    assert.equal(removed.status, 'fulfilled', String(removed.reason))
    assert.deepEqual(await leftOf(uid), [])
  }
})

test('B6: an interrupted deletion stays locked and visible, and can be repeated', async () => {
  await learner('interrupted')
  onAuthDelete = () => { throw new Error('auth is down') }
  try { await assert.rejects(remove('interrupted'), /auth is down/) } finally { onAuthDelete = null }
  assert.equal((await leftOf('interrupted')).length, 5)
  await assert.rejects(start('interrupted'), { code: 'permission-denied' })
  await remove('interrupted')
  assert.deepEqual(await leftOf('interrupted'), [])
})

test('B6: a restore cannot lift a running or interrupted deletion', async () => {
  await learner('returning')
  let tried = 0
  onAuthDelete = async () => {
    tried++
    await assert.rejects(restore('returning'), { code: 'failed-precondition', message: /cannot be restored/ })
    if (tried === 1) throw new Error('auth is down')
  }
  try {
    await assert.rejects(remove('returning'), /auth is down/)
    await assert.rejects(restore('returning'), { message: /cannot be restored/ })
    await remove('returning')
  } finally { onAuthDelete = null }
  assert.equal(tried, 2)
  assert.deepEqual(await leftOf('returning'), [])
})

test('B6: a restore that began first neither lifts the lock nor recreates the profile', async () => {
  for (const finish of [true, false]) {
    const uid = 'crossing-' + finish
    await learner(uid)
    await archived(uid)
    // The restore has read an unlocked profile and is enabling Auth when the
    // deletion runs: once to the end, once stopping right after its lock.
    onAuthDelete = finish ? null : () => { throw new Error('auth is down') }
    onAuthUpdate = async change => {
      if (change.disabled !== false) return
      onAuthUpdate = null
      if (finish) await remove(uid)
      else await assert.rejects(remove(uid), /auth is down/)
    }
    try { await assert.rejects(restore(uid), { code: finish ? 'aborted' : 'failed-precondition' }) } finally { onAuthDelete = onAuthUpdate = null }
    assert.equal((await leftOf(uid)).length, finish ? 0 : 5)
    if (!finish) { await remove(uid); assert.deepEqual(await leftOf(uid), []) }
  }
})

test('B6: an ordinary archived learner is still restored with all records', async () => {
  await learner('ordinary')
  await archived('ordinary')
  assert.equal((await restore('ordinary')).alreadyRestored, false)
  const profile = (await db.doc('users/ordinary').get()).data()
  assert.deepEqual([profile.status, profile.deleted, profile.accountType, profile.email], ['approved', false, 'individual', email('ordinary')])
  assert.equal((await leftOf('ordinary')).length, 5)
})
