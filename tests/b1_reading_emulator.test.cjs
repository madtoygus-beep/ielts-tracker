'use strict'
// Use the actual callable handlers and rules, never a live Firebase project.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const fs = require('node:fs')
const path = require('node:path')
const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing')
const { doc, getDoc, setDoc } = require('firebase/firestore')
const { gradeReading, sanitizeReading } = require('../functions/lib/grading')
const deps = createRequire(path.resolve(__dirname, '../functions/package.json'))
const projectId = 'demo-maxima-b1-reading'
const schoolId = 'maxima'
const school = 'school-learner', individual = 'solo-learner'
const question = { id: 'q', type: 'mcq', mode: 'multi', options: ['One','Two','Three'], answers: ['A','C'] }
const source = { schoolId, teacherId: 'teacher', title: 'B1', questions: [question], assignedTo: [school] }
let env, api, db
before(async () => {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8081', 'Run via npm test')
  process.env.GCLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT = projectId
  process.env.FIREBASE_CONFIG = JSON.stringify({ projectId, storageBucket: projectId + '.appspot.com' })
  api = require('../functions/index.js')
  db = deps('firebase-admin/firestore').getFirestore()
  assert.equal(deps('firebase-admin/app').getApp().options.projectId, projectId)
  env = await initializeTestEnvironment({
    projectId, firestore: { host:'127.0.0.1', port:8081, rules:fs.readFileSync(path.resolve(__dirname, '../firestore.rules'), 'utf8') }
  })
  await env.clearFirestore()
  const profile = { role:'student', status:'approved', deleted:false }
  await Promise.all([
    db.doc('schools/' + schoolId).set({ status:'active' }),
    db.doc('users/' + school).set({ ...profile, schoolId, accountType:'institution', teacherId:'teacher' }),
    db.doc('users/' + individual).set({ ...profile, schoolId:'__individual__', accountType:'individual' })
  ])
})
after(async () => {
  if (env) await env.cleanup()
  if (db) await deps('firebase-admin/app').deleteApp(deps('firebase-admin/app').getApp())
})
const call = (name, uid, data) => api[name].run({ auth:{uid, token:{}}, data })
async function seed(id) {
  const access = db.doc('studentAccess/' + school + '_reading_' + id)
  await Promise.all([
    db.doc('readings/' + id).set(source),
    db.doc('studentReadings/' + id).set(sanitizeReading(source)),
    access.set({ uid:school, studentId:school, contentType:'reading', contentId:id,
      sourceCollection:'readings', accessType:'assignment', schoolId, status:'active' })
  ])
  return access
}
const submit = (uid, readingId, answers = ['A','C']) => call('submitReadingSecure',uid,{readingId,answers:{q:answers}})
const review = id => call('getCompletedObjectiveReview',school,{ type:'reading',assignmentId:id })
const details = id => call('getStudentVisibleResults',school,{mode:'detail',contentType:'reading',contentId:id})
const denied = {code:'permission-denied'}

test('B1: Reading projection hides the key and retains choice count, source and direct writes stay private',async()=>{
  const id = 'projection'
  await seed(id)
  const client = env.authenticatedContext(school).firestore()
  const projected = (await getDoc(doc(client,'studentReadings',id))).data().questions[0]
  assert.equal(projected.answerCount,2)
  assert.equal('answers' in projected,false)
  assert.deepEqual(question.answers,['A','C'])
  await assertFails(getDoc(doc(client,'readings',id)))
  await assertFails(setDoc(doc(client,'readingSubmissions',school+'_'+id),{uid:school,readingId:id}))
  await assert.rejects(review(id),denied)
  assert.equal((await details(id)).items.length,0)
})

test('B1: no crossover between school Reading and the paused individual endpoints',async()=>{
  const id='scope'
  await seed(id)
  const client = env.authenticatedContext(individual).firestore()
  await assertFails(getDoc(doc(client,'studentReadings',id)))
  await assertFails(getDoc(doc(client,'readings',id)))
  await assert.rejects(submit(individual,id),denied)
  for(const name of ['getStudentVisibleResults','getStudentSubmissionAttemptState']) {
    await assert.rejects(call(name,individual,{mode:'detail',contentType:'reading',contentId:id}),denied)
  }
  for(const name of ['getSelfStudyActivity','submitSelfStudyPractice']) {
    const data={masterId:id,answers:{q:['A']}}
    await assert.rejects(call(name,school,data),denied)
    await assert.rejects(call(name,individual,data),{code:'failed-precondition',message:/paused/i})
  }
  assert.equal((await db.collection('selfStudyAttempts').get()).empty,true)
  assert.equal((await db.doc('readingSubmissions/'+individual+'_'+id).get()).exists,false)
})

test('B1: concurrent submissions return one identical result, persisted answers and a gated review',async()=>{
  const id='double'
  const access=await seed(id)
  const submitted=await Promise.all([submit(school,id),submit(school,id,['B'])])
  assert.equal(submitted.filter(x=>x.alreadySubmitted===false).length,1)
  assert.deepEqual(submitted[0].result,submitted[1].result)
  const items=(await details(id)).items
  assert.equal(items.length,1)
  assert.equal(items[0].result.correct,submitted[0].result.correct)
  assert.equal(items[0].result.correct,items[0].answers.q.includes('B')?0:2)
  assert.deepEqual((await review(id)).source.questions[0].answers,question.answers)
  await assertFails(getDoc(doc(env.authenticatedContext(school).firestore(),'readingSubmissions',school+'_'+id)))
  await access.update({adminHidden:true})
  await assert.rejects(review(id),denied)
  await assert.rejects(details(id),denied)
  await assert.rejects(submit(school,id),denied)
  assert.equal((await db.doc('readingSubmissions/'+school+'_'+id).get()).exists,true)
})

test('B1: a teacher restart rejects an old draft, then accepts the current generation',async()=>{
  const id='restart'
  const access=await seed(id)
  await access.update({attemptGeneration:'new'})
  await assert.rejects(submit(school,id),{code:'failed-precondition'})
  const res=await call('submitReadingSecure',school,{readingId:id,attemptGeneration:'new',answers:{q:['A']}})
  assert.equal(res.result.correct,1)
  assert.equal(res.result.total,2)
})

test('B1: institutional multi-select grading gives partial credit and rejects extra or duplicate choices',()=>{
  for (const [input,expected] of [[['A','C'],2],[['A'],1],[['B'],0],[['A','B','C'],0],[['A','A'],0]]) {
    const result=gradeReading(source,{q:input},{institutionalScoring:true})
    assert.deepEqual([result.correct,result.total],[expected,2])
  }
})
