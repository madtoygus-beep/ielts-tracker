'use strict'
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const fs = require('node:fs')
const path = require('node:path')
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing')
const { doc, getDoc, setDoc } = require('firebase/firestore')
const deps = createRequire(path.resolve(__dirname, '../functions/package.json'))
const { Timestamp, getFirestore } = deps('firebase-admin/firestore')
const { initializeApp, deleteApp } = deps('firebase-admin/app')
const { entitlementId, requirePilotExam } = require('../functions/lib/selfStudyAccess')
const { publicReading, gradeIndividualReading } = require('../functions/lib/selfStudyContent')
const { gradeReading } = require('../functions/lib/grading')

const projectId = 'demo-maxima-b2-reading'
const denied = { code: 'permission-denied' }
const learner = { role: 'student', status: 'approved', accountType: 'individual', schoolId: '__individual__' }
const school = { ...learner, accountType: 'institution', schoolId: 'maxima' }
const manager = { role: 'selfStudyManager', status: 'approved', accountType: 'platform', schoolId: '__platform__', scope: 'selfStudy' }
const question = { id: 'q', type: 'mcq', mode: 'multi', options: ['One', 'Two', 'Three'], answers: ['A', 'C'] }
const master = {
  schemaVersion: 1, contentType: 'reading', status: 'draft', sourceType: 'institution',
  sourceCollection: 'readings', content: { title: 'Library', questions: [question] }
}
let db, api, app, env, packageId
const call = (name, uid, data = {}) => api[name].run({ auth: { uid }, data })
const grant = userId => call('grantSelfStudyPackage', 'manager', { userId, packageId })
const check = (uid, changes = {}) => db.runTransaction(tx => requirePilotExam(tx, {
  auth: uid ? { uid } : null, data: { packageId, masterId: 'shared', ...changes }
}, 'reading'))

before(async () => {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8081', 'Run via npm test')
  process.env.GCLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT = projectId
  app = initializeApp({ projectId })
  db = getFirestore(app)
  api = require('../functions/lib/selfStudyPackages')
  env = await initializeTestEnvironment({
    projectId, firestore: { host: '127.0.0.1', port: 8081, rules: fs.readFileSync(path.resolve(__dirname, '../firestore.rules'), 'utf8') }
  })
  await env.clearFirestore()
  for (const [uid, profile] of Object.entries({ manager, school, solo: learner, other: learner })) {
    await db.doc('users/' + uid).set(profile)
  }
  await db.doc('masterContent/shared').set(master)
  await db.doc('masterContent/outside').set(master)
  await db.doc('readings/shared').set({ title: 'School only' })
  await db.doc('readings/schoolOnly').set({ title: 'School only' })
  const saved = await call('saveSelfStudyPackage', 'manager', { changes: {
    title: 'Reading', accessType: 'free', contentIds: ['shared']
  } })
  packageId = saved.packageId
  await call('setSelfStudyPackageStatus', 'manager', { packageId, status: 'active' })
  await grant('solo')
})
after(async () => {
  if (env) await env.cleanup()
  if (app) await deleteApp(app)
})

test('B2: catalog, practice and grants reject inactive and mixed accounts', async () => {
  await assert.rejects(call('getSelfStudyCatalog', 'school'), denied)
  await assert.rejects(call('getSelfStudyCatalog', 'manager'), denied)
  for (const invalid of [{ archived: true }, { permanentDeleteInProgress: true }, { deleted: true },
    { status: 'pending' }, { role: 'teacher' }, { schoolId: 'maxima' }, { accountType: 'institution' }]) {
    await db.doc('users/inactive').set({ ...learner, ...invalid })
    for (const name of ['getSelfStudyCatalog', 'getSelfStudyActivity', 'submitSelfStudyPractice']) {
      await assert.rejects(call(name, 'inactive'), denied)
    }
    await assert.rejects(grant('inactive'), { code: 'failed-precondition' })
  }
})

test('B2: manager selection is required, catalog metadata never includes answers or opens the pilot', async () => {
  const catalog = await call('getSelfStudyCatalog', 'solo')
  assert.deepEqual(catalog.content.map(m => m.id), ['shared'])
  assert.equal(catalog.packages[0].purchaseEnabled, false)
  assert.doesNotMatch(JSON.stringify(catalog), /questions|answers|School only/)
  for (const name of ['getSelfStudyActivity', 'submitSelfStudyPractice']) {
    await assert.rejects(call(name, 'solo', { masterId: 'shared', packageId, answers: {} }),
      { code: 'failed-precondition', message: /paused/i })
  }
  assert.equal(api.requirePilotExam, undefined)
})

