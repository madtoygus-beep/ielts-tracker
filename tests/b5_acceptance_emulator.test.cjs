'use strict'
// The plan's acceptance scenarios that need both account types or a race at the
// same time. Real callable handlers and rules, only in a demo project.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const fs = require('node:fs')
const path = require('node:path')
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing')
const { doc, getDoc } = require('firebase/firestore')
const { sanitizeReading } = require('../functions/lib/grading')
const { entitlementId } = require('../functions/lib/selfStudyAccess')
const deps = createRequire(path.resolve(__dirname, '../functions/package.json'))
const projectId = 'demo-maxima-b5-acceptance'
const schoolId = 'maxima', school = 'school-learner'
const denied = { code: 'permission-denied' }
const first = 'browser-1-unique-session', second = 'browser-2-unique-session'
const source = { title: 'Mixed', timeLimit: 20, passage: 'Invented passage.', headings: ['First', 'Second', 'Third', 'Fourth'], questions: [
  { id: 'one', type: 'mcq', mode: 'single', options: ['a', 'b'], answer: 'B' },
  { id: 'two', type: 'mcq', mode: 'multi', options: ['a', 'b', 'c'], answers: ['A', 'C'] },
  { id: 'tf', type: 'tfng', question: 'True?', answer: 'Not Given' },
  { id: 'gap', type: 'fitb', answer: 'river', acceptedAnswers: ['the river'], maxWords: 2 },
  { id: 'match', type: 'matching', paragraphs: [{ letter: 'A', answer: 'ii' }, { letter: 'B', answer: 'iv' }] },
  { id: 'info', type: 'matchingInformation', sectionLetters: ['A', 'B', 'C'], items: [{ id: 'i1', answer: 'C' }] },
  { id: 'short', type: 'shortAnswer', maxWords: 2, items: [{ id: 's1', answer: 'stone' }] },
  { id: 'note', type: 'noteCompletion', mode: 'type', paragraphs: [{ id: 'p', parts: [{ id: 'b', type: 'blank', answer: 'bridge', maxWords: 1 }] }] },
  { id: 'table', type: 'table', columns: ['Item', 'Detail'], rows: [{ id: 'r', cells: [{ type: 'text', text: 'x' }, { type: 'blank', answer: 'town', maxWords: 1 }] }] }
] }
const full = { one: 'B', two: ['A', 'C'], tf: 'Not Given', gap: 'the river', match: { A: 'ii', B: 'iv' }, info: { i1: 'C' }, short: { s1: 'Stone' } }
let env, api, db
const call = (name, uid, data) => api[name].run({ auth: { uid, token: {} }, data })
const reading = (uid, action, data = {}) => call('selfStudyReading', uid, { masterId: 'm', packageId: 'p', writerId: first, generation: 0, action, ...data })
const fields = s => ({ attemptId: s.attemptId, revision: s.revision, writerEpoch: s.writerEpoch })
const draft = answers => ({ answers, studentNote: '', flaggedQuestions: [], highlights: [] })
const pilot = enabled => db.doc('selfStudySettings/readingPilot').set({ enabled, masterIds: ['m'] })
async function learner(uid) {
  await db.doc('users/' + uid).set({ role: 'student', status: 'approved', schoolId: '__individual__', accountType: 'individual' })
  await db.doc('selfStudyEntitlements/' + entitlementId(uid, 'p')).set({ schemaVersion: 1, userId: uid, packageId: 'p', source: 'admin_grant', status: 'active' })
}
async function homework(id) {
  const data = { ...source, schoolId, teacherId: 'teacher', assignedTo: [school] }
  await db.doc('readings/' + id).set(data)
  await db.doc('studentReadings/' + id).set(sanitizeReading(data))
  await db.doc('studentAccess/' + school + '_reading_' + id).set({ uid: school, studentId: school, contentType: 'reading',
    contentId: id, sourceCollection: 'readings', accessType: 'assignment', schoolId, status: 'active' })
}
before(async () => {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8081', 'Run via npm test')
  process.env.GCLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT = projectId
  process.env.FIREBASE_CONFIG = JSON.stringify({ projectId, storageBucket: projectId + '.appspot.com' })
  api = require('../functions/index.js')
  db = deps('firebase-admin/firestore').getFirestore()
  assert.equal(deps('firebase-admin/app').getApp().options.projectId, projectId)
  env = await initializeTestEnvironment({ projectId, firestore: { host: '127.0.0.1', port: 8081,
    rules: fs.readFileSync(path.resolve(__dirname, '../firestore.rules'), 'utf8') } })
  await env.clearFirestore()
  await db.doc('schools/' + schoolId).set({ status: 'active' })
  await db.doc('users/' + school).set({ role: 'student', status: 'approved', schoolId, accountType: 'institution', teacherId: 'teacher' })
  await db.doc('users/manager').set({ role: 'selfStudyManager', status: 'approved', accountType: 'platform', schoolId: '__platform__', scope: 'selfStudy' })
  await db.doc('masterContent/m').set({ schemaVersion: 1, status: 'draft', sourceType: 'institution', sourceCollection: 'readings', contentType: 'reading', content: source })
  await db.doc('selfStudyPackages/p').set({ schemaVersion: 1, status: 'active', accessType: 'free', priceMinor: 0, contentIds: ['m'] })
  await pilot(true)
})
after(async () => {
  if (env) await env.cleanup()
  if (db) await deps('firebase-admin/app').deleteApp(deps('firebase-admin/app').getApp())
})

