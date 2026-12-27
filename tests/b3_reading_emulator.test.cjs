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
const { entitlementId } = require('../functions/lib/selfStudyAccess')
const projectId = 'demo-maxima-b3-reading'
const denied = { code: 'permission-denied' }
const conflict = { code: 'failed-precondition' }
const first = 'browser-1-unique-session', second = 'browser-2-unique-session'
const learner = { role: 'student', status: 'approved', schoolId: '__individual__', accountType: 'individual' }
const manager = { role: 'selfStudyManager', status: 'approved', accountType: 'platform', schoolId: '__platform__', scope: 'selfStudy' }
const content = { title: 'One', timeLimit: 32, questions: [
  { id: 'q', type: 'mcq', mode: 'single', options: ['One', 'Two'], answer: 'A' }
] }
const master = { schemaVersion: 1, status: 'draft', sourceType: 'institution', sourceCollection: 'readings', contentType: 'reading', content }
const settings = { enabled: true, masterIds: ['r'] }
const base = { masterId: 'r', packageId: 'p', writerId: first, generation: 0 }
const fields = state => ({ attemptId: state.attemptId, revision: state.revision, writerEpoch: state.writerEpoch })
const draft = answer => ({ answers: { q: answer }, studentNote: 'note', flaggedQuestions: ['q'], highlights: [] })
let app, db, env, api, packages
const call = (uid, action, data = {}) => api.run({ auth: uid ? { uid } : null, data: { ...base, action, ...data } })
const grant = (userId, packageId = 'p') => packages.grantSelfStudyPackage.run({ auth: { uid: 'manager' }, data: { userId, packageId } })
const attempt = state => db.doc('selfStudyAttempts/' + state.attemptId)
async function seed(uid) {
  await db.doc('users/' + uid).set(learner)
  await grant(uid)
}
before(async () => {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8081', 'Run via npm test')
  process.env.GCLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT = projectId
  app = initializeApp({ projectId })
  db = getFirestore(app)
  env = await initializeTestEnvironment({ projectId, firestore: { host: '127.0.0.1', port: 8081,
    rules: fs.readFileSync(path.resolve(__dirname, '../firestore.rules'), 'utf8') } })
  await env.clearFirestore()
  packages = require('../functions/lib/selfStudyPackages')
  api = require('../functions/lib/selfStudyReading').selfStudyReading
  await db.doc('users/manager').set(manager)
  await db.doc('users/school').set({ ...learner, schoolId: 'maxima', accountType: 'institution' })
  await db.doc('masterContent/r').set(master)
  for (const id of ['p', 'alternate']) {
    await db.doc('selfStudyPackages/' + id).set({ schemaVersion: 1, status: 'active', accessType: 'free', priceMinor: 0, contentIds: ['r'] })
  }
  await db.doc('selfStudySettings/readingPilot').set(settings)
})
after(async () => {
  if (env) await env.cleanup()
  if (app) await deleteApp(app)
})

test('B3: prepare checks eligibility without revealing questions or consuming an attempt', async () => {
  await seed('prepare')
  await assert.rejects(call(null, 'prepare'), { code: 'unauthenticated' })
  await assert.rejects(call('school', 'start'), denied)
  await assert.rejects(call('prepare', 'prepare', { packageId: 'alternate' }), denied)
  const prep = await call('prepare', 'prepare')
  assert.equal(prep.generation, 0)
  assert.equal(prep.durationMs, 32 * 60000)
  assert.doesNotMatch(JSON.stringify(prep), /questions|answer|passage/)
  for (const name of ['selfStudyAttempts', 'selfStudyReadingSlots', 'selfStudyReadingSources']) {
    assert.equal((await db.collection(name).get()).size, 0)
  }
})

