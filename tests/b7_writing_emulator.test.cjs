'use strict'
// Individual Writing and its AI report on the real callable handlers. Synthetic
// accounts in a demo project. The AI provider is replaced: no request leaves.
const { test, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const path = require('node:path')
const { entitlementId } = require('../functions/lib/selfStudyAccess')
const { CRITERIA_KEYS } = require('../functions/lib/aiWritingGrading')
const deps = createRequire(path.resolve(__dirname, '../functions/package.json'))
const projectId = 'demo-maxima-b7-writing', schoolId = 'maxima'
const denied = { code: 'permission-denied' }, refused = { code: 'failed-precondition' }, invalid = { code: 'invalid-argument' }
const first = 'browser-1-unique-session', second = 'browser-2-unique-session'
const image = 'data:image/png;base64,' + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(60, 3)]).toString('base64')
const writing = () => ({
  title: 'City parks', module: 'writing', contentType: 'full_writing', writingMode: 'full_writing', timeLimit: 45,
  task1Enabled: true, task2Enabled: true, modelAnswer: 'SECRET model text',
  task1: { title: 'Chart', prompt: 'Describe the chart.', image, imageName: 'chart.png' },
  task2: { title: 'Essay', prompt: 'Discuss both views.' },
  schoolId, visibility: 'school', createdBy: 'teacher', teacherId: 'teacher', assignedTo: ['someone']
})
const essay = 'Many people believe that parks improve city life because they offer clean air, quiet places and room to exercise for everyone living nearby.'
const long = { task1: 'The chart shows ' + essay, task2: essay }

let api, db, masterId
const realFetch = globalThis.fetch
const provider = { calls: [], reply: null }
const task = score => ({
  criteria: Object.fromEntries(CRITERIA_KEYS.map(key => [key, { band: score, explanation: 'Clear.', evidence: 'parks improve city life' }])),
  overview: 'A clear answer.', strengths: ['Clear view.'], priorities: ['Add examples.'], corrections: []
})
const output = report => ({ id: 'r1', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(report) }] }] })
const answered = () => new Response(JSON.stringify(output({ task1: task(6), task2: task(7) })), { status: 200 })

const call = (name, uid, data) => api[name].run({ auth: uid ? { uid, token: {} } : null, data })
const exam = (uid, action, data = {}) => call('selfStudyWriting', uid, { masterId, packageId: 'p', writerId: first, generation: 0, action, ...data })
const feedback = (uid, attemptId, action = 'get', more = {}) => call('selfStudyWritingFeedback', uid, { action, attemptId, ...more })
const fields = s => ({ attemptId: s.attemptId, revision: s.revision, writerEpoch: s.writerEpoch })
const draft = answers => ({ answers, studentNote: '', flaggedQuestions: [], highlights: [] })
const allow = (monthlyLimit = 50, enabled = true) => db.doc('selfStudySettings/writingAi').set({ enabled, monthlyLimit })
const usageDoc = () => db.doc('selfStudyAiUsage/writing_' + new Date().toISOString().slice(0, 7))
const used = async () => (await usageDoc().get()).data()?.requestCount || 0
const stored = async id => (await db.doc('selfStudyAttempts/' + id).get()).data()
async function learner(uid) {
  await db.doc('users/' + uid).set({ role: 'student', status: 'approved', schoolId: '__individual__', accountType: 'individual', name: uid })
  await db.doc('selfStudyEntitlements/' + entitlementId(uid, 'p')).set({ schemaVersion: 1, userId: uid, packageId: 'p', source: 'admin_grant', status: 'active' })
}
async function submitted(uid, answers = long) {
  await learner(uid)
  const saved = await exam(uid, 'save', { ...fields(await exam(uid, 'start')), draft: draft(answers) })
  return exam(uid, 'submit', fields(saved))
}

