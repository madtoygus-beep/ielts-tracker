'use strict'
// The mock test is submitted through the real callable handler, never a live project.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const path = require('node:path')
const deps = createRequire(path.resolve(__dirname, '../functions/package.json'))
const projectId = 'demo-maxima-b6-mock'
const schoolId = 'maxima', uid = 'mock-learner', outsider = 'other-learner'
const typed = (id, answer) => ({ id, type: 'fitb', question: 'x', answer, maxWords: 1 })
const base = { schoolId, teacherId: 'teacher', createdBy: 'teacher' }
let api, db

before(async () => {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8081', 'Run via npm test')
  process.env.GCLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT = projectId
  process.env.FIREBASE_CONFIG = JSON.stringify({ projectId, storageBucket: projectId + '.appspot.com' })
  api = require('../functions/index.js')
  db = deps('firebase-admin/firestore').getFirestore()
  assert.equal(deps('firebase-admin/app').getApp().options.projectId, projectId)
  const profile = { role: 'student', status: 'approved', deleted: false, schoolId, accountType: 'institution', teacherId: 'teacher' }
  await Promise.all([
    db.doc('schools/' + schoolId).set({ status: 'active' }),
    db.doc('users/' + uid).set(profile),
    db.doc('users/' + outsider).set(profile),
    db.doc('readings/r').set({ ...base, title: 'R', questions: [typed('q1', 'insects'), typed('q2', 'stone')] }),
    db.doc('listenings/l').set({ ...base, title: 'L', parts: [{ id: 'p', questions: [typed('q1', 'Ireland'), typed('q2', 'seven')] }] }),
    db.doc('writingHomeworks/w').set({ ...base, title: 'W', task1Prompt: 'One', task2Prompt: 'Two' })
  ])
})
after(async () => {
  if (db) await deps('firebase-admin/app').deleteApp(deps('firebase-admin/app').getApp())
})

const submit = (mockTestId, who = uid, reading = ['İnsects', 'stone'], listening = ['İreland', 'seven']) =>
  api.submitMockSecure.run({ auth: { uid: who, token: {} }, data: {
    mockTestId,
    readingAnswers: { r: { q1: reading[0], q2: reading[1] } },
    listeningAnswers: { l__p__q1: listening[0], l__p__q2: listening[1] },
    writingAnswers: { task1: 'one two', task2: 'three four five' }
  } })
async function seed(id) {
  await Promise.all([
    db.doc('mockTests/' + id).set({ ...base, title: 'M', listeningId: 'l', readingIds: ['r'], writingId: 'w', assignedTo: [uid] }),
    db.doc(`studentAccess/${uid}_mock_${id}`).set({ uid, studentId: uid, contentType: 'mock', contentId: id,
      sourceCollection: 'mockTests', accessType: 'assignment', schoolId, status: 'active' })
  ])
}

test('mock: a submitted exam keeps Turkish keyboard marks, the Writing task and the score record', async () => {
  await seed('m1')
  const sent = await submit('m1')
  assert.equal(sent.alreadySubmitted, false)
  assert.deepEqual([sent.result.reading.correct, sent.result.reading.total], [2, 2])
  assert.deepEqual([sent.result.listening.correct, sent.result.listening.total], [2, 2])
  assert.deepEqual([sent.result.writing.status, sent.result.writing.task1WordCount, sent.result.writing.task2WordCount],
    ['pending_review', 2, 3])
  const saved = (await db.doc(`mockSubmissions/${uid}_m1`).get()).data()
  assert.deepEqual(saved.result, sent.result)
  assert.deepEqual(saved.writingAnswers, { task1: 'one two', task2: 'three four five' })
  const score = (await db.doc(`scores/${uid}_m1`).get()).data()
  assert.deepEqual([score.reading, score.listening, score.writing], [sent.result.reading.band, sent.result.listening.band, ''])
})

test('mock: wrong answers stay wrong, a repeat keeps the first result and others are refused', async () => {
  await seed('m2')
  const first = await submit('m2', uid, ['ansects', 'stone'], ['Iceland', 'seven'])
  assert.deepEqual([first.result.reading.correct, first.result.listening.correct], [1, 1])
  const again = await submit('m2')
  assert.equal(again.alreadySubmitted, true)
  assert.deepEqual(again.result, first.result)
  await assert.rejects(submit('m2', outsider), { code: 'permission-denied' })
  assert.equal((await db.doc(`mockSubmissions/${outsider}_m2`).get()).exists, false)
})