test('B3: concurrent starts across packages share one deadline, writer, snapshot and debit', async () => {
  await seed('race')
  await grant('race', 'alternate')
  const [a, b] = await Promise.all([call('race', 'start'), call('race', 'start', { packageId: 'alternate', writerId: second })])
  assert.equal(a.attemptId, b.attemptId)
  assert.equal(a.deadlineMs, b.deadlineMs)
  assert.equal(a.deadlineMs - a.startedAtMs, 32 * 60000)
  assert.notEqual(a.canWrite, b.canWrite)
  assert.equal(a.source.questions[0].answer, undefined)
  assert.equal(a.writerId, undefined)
  await grant('race')
  const retry = await call('race', 'start')
  assert.equal(retry.attemptId, a.attemptId)
  assert.equal(retry.deadlineMs, a.deadlineMs)
  for (const name of ['selfStudyAttempts', 'selfStudyReadingSlots', 'selfStudyReadingSources']) {
    const rows = await db.collection(name).where('userId', '==', 'race').get()
    assert.equal(rows.size, 1)
    if (name === 'selfStudyReadingSlots') assert.equal(rows.docs[0].data().used, 1)
    const client = env.authenticatedContext('race').firestore()
    const ref = doc(client, rows.docs[0].ref.path)
    await assertFails(getDoc(ref))
    await assertFails(setDoc(ref, { userId: 'race' }))
  }
})

test('B3: saved revisions are idempotent, recoverable and protected from stale tabs', async () => {
  await seed('writer')
  const initial = await call('writer', 'start')
  const firstSave = { ...fields(initial), draft: draft('A') }
  const saved = await call('writer', 'save', firstSave)
  assert.equal(saved.revision, 1)
  assert.equal(saved.saved, true)
  assert.equal((await call('writer', 'save', firstSave)).revision, 1)
  await assert.rejects(call('writer', 'save', { ...firstSave, draft: draft('B') }), conflict)
  const peer = { writerId: second, ...fields(saved) }
  const restored = await call('writer', 'resume', peer)
  assert.deepEqual(restored.draft, draft('A'))
  assert.equal(restored.canWrite, false)
  await assert.rejects(call('writer', 'save', { ...peer, draft: draft('B') }), conflict)
  await assert.rejects(call('writer', 'takeover', peer), conflict)
  const switched = await call('writer', 'takeover', { ...peer, confirm: true })
  assert.equal(switched.writerEpoch, 2)
  const retry = await call('writer', 'takeover', { ...peer, confirm: true })
  assert.equal(retry.writerEpoch, switched.writerEpoch)
  assert.equal(switched.canWrite, true)
  await assert.rejects(call('writer', 'save', { ...fields(saved), draft: draft('B') }), conflict)
  await assert.rejects(call('writer', 'submit', fields(saved)), conflict)
  await assert.rejects(call('writer', 'takeover', { ...fields(saved), confirm: true }), conflict)
  const edited = await call('writer', 'save', { ...fields(switched), writerId: second, draft: draft('B') })
  assert.equal(edited.revision, 2)
  assert.deepEqual(edited.draft, draft('B'))
})

test('B3: a takeover confirmed while the other tab keeps saving returns the newest draft and locks that tab', async () => {
  await seed('busy')
  const initial = await call('busy', 'start')
  const seen = await call('busy', 'resume', { ...fields(initial), writerId: second })
  const newer = await call('busy', 'save', { ...fields(initial), draft: draft('A') })
  const switched = await call('busy', 'takeover', { ...fields(seen), writerId: second, confirm: true })
  assert.equal(switched.canWrite, true)
  assert.equal(switched.writerEpoch, 2)
  assert.equal(switched.revision, newer.revision)
  assert.deepEqual(switched.draft, draft('A'))
  await assert.rejects(call('busy', 'save', { ...fields(newer), draft: draft('B') }), conflict)
  // A third tab holding the previous epoch must look again before taking over.
  await assert.rejects(call('busy', 'takeover', { ...fields(newer), writerId: 'browser-3-unique-session', confirm: true }), conflict)
  assert.deepEqual((await attempt(initial).get()).data().draft, draft('A'))
})

