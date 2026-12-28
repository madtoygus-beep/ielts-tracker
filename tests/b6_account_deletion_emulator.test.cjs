'use strict'
// Preview and permanent deletion of an invented self-study learner. Only in a
// demo project; Auth is replaced, so no account outside this file is reachable.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const path = require('node:path')
const { entitlementId } = require('../functions/lib/selfStudyAccess')
const lease = require('../functions/lib/p0bG1AuthorityLease')
const deps = createRequire(path.resolve(__dirname, '../functions/package.json'))
const projectId = 'demo-maxima-b6-deletion'
const own = ['selfStudyAttempts', 'selfStudyEntitlements', 'selfStudyReadingSlots', 'selfStudyReadingSources']
const realLease = lease.withG1AuthorityLease
let pauseLifted = false, removedAuth = [], api, db
// Must be in place before index.js reads the module. The pause itself is only
// skipped where a test says so; the shipped code is unchanged.
lease.withG1AuthorityLease = (context, work) => pauseLifted ? work() : realLease(context, work)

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
async function learner(uid) {
  await db.doc('users/' + uid).set({ role: 'student', status: 'approved', schoolId: '__individual__', accountType: 'individual', email: email(uid) })
  await db.doc('selfStudyEntitlements/' + entitlementId(uid, 'p')).set({ schemaVersion: 1, userId: uid, packageId: 'p', source: 'admin_grant', status: 'active' })
  await call('selfStudyReading', uid, { action: 'start', masterId: 'm', packageId: 'p', writerId: uid + '-unique-session', generation: 0 })
}
before(async () => {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8081', 'Run via npm test')
  assert.equal(process.env.FIREBASE_STORAGE_EMULATOR_HOST, '127.0.0.1:9217', 'Run via npm test')
  process.env.GCLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT = projectId
  process.env.FIREBASE_CONFIG = JSON.stringify({ projectId, storageBucket: projectId + '.appspot.com' })
  api = require('../functions/index.js')
  db = deps('firebase-admin/firestore').getFirestore()
  assert.equal(deps('firebase-admin/app').getApp().options.projectId, projectId)
  deps('firebase-admin/auth').getAuth().deleteUser = async uid => { removedAuth.push(uid) }
  await db.doc('users/admin').set({ role: 'admin', status: 'approved', schoolId: 'maxima' })
  await db.doc('masterContent/m').set({ schemaVersion: 1, status: 'draft', sourceType: 'institution', sourceCollection: 'readings', contentType: 'reading',
    content: { title: 'Invented', timeLimit: 20, passage: 'Invented passage.', questions: [{ id: 'one', type: 'mcq', mode: 'single', options: ['a', 'b'], answer: 'B' }] } })
  await db.doc('selfStudyPackages/p').set({ schemaVersion: 1, status: 'active', accessType: 'free', priceMinor: 0, contentIds: ['m'] })
  await db.doc('selfStudySettings/readingPilot').set({ enabled: true, masterIds: ['m'] })
  await learner('leaving')
  await learner('staying')
  await db.doc('readings/shared').set({ schoolId: 'maxima', title: 'Shared', assignedTo: ['leaving', 'staying'] })
  await db.doc('readingSubmissions/other').set({ uid: 'school-learner', studentId: 'school-learner', score: 5 })
})
after(async () => {
  lease.withG1AuthorityLease = realLease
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

test('B6: permanent deletion is still paused in the shipped code and changes nothing', async () => {
  const start = await snapshot()
  await assert.rejects(remove('leaving'), { code: 'failed-precondition', message: /paused pending an index-safe/ })
  assert.deepEqual(await snapshot(), start)
  assert.deepEqual(removedAuth, [])
})

test('B6: with the pause lifted only in this test, exactly one learner is removed', async () => {
  pauseLifted = true
  try {
    const start = await snapshot()
    await assert.rejects(remove('leaving', { confirmEmail: email('staying') }), { code: 'failed-precondition' })
    assert.deepEqual(await snapshot(), start)
    const result = await remove('leaving')
    for (const name of own) assert.equal(result.deletedCollectionRecords[name], 1, name)
    assert.deepEqual(removedAuth, ['leaving'])
    const end = await snapshot()
    const gone = Object.keys(start).filter(key => !(key in end))
    assert.deepEqual(gone.map(key => key.split('/')[0]).sort(), [...own, 'users'].sort())
    assert.equal(Object.values(end).some(value => value.includes('leaving')), false)
    const changed = Object.keys(end).filter(key => end[key] !== start[key])
    assert.deepEqual(changed, ['readings/shared'])
    assert.deepEqual((await db.doc('readings/shared').get()).get('assignedTo'), ['staying'])
  } finally { pauseLifted = false }
})