test('B2: the pilot checks authenticated UID and a personal grant even for a free package', async () => {
  await assert.rejects(check(null), { code: 'unauthenticated' })
  await assert.rejects(check('school', { uid: 'solo' }), denied)
  await assert.rejects(check('other', { userId: 'solo', hasAccess: true }), denied)
  await assert.rejects(check('solo', { masterId: 'outside' }), denied)
  await assert.rejects(check('solo', { masterId: 'schoolOnly' }), denied)
  await assert.rejects(check('solo', { masterId: 'a/b' }), { code: 'invalid-argument' })
  await assert.rejects(check('solo', { packageId: 'other' }), denied)
  const access = await check('solo')
  assert.equal(access.source.title, 'Library')
  assert.equal(access.uid, 'solo')
  assert.equal((await db.collection('selfStudyAttempts').get()).empty, true)
  assert.equal((await db.collection('readingSubmissions').get()).empty, true)
})

test('B2: expired, malformed, revoked, substituted and non-manual grants cannot start Reading', async () => {
  await grant('other')
  const ref = db.doc('selfStudyEntitlements/' + entitlementId('other', packageId))
  const original = (await ref.get()).data()
  for (const patch of [{ expiresAt: Timestamp.fromMillis(1) }, { expiresAt: 'invalid' },
    { userId: 'solo' }, { packageId: 'different' }, { source: 'purchase' }, { revokedAt: Timestamp.now() }]) {
    await ref.set({ ...original, ...patch })
    await assert.rejects(check('other'), denied)
  }
  await ref.set({ ...original, expiresAt: Timestamp.fromMillis(Date.now() + 60000) })
  assert.equal((await check('other')).masterId, 'shared')
  await call('revokeSelfStudyPackage', 'manager', { userId: 'other', packageId })
  await assert.rejects(check('other'), denied)
})

test('B2: a valid grant cannot override changed profile, package, schema, source or Mock linkage', async () => {
  for (const [path, patches] of [
    ['users/solo', [{ archived: true }, { permanentDeleteInProgress: true }, school]],
    ['selfStudyPackages/' + packageId, [{ status: 'archived' }, { accessType: 'paid' }, { contentIds: [] }]],
    ['masterContent/shared', [{ status: 'archived' }, { schemaVersion: 2 }, { contentType: 'listening' },
      { sourceCollection: 'listenings' }, { linkedFromMasterMockId: 'mock' }, { content: {} }]]
  ]) {
    const ref = db.doc(path)
    const original = (await ref.get()).data()
    try {
      for (const patch of patches) {
        await ref.set({ ...original, ...patch })
        await assert.rejects(check('solo'), denied)
      }
    } finally {
      await ref.set(original)
    }
  }
})

test('B2: neither learner can read or write private library, grant and individual attempt records directly', async () => {
  await db.doc('selfStudyAttempts/shared').set({ userId: 'solo' })
  for (const uid of ['solo', 'school']) {
    const client = env.authenticatedContext(uid).firestore()
    for (const path of ['masterContent/shared', 'selfStudyPackages/' + packageId,
      'selfStudyEntitlements/' + entitlementId('solo', packageId), 'selfStudyAttempts/shared']) {
      await assertFails(getDoc(doc(client, path)))
      await assertFails(setDoc(doc(client, path), { userId: uid }))
    }
  }
})

test('B2: only the derived multi-select count survives nested answer filtering', () => {
  const source = { questions: [
    { ...question, answerCount: 99, metadata: { solution: 'secret', correct: 'A', teacherNote: 'secret' } },
    { type: 'text', answerCount: { key: 'secret' } },
    { ...question, mode: 'single', answerCount: 42 }
  ] }
  const safe = publicReading(source)
  assert.deepEqual(safe.questions.map(q => q.answerCount), [2, undefined, undefined])
  assert.doesNotMatch(JSON.stringify(safe), /secret|answers|correct|solution|teacherNote/)
  assert.deepEqual(source.questions[0].answers, ['A', 'C'])
})

test('B2: individual Reading matches school scoring including extra and duplicate choices', () => {
  for (const q of [[], ['A'], ['A', 'C'], ['A', 'B', 'C'], ['A', 'A']]) {
    assert.deepEqual(gradeIndividualReading(master.content, { q }),
      gradeReading(master.content, { q }, { institutionalScoring: true }))
  }
})

test('B2: malformed Choose TWO keys are rejected before a start, preview or grading', async () => {
  const ref = db.doc('masterContent/shared')
  const invalid = { code: 'failed-precondition' }
  try {
    for (const answers of [['A', 'A'], ['A', ''], ['A', 'D'], ['A'], ['A', 'B', 'C']]) {
      const content = { questions: [{ ...question, answers }] }
      await ref.set({ ...master, content })
      await assert.rejects(check('solo'), invalid)
      assert.throws(() => publicReading(content), invalid)
      assert.throws(() => gradeIndividualReading(content, {}), invalid)
    }
  } finally {
    await ref.set(master)
  }
})