test('B3: simultaneous saves from a single revision cannot silently overwrite each other', async () => {
  await seed('writes')
  const state = await call('writes', 'start')
  const pair = await Promise.allSettled(['A','B'].map(answer => call('writes', 'save', { ...fields(state), draft: draft(answer) })))
  assert.equal(pair.filter(x => x.status === 'fulfilled').length, 1)
  assert.equal(pair.find(x => x.status === 'rejected').reason.code, conflict.code)
  const stored = await call('writes', 'resume', fields(state))
  assert.equal(stored.revision, 1)
  assert.deepEqual(stored.draft, pair.find(x => x.status === 'fulfilled').value.draft)
})

test('B3: expiry of the grant, catalog edits and a closed pilot do not interrupt a started exam', async () => {
  await seed('active')
  await seed('new')
  const state = await call('active', 'start')
  const pilot = db.doc('selfStudySettings/readingPilot')
  try {
    await db.doc('selfStudyEntitlements/' + entitlementId('active', 'p')).update({ expiresAt: Timestamp.fromMillis(1) })
    await pilot.set({ enabled: false })
    await db.doc('masterContent/r').update({ 'content.questions': [{ ...content.questions[0], answer: 'B' }] })
    await assert.rejects(call('new', 'start'), conflict)
    await assert.rejects(call('new', 'prepare'), conflict)
    assert.equal((await call('active', 'start')).attemptId, state.attemptId)
    const saved = await call('active', 'save', { ...fields(state), draft: draft('A') })
    await assert.rejects(call('active', 'submit', fields(state)), conflict)
    await assert.rejects(call('active', 'submit', { ...fields(saved), answers: {} }), conflict)
    const pair = await Promise.all([call('active', 'submit', fields(saved)), call('active', 'submit', fields(saved))])
    assert.deepEqual(pair[0].result, pair[1].result)
    assert.equal(pair[0].result.correct, 1)
    assert.equal(pair[0].status, 'submitted')
    assert.equal((await call('active', 'start')).status, 'submitted')
    assert.equal((await db.collection('readingSubmissions').get()).size, 0)
  } finally {
    await db.doc('masterContent/r').set(master)
    await pilot.set(settings)
  }
})

test('B3: late answers never replace the last timely revision and retries return the same result', async () => {
  await seed('late')
  const initial = await call('late', 'start')
  const saved = await call('late', 'save', { ...fields(initial), draft: draft('A') })
  await attempt(saved).update({ deadlineMs: Date.now() - 1 })
  const [late, done] = await Promise.all([
    call('late', 'save', { ...fields(saved), draft: draft('B'), deadlineMs: Date.now() + 60000 }),
    call('late', 'submit', fields(saved))
  ])
  assert.equal(late.timedOut, true)
  assert.equal(late.saved, false)
  assert.equal(late.canWrite, false)
  assert.deepEqual(late.draft, draft('A'))
  assert.equal(late.result.correct, 1)
  assert.deepEqual(late.result, done.result)
  assert.deepEqual((await call('late', 'resume', fields(saved))).result, done.result)
})

test('B3: permissions are rechecked even if the caller knows a valid attempt ID', async () => {
  await seed('owner')
  await seed('stranger')
  const state = await call('owner', 'start')
  await db.doc('users/owner').update({ archived: true })
  for (const uid of ['owner', 'stranger', 'school']) {
    for (const action of ['resume', 'takeover', 'save', 'submit']) {
      await assert.rejects(call(uid, action, { ...fields(state), confirm: true, draft: draft('B') }), denied)
    }
  }
  assert.equal((await attempt(state).get()).data().revision, 0)
})