test('B5: the same answers get the same score through the school and the individual flow', async () => {
  const cases = [
    full, {}, { ...full, two: ['A'] }, { ...full, two: ['A', 'B', 'C'] }, { ...full, two: ['A', 'A'] },
    { one: 'A', tf: 'not given', gap: 'a very long river', match: { A: 'iv', B: 'iv' }, info: {}, short: { s1: ' stone ' } },
    { ...full, note_p_b: 'bridge', table_r_1: 'town' }
  ]
  const scores = await Promise.all(cases.map(async (answers, i) => {
    const uid = 'parity-' + i
    await Promise.all([homework(uid), learner(uid)])
    const { result } = await call('submitReadingSecure', school, { readingId: uid, answers })
    const saved = await reading(uid, 'save', { ...fields(await reading(uid, 'start')), draft: draft(answers) })
    const own = await reading(uid, 'submit', fields(saved))
    assert.deepEqual(own.result, result, 'case ' + i)
    return result.correct
  }))
  assert.equal(scores[1], 0)
  assert.equal(scores[6], 11)
  assert.equal(new Set(scores).size > 3, true)
})

test('B5: school homework works the same with the individual pilot open or closed, without crossover', async () => {
  await learner('outsider')
  try {
    for (const enabled of [true, false]) {
      await pilot(enabled)
      const id = 'pilot-' + enabled
      await homework(id)
      await assert.rejects(call('submitReadingSecure', 'outsider', { readingId: id, answers: full }), denied)
      await assert.rejects(reading(school, 'list'), denied)
      await assert.rejects(reading(school, 'start'), denied)
      const [a, b] = await Promise.all([1, 2].map(() => call('submitReadingSecure', school, { readingId: id, answers: full })))
      assert.deepEqual(a.result, b.result)
      assert.equal(a.result.correct, 9)
      assert.equal((await db.collection('readingSubmissions').where('readingId', '==', id).get()).size, 1)
      const review = await call('getCompletedObjectiveReview', school, { type: 'reading', assignmentId: id })
      assert.match(JSON.stringify(review), /"answer":"river"/)
    }
    assert.equal((await db.collection('selfStudyAttempts').where('userId', '==', school).get()).size, 0)
    assert.equal((await db.collection('readingSubmissions').where('uid', '==', 'outsider').get()).size, 0)
  } finally { await pilot(true) }
})

test('B6: an exam the screen cannot show is refused before a use is spent, a running one still finishes', async () => {
  await Promise.all([learner('layout'), learner('layout-running')])
  const master = db.doc('masterContent/m')
  const without = (id, field) => source.questions.map(q => q.id === id ? { ...q, [field]: [] } : q)
  const running = await reading('layout-running', 'start')
  try {
    for (const patch of [{ headings: [] }, { questions: without('match', 'paragraphs') }, { questions: without('one', 'options') },
      { questions: without('table', 'columns') }, { questions: without('table', 'rows') }]) {
      await master.update({ content: { ...source, ...patch } })
      for (const action of ['prepare', 'start']) await assert.rejects(reading('layout', action), { code: 'failed-precondition' })
    }
    assert.equal((await db.collection('selfStudyReadingSlots').where('userId', '==', 'layout').get()).size, 0)
    assert.equal((await reading('layout-running', 'submit', fields(running))).status, 'submitted')
  } finally { await master.update({ content: source }) }
  assert.equal((await reading('layout', 'start')).status, 'active')
})