before(async () => {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8081', 'Run via npm test')
  process.env.GCLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT = projectId
  process.env.FIREBASE_CONFIG = JSON.stringify({ projectId, storageBucket: 'maxima-tracker.firebasestorage.app' })
  process.env.MAXIMA_OPENAI_API_KEY = 'sk-synthetic-key-for-tests-only'
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith('https://api.openai.com/')) return realFetch(url, options)
    provider.calls.push(JSON.parse(options.body))
    return provider.reply()
  }
  api = require('../functions/index.js')
  db = deps('firebase-admin/firestore').getFirestore()
  assert.equal(deps('firebase-admin/app').getApp().options.projectId, projectId)
  await realFetch(`http://127.0.0.1:8081/emulator/v1/projects/${projectId}/databases/(default)/documents`, { method: 'DELETE' })
  await db.doc('schools/' + schoolId).set({ status: 'active' })
  await db.doc('users/teacher').set({ role: 'teacher', status: 'approved', schoolId })
  await db.doc('users/pupil').set({ role: 'student', status: 'approved', schoolId, accountType: 'institution', teacherId: 'teacher' })
  await db.doc('users/manager').set({ role: 'selfStudyManager', status: 'approved', accountType: 'platform', schoolId: '__platform__', scope: 'selfStudy' })
  await db.doc('writingHomeworks/essay').set(writing())
  masterId = (await call('importMaximaToMasterContent', 'manager', { contentType: 'writing', sourceContentId: 'essay' })).masterId
  await db.doc('selfStudyPackages/p').set({ schemaVersion: 1, status: 'active', accessType: 'free', priceMinor: 0, contentIds: [masterId] })
})
beforeEach(async () => {
  provider.calls.length = 0
  provider.reply = answered
  await Promise.all([db.doc('selfStudySettings/writingPilot').set({ enabled: true, masterIds: [masterId] }), allow(), usageDoc().delete()])
})
after(async () => {
  globalThis.fetch = realFetch
  if (db) await deps('firebase-admin/app').deleteApp(deps('firebase-admin/app').getApp())
})

test('B7 Writing: stays closed without its own pilot, and the learner sees the tasks only', async () => {
  await learner('opens')
  await db.doc('selfStudySettings/writingPilot').delete()
  await assert.rejects(exam('opens', 'start'), refused)
  await db.doc('selfStudySettings/writingPilot').set({ enabled: true, masterIds: [masterId] })
  for (const uid of ['pupil', 'teacher', 'manager']) await assert.rejects(exam(uid, 'start'), denied, uid)
  assert.equal((await exam('opens', 'list')).available[0].durationMs, 45 * 60000)
  const state = await exam('opens', 'start')
  assert.deepEqual([state.source.task1.prompt, state.source.task1.image, state.source.task2.prompt], ['Describe the chart.', image, 'Discuss both views.'])
  assert.doesNotMatch(JSON.stringify(state), /SECRET|teacher|someone/)
  assert.equal(state.deadlineMs - state.startedAtMs, 45 * 60000)
})

test('B7 Writing: one use, one writer, saved text only, and a refundable attempt', async () => {
  await learner('flow')
  const start = await exam('flow', 'start')
  for (const answers of [{ task3: 'x' }, { task1: ['x'] }, { task1: { a: 'x' } }, { task1: 'x'.repeat(50001) }, { task2: 'x'.repeat(80001) }]) {
    await assert.rejects(exam('flow', 'save', { ...fields(start), draft: draft(answers) }), invalid)
  }
  const saved = await exam('flow', 'save', { ...fields(start), draft: draft({ task1: 'İki kelime', task2: 'three  short\nwords' }) })
  assert.equal((await exam('flow', 'start', { writerId: second })).canWrite, false)
  await assert.rejects(exam('flow', 'save', { ...fields(saved), writerId: second, draft: draft({ task1: 'other' }) }), refused)
  await assert.rejects(exam('flow', 'submit', { ...fields(saved), answers: { task1: 'unsaved' } }), refused)
  const done = await exam('flow', 'submit', fields(saved))
  assert.deepEqual(done.result, { task1Words: 2, task2Words: 3, band: null })
  assert.equal((await exam('flow', 'start')).status, 'submitted')
  assert.deepEqual((await exam('flow', 'list')).attempts[0].result, done.result)
  const row = (await exam('manager', 'attempts')).attempts.find(a => a.attemptId === done.attemptId)
  assert.deepEqual(row.result, done.result)
  assert.doesNotMatch(JSON.stringify(row), /kelime|short/)
  await exam('manager', 'refund', { attemptId: done.attemptId, reason: 'test' })
  await assert.rejects(feedback('flow', done.attemptId), denied)
  assert.equal((await exam('flow', 'start', { generation: 1 })).status, 'active')
})

test('B7 Writing: time decides, and the last saved text can still get feedback', async () => {
  await learner('late')
  const saved = await exam('late', 'save', { ...fields(await exam('late', 'start')), draft: draft(long) })
  await assert.rejects(feedback('late', saved.attemptId, 'request'), denied)
  await db.doc('selfStudyAttempts/' + saved.attemptId).update({ deadlineMs: Date.now() - 5000 })
  const done = await exam('late', 'resume', { attemptId: saved.attemptId })
  assert.deepEqual([done.status, done.timedOut, done.draft.answers], ['submitted', true, long])
  assert.equal((await feedback('late', saved.attemptId, 'request')).status, 'completed')
})