test('B3: concurrent technical refunds close one attempt and restore one use without stale starts', async () => {
  await seed('refund')
  const state = await call('refund', 'start')
  const request = { ...fields(state), reason: 'connection incident' }
  await assert.rejects(call('refund', 'refund', request), denied)
  await assert.rejects(call('manager', 'refund', { ...request, reason: '  ' }), { code: 'invalid-argument' })
  const [a, b] = await Promise.all([call('manager', 'refund', request), call('manager', 'refund', request)])
  assert.equal(a.refundedAtMs, b.refundedAtMs)
  assert.equal(a.approvedBy, 'manager')
  assert.equal(a.reason, request.reason)
  await assert.rejects(call('refund', 'start'), conflict)
  assert.equal((await call('refund', 'save', { ...fields(state), draft: draft('B') })).status, 'refunded')
  const prep = await call('refund', 'prepare')
  assert.equal(prep.generation, 1)
  const next = await call('refund', 'start', { generation: prep.generation })
  assert.notEqual(next.attemptId, state.attemptId)
  await call('manager', 'refund', request)
  assert.equal((await call('refund', 'start', { generation: 1 })).attemptId, next.attemptId)
})

test('B3: invalid or oversize drafts are rejected without altering stored answers', async () => {
  await seed('invalid')
  const state = await call('invalid', 'start')
  for (const answers of [[], { q: 'a'.repeat(250000) }, { q: { constructor: 'x' } }, { q: [['A']] }]) {
    await assert.rejects(call('invalid', 'save', { ...fields(state), draft: { answers } }), { code: 'invalid-argument' })
  }
  assert.equal((await attempt(state).get()).data().revision, 0)
})

test('B4: the exam list shows only startable content and history, without exam text or a debit', async () => {
  await seed('list')
  await assert.rejects(call('school', 'list'), denied)
  const pilot = db.doc('selfStudySettings/readingPilot')
  const fresh = await call('list', 'list')
  assert.deepEqual(fresh.available, [{ masterId: 'r', packageId: 'p', title: 'One', durationMs: 32 * 60000 }])
  assert.deepEqual(fresh.attempts, [])
  assert.equal((await db.collection('selfStudyReadingSlots').where('userId', '==', 'list').get()).size, 0)
  await db.doc('users/ungranted').set(learner)
  assert.deepEqual((await call('ungranted', 'list')).available, [])
  try {
    await pilot.set({ enabled: false, masterIds: ['r'] })
    assert.deepEqual((await call('list', 'list')).available, [])
  } finally { await pilot.set(settings) }
  const state = await call('list', 'start')
  const running = await call('list', 'list')
  assert.deepEqual(running.available, [])
  assert.equal(running.attempts[0].status, 'active')
  assert.equal(running.attempts[0].title, 'One')
  assert.deepEqual((await call('ungranted', 'list')).attempts, [])
  await attempt(state).update({ deadlineMs: Date.now() - 5000 })
  const ended = await call('list', 'list')
  assert.equal(ended.attempts[0].status, 'expired')
  assert.equal((await attempt(state).get()).data().status, 'active')
  assert.doesNotMatch(JSON.stringify([fresh, running, ended]), /questions|options|draft|answer/)
  await call('list', 'resume', fields(state))
  assert.deepEqual((await call('list', 'list')).attempts[0].result, { correct: 0, total: 1, band: 1 })
  await call('manager', 'refund', { ...fields(state), reason: 'technical incident' })
  const refunded = await call('list', 'list')
  assert.equal(refunded.attempts[0].status, 'refunded')
  assert.equal(refunded.available.length, 1)
})