test('B5: closing the pilot blocks new starts while a running exam saves, submits and stays in history', async () => {
  await Promise.all([learner('running'), learner('waiting')])
  const state = await reading('running', 'start')
  try {
    await pilot(false)
    await assert.rejects(reading('waiting', 'start'), { code: 'failed-precondition' })
    assert.deepEqual((await reading('waiting', 'list')).available, [])
    const saved = await reading('running', 'save', { ...fields(state), draft: draft(full) })
    assert.equal(saved.saved, true)
    const done = await reading('running', 'submit', fields(saved))
    assert.equal((await reading('running', 'list')).attempts[0].result.correct, done.result.correct)
  } finally { await pilot(true) }
})

test('B5: a refund racing with a submission or a save leaves one consistent attempt and one returned use', async () => {
  await Promise.all(Array.from({ length: 6 }, async (_, i) => {
    const uid = 'refund-race-' + i
    await learner(uid)
    const saved = await reading(uid, 'save', { ...fields(await reading(uid, 'start')), draft: draft(full) })
    const action = i % 2 ? 'save' : 'submit'
    const [refund, other] = await Promise.allSettled([
      reading('manager', 'refund', { ...fields(saved), reason: 'technical incident' }),
      reading(uid, action, { ...fields(saved), ...(action === 'save' && { draft: draft({ one: 'A' }) }) })
    ])
    assert.equal(refund.status, 'fulfilled', refund.reason?.message)
    assert.equal(other.status, 'fulfilled', other.reason?.message)
    const attempt = (await db.doc('selfStudyAttempts/' + saved.attemptId).get()).data()
    assert.equal(attempt.status, 'refunded')
    if (action === 'save') assert.equal(other.value.saved, attempt.revision === 2)
    else assert.equal(Boolean(attempt.result), other.value.status === 'submitted')
    const slots = await db.collection('selfStudyReadingSlots').where('userId', '==', uid).get()
    assert.deepEqual(slots.docs.map(d => [d.get('used'), d.get('generation')]), [[0, 1]])
    assert.equal((await reading(uid, 'resume', fields(saved))).source, undefined)
    assert.equal((await reading(uid, 'start', { generation: 1 })).revision, 0)
  }))
})

test('B5: a takeover racing with a submission gives one result or one new writer, never both writers', async () => {
  await Promise.all(Array.from({ length: 4 }, async (_, i) => {
    const uid = 'takeover-race-' + i
    await learner(uid)
    const saved = await reading(uid, 'save', { ...fields(await reading(uid, 'start')), draft: draft(full) })
    const [taken, submitted] = await Promise.allSettled([
      reading(uid, 'takeover', { ...fields(saved), writerId: second, confirm: true }),
      reading(uid, 'submit', fields(saved))
    ])
    assert.equal(taken.status, 'fulfilled')
    if (submitted.status === 'fulfilled') {
      assert.equal(taken.value.status, 'submitted')
      assert.equal(taken.value.result.correct, 9)
    } else {
      assert.equal(submitted.reason.code, 'failed-precondition')
      assert.equal(taken.value.canWrite, true)
      assert.deepEqual(taken.value.draft.answers, full)
      assert.equal((await reading(uid, 'submit', { ...fields(taken.value), writerId: second })).result.correct, 9)
    }
  }))
})

test('B5: two learners on one library item keep separate attempts and cannot read them directly', async () => {
  await Promise.all([learner('ayse'), learner('bora')])
  const [a, b] = await Promise.all([reading('ayse', 'start'), reading('bora', 'start')])
  assert.notEqual(a.attemptId, b.attemptId)
  await reading('ayse', 'save', { ...fields(a), draft: draft({ one: 'B' }) })
  assert.deepEqual((await reading('bora', 'resume', fields(b))).draft.answers, {})
  for (const action of ['resume', 'save', 'submit', 'takeover']) {
    await assert.rejects(reading('bora', action, { ...fields(a), draft: action === 'save' ? draft({}) : undefined, confirm: true }), denied)
  }
  const client = env.authenticatedContext('ayse').firestore()
  for (const name of ['selfStudyAttempts', 'selfStudyReadingSources']) await assertFails(getDoc(doc(client, name, a.attemptId)))
  await assertFails(getDoc(doc(client, 'masterContent', 'm')))
})