test('B7 Writing: an exam that could never be assessed is refused before a use is spent', async () => {
  await learner('broken')
  const ref = db.doc('masterContent/' + masterId), { content } = (await ref.get()).data()
  try {
    for (const change of [{ 'content.task1.image': '' }, { 'content.task1.image': 'https://example.com/a.png' }, { 'content.task1.prompt': ' ' },
      { 'content.task2.prompt': '' }, { 'content.contentType': 'letter' }, { 'content.timeLimit': 0 }]) {
      await ref.update(change)
      for (const action of ['prepare', 'start']) await assert.rejects(exam('broken', action), refused, JSON.stringify(change))
      await ref.update({ content })
    }
    // One task: the time and the words follow the task that is shown.
    const { timeLimit: _, ...rest } = content
    await ref.update({ content: { ...rest, contentType: 'task2_only' } })
    const start = await exam('broken', 'start')
    assert.equal(start.deadlineMs - start.startedAtMs, 40 * 60000)
    const saved = await exam('broken', 'save', { ...fields(start), draft: draft(long) })
    assert.equal((await exam('broken', 'submit', fields(saved))).result.task1Words, 0)
  } finally { await ref.update({ content }) }
  assert.equal((await feedback('broken', (await exam('broken', 'list')).attempts[0].attemptId, 'request')).report.estimatedBand, 7)
  assert.deepEqual([provider.calls.length, provider.calls[0].input[1].content.length], [1, 1])
})

test('B7 Writing: feedback is off until its own switch is on, and reading it never costs anything', async () => {
  const { attemptId } = await submitted('waits')
  await db.doc('selfStudySettings/writingAi').delete()
  const off = { status: 'not_started', canRequest: false, requestsLeft: 2 }
  for (const setting of [null, { enabled: false, monthlyLimit: 5 }, { enabled: true }, { enabled: true, monthlyLimit: 0 }, { enabled: true, monthlyLimit: '9' }]) {
    if (setting) await db.doc('selfStudySettings/writingAi').set(setting)
    for (const action of ['get', 'request']) assert.deepEqual(await feedback('waits', attemptId, action), off, JSON.stringify(setting))
  }
  await allow()
  assert.equal((await feedback('waits', attemptId)).canRequest, true)
  assert.deepEqual([provider.calls.length, await used()], [0, 0])
})

test('B7 Writing: one report per attempt, however often it is asked for', async () => {
  const { attemptId } = await submitted('asks')
  let release
  provider.reply = () => new Promise(resolve => { release = () => resolve(answered()) })
  const running = feedback('asks', attemptId, 'request')
  while (!release) await new Promise(resolve => setTimeout(resolve, 20))
  for (const action of ['get', 'request']) assert.deepEqual(await feedback('asks', attemptId, action), { status: 'processing', canRequest: false })
  release()
  const done = await running
  assert.deepEqual([done.status, done.report.estimatedBand, done.canRequest], ['completed', 6.5, false])
  assert.deepEqual(await feedback('asks', attemptId, 'request'), done)
  assert.deepEqual(await feedback('asks', attemptId), done)
  assert.deepEqual([provider.calls.length, await used()], [1, 1])
  assert.equal((await exam('asks', 'list')).attempts[0].result.band, 6.5)
  // What is sent: the two tasks and answers, stored nowhere else, and no identity.
  const sent = JSON.stringify(provider.calls[0])
  assert.match(sent, /parks improve city life/)
  assert.equal(provider.calls[0].store, false)
  assert.doesNotMatch(sent, /asks|SECRET|teacher/)
  // The school's credits, quota and reports are not involved.
  for (const name of ['aiWritingMonthlyUsage', 'aiWritingCreditOperations', 'aiWritingEvaluations', 'aiWritingStudentAccess', 'writingSubmissions']) {
    assert.equal((await db.collection(name).get()).size, 0, name)
  }
})

test('B7 Writing: a failed request counts, may be repeated once and never repeats itself', async () => {
  const { attemptId } = await submitted('fails')
  const seen = [], log = console.error
  console.error = (...args) => seen.push(args.join(' '))
  try {
    provider.reply = () => new Response('{"error":"parks improve city life"}', { status: 500 })
    assert.deepEqual(await feedback('fails', attemptId, 'request'), { status: 'failed', canRequest: true, requestsLeft: 1 })
    // A report about a text the learner never wrote is not shown.
    provider.reply = () => new Response(JSON.stringify(output({ task1: null, task2: task(12) })), { status: 200 })
    assert.deepEqual(await feedback('fails', attemptId, 'request'), { status: 'failed', canRequest: false, requestsLeft: 0 })
  } finally { console.error = log }
  await feedback('fails', attemptId, 'request')
  assert.deepEqual([provider.calls.length, await used()], [2, 2])
  assert.equal(seen.length, 2)
  assert.doesNotMatch(seen.join(), /parks/)
})