test('B6: only a manager lists attempts, with scores and refund reasons but no answers', async () => {
  await db.doc('users/overview').set({ ...learner, name: 'Overview Learner', email: 'overview@example.test' })
  await grant('overview')
  const state = await call('overview', 'start')
  const saved = await call('overview', 'save', { ...fields(state), draft: { ...draft('A'), studentNote: 'private note' } })
  for (const uid of ['overview', 'school']) await assert.rejects(call(uid, 'attempts'), denied)
  await assert.rejects(call(null, 'attempts'), { code: 'unauthenticated' })
  // Records from the paused P4D practice have another shape and stay out.
  await db.doc('selfStudyAttempts/legacy').set({ schemaVersion: 1, userId: 'overview', contentType: 'reading', startedAtMs: Date.now() })
  const find = async () => {
    const { attempts, limited } = await call('manager', 'attempts')
    assert.equal(limited, false)
    assert.equal(attempts.some(a => a.attemptId === 'legacy'), false)
    assert.doesNotMatch(JSON.stringify(attempts), /private note|"answers"|"draft"|questions|writerId/)
    return attempts.find(a => a.attemptId === state.attemptId)
  }
  const running = await find()
  assert.equal(running.status, 'active')
  assert.deepEqual(running.learner, { uid: 'overview', name: 'Overview Learner', email: 'overview@example.test' })
  await call('overview', 'submit', fields(saved))
  assert.equal((await find()).result.correct, 1)
  await call('manager', 'refund', { attemptId: state.attemptId, reason: ' power cut ' })
  const refunded = await find()
  assert.equal(refunded.status, 'refunded')
  assert.equal(refunded.refund.reason, 'power cut')
  assert.equal(JSON.stringify((await call('overview', 'list')).attempts).includes('power cut'), false)
  await db.doc('selfStudyAttempts/legacy').delete()
})

test('B4: the answer key is released only with a submitted attempt, never while active or after a refund', async () => {
  await seed('key')
  const state = await call('key', 'start')
  const resumed = await call('key', 'resume', fields(state))
  for (const open of [state, resumed]) assert.equal(open.source.questions[0].answer, undefined)
  const done = await call('key', 'submit', fields(state))
  assert.equal(done.source.questions[0].answer, 'A')
  assert.equal((await call('key', 'resume', fields(state))).source.questions[0].answer, 'A')
  await assert.rejects(call('school', 'resume', fields(state)), denied)
  await call('manager', 'refund', { ...fields(state), reason: 'technical incident' })
  assert.equal((await call('key', 'resume', fields(state))).source, undefined)
  const again = await call('key', 'start', { generation: 1 })
  assert.equal(again.source.questions[0].answer, undefined)
})

test('B3: missing pilot selection or malformed keys never consume a use', async () => {
  await seed('bad')
  const pilot = db.doc('selfStudySettings/readingPilot')
  try {
    await pilot.set({ enabled: true, masterIds: [] })
    await assert.rejects(call('bad', 'start'), conflict)
    await pilot.set(settings)
    await db.doc('masterContent/r').update({ 'content.questions': [{ id: 'x', mode: 'multi', options: ['a','b'], answers: ['A','A'] }] })
    await assert.rejects(call('bad', 'start'), conflict)
    assert.equal((await db.collection('selfStudyReadingSlots').where('userId', '==', 'bad').get()).size, 0)
  } finally {
    await pilot.set(settings)
    await db.doc('masterContent/r').set(master)
  }
})

test('B3: an empty expired attempt scores zero and a completed result survives a refund', async () => {
  await seed('empty')
  const state = await call('empty', 'start')
  await attempt(state).update({ deadlineMs: Date.now() - 5000 })
  const result = await call('empty', 'resume', fields(state))
  assert.equal(result.result.correct, 0)
  assert.equal(result.timedOut, true)
  const receipt = await call('manager', 'refund', { ...fields(state), reason: 'technical incident' })
  assert.equal(receipt.attemptId, state.attemptId)
  const closed = await call('empty', 'resume', fields(state))
  assert.equal(closed.status, 'refunded')
  assert.deepEqual(closed.result, result.result)
})

test('B3: closing waits outside the transaction for a previously received revision, never admits late edits', async () => {
  await seed('boundary')
  const state = await call('boundary', 'start')
  const ref = attempt(state)
  await ref.update({ deadlineMs: Date.now() - 1 })
  const closing = call('boundary', 'save', { ...fields(state), draft: draft('B') })
  // Simulate the separate transaction of a pre-deadline save committing late.
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal((await ref.get()).data().status, 'active')
  await ref.update({ revision: 1, draft: draft('A') })
  const closed = await closing
  assert.equal(closed.saved, false)
  assert.equal(closed.timedOut, true)
  assert.deepEqual(closed.draft, draft('A'))
  assert.equal(closed.result.correct, 1)
})