test('B7 Writing: a report that was made is not lost, or paid for again, when saving it fails', async () => {
  const { attemptId } = await submitted('hiccup')
  let failures = 2
  provider.reply = () => {
    db.runTransaction = function (...args) {
      if (failures-- > 0) return Promise.reject(Object.assign(new Error('unavailable'), { code: 14 }))
      return Object.getPrototypeOf(this).runTransaction.apply(this, args)
    }
    return answered()
  }
  try { assert.equal((await feedback('hiccup', attemptId, 'request')).report.estimatedBand, 6.5) } finally { delete db.runTransaction }
  assert.deepEqual([failures, provider.calls.length, await used()], [-1, 1, 1])
})

test('B7 Writing: an interrupted request can be repeated, and its late reply cannot replace the new one', async () => {
  const { attemptId } = await submitted('lost')
  let release
  provider.reply = () => new Promise(resolve => { release = () => resolve(answered()) })
  const old = feedback('lost', attemptId, 'request')
  while (!release) await new Promise(resolve => setTimeout(resolve, 20))
  await db.doc('selfStudyAttempts/' + attemptId).update({ 'evaluation.leaseUntilMs': Date.now() - 1 })
  assert.deepEqual(await feedback('lost', attemptId), { status: 'failed', canRequest: true, requestsLeft: 1 })
  provider.reply = () => new Response(JSON.stringify(output({ task1: task(5), task2: task(5) })), { status: 200 })
  assert.equal((await feedback('lost', attemptId, 'request')).report.estimatedBand, 5)
  release()
  assert.equal((await old).report.estimatedBand, 5)
  assert.equal((await stored(attemptId)).result.band, 5)
})

test('B7 Writing: the monthly limit covers all learners together and has a fixed ceiling', async () => {
  const ids = {}
  for (const uid of ['m1', 'm2', 'm3']) ids[uid] = (await submitted(uid)).attemptId
  await allow(2)
  const results = await Promise.all(Object.entries(ids).map(([uid, id]) => feedback(uid, id, 'request')))
  assert.deepEqual(results.map(r => r.status).sort(), ['completed', 'completed', 'not_started'])
  assert.deepEqual([provider.calls.length, await used()], [2, 2])
  const [left] = Object.entries(ids).filter((_, i) => results[i].status === 'not_started')
  await allow(100000)
  for (const requestCount of [60, -1, 'many']) {
    await usageDoc().set({ requestCount })
    assert.equal((await feedback(left[0], left[1], 'request')).canRequest, false, String(requestCount))
  }
  await usageDoc().set({ requestCount: 59 })
  assert.equal((await feedback(left[0], left[1], 'request')).status, 'completed')
  assert.equal(await used(), 60)
})

test('B7 Writing: short, foreign, returned and malformed requests never reach the provider', async () => {
  const { attemptId } = await submitted('short', { task1: 'too short', task2: Array(20).fill('word').join(' ') })
  assert.deepEqual(await feedback('short', attemptId, 'request'), { status: 'too_short', canRequest: false })
  const own = (await submitted('owner')).attemptId
  await assert.rejects(feedback(null, own, 'request'), { code: 'unauthenticated' })
  for (const uid of ['short', 'pupil', 'teacher', 'manager']) await assert.rejects(feedback(uid, own, 'request'), denied, uid)
  await assert.rejects(feedback('owner', own, 'request', { answer: 'x' }), invalid)
  await assert.rejects(feedback('owner', own, 'delete'), invalid)
  await assert.rejects(feedback('owner', 'none', 'request'), denied)
  await db.doc('users/owner').update({ permanentDeleteInProgress: true })
  await assert.rejects(feedback('owner', own, 'request'), denied)
  await db.doc('users/owner').update({ permanentDeleteInProgress: false })
  assert.deepEqual([provider.calls.length, await used()], [0, 0])
  // Returned while the report is being made: nothing is saved on it.
  let release
  provider.reply = () => new Promise(resolve => { release = () => resolve(answered()) })
  const running = feedback('owner', own, 'request')
  while (!release) await new Promise(resolve => setTimeout(resolve, 20))
  await exam('manager', 'refund', { attemptId: own, reason: 'test' })
  release()
  await assert.rejects(running, denied)
  assert.equal((await stored(own)).evaluation.report, undefined)
})

test('B7 Writing: everything stored about a learner is where account deletion looks', async () => {
  const { attemptId } = await submitted('leaves')
  await feedback('leaves', attemptId, 'request')
  for (const name of ['selfStudyAttempts', 'selfStudyReadingSources', 'selfStudyReadingSlots']) {
    assert.equal((await db.collection(name).where('userId', '==', 'leaves').get()).size, 1, name)
  }
  assert.equal((await db.collection('selfStudyAiUsage').get()).docs.every(d => !JSON.stringify(d.data()).includes('leaves')), true)
})
