import policy from './helpers/academicRules.cjs'
// Step713: real-source Rules, local Firestore Emulator only, no cloud writes.
import test, { before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore'

const PROJECT='demo-maxima-p0b'
const EXPECTED_SHA=policy.RULES_SHA
const T='step713_teacher', OLD='step713_old_teacher', S='step713_student'
let env
const sha=p=>createHash('sha256').update(readFileSync(p)).digest('hex')
const ctx=id=>env.authenticatedContext(id).firestore()
const ref=(id,path)=>doc(ctx(id),path)

before(async()=>{
  assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^(127\.0\.0\.1|localhost):8081$/,'STOP: local emulator required')
  assert.equal(process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || PROJECT,PROJECT)
  policy.assertLocalAcademicProject(PROJECT)
  assert.equal(sha('firestore.rules'),EXPECTED_SHA,'STOP: Rules candidate changed')
  env=await initializeTestEnvironment({projectId:PROJECT,firestore:{host:'127.0.0.1',port:8081,rules:readFileSync('firestore.rules','utf8')}})
})
after(async()=>{if(env) await env.cleanup()})
beforeEach(async()=>{
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore()
    await setDoc(doc(db,'schools/maxima'),{status:'active'})
    for(const [id,role] of [[T,'teacher'],[OLD,'teacher'],[S,'student']]) {
      await setDoc(doc(db,`users/${id}`),{
        role,status:'approved',schoolId:'maxima',deleted:false,archived:false,
        teacherIds:[T,OLD]
      })
    }
    for(const [id,members] of [[T,[S]],[OLD,[]]]) {
      await setDoc(doc(db,`schools/maxima/teacherAcademicIndex/${id}`),{
        schemaVersion:1,source:'managed_active_classes',schoolId:'maxima',teacherId:id,activeStudentIds:members
      })
    }
    await setDoc(doc(db,'scores/transferred_manual'),{
      uid:S,studentId:S,schoolId:'maxima',teacherId:OLD,teacherIds:[OLD],
      addedBy:OLD,source:'manual',date:'2026-10-21',
      listening:6,reading:6,speaking:6,writing:5.5,overall:6
    })
    await setDoc(doc(db,'scores/legacy_teacher_score'),{
      uid:S,studentId:S,schoolId:'maxima',teacherId:OLD,teacherIds:[OLD],
      addedBy:OLD,source:'mock_test',mockTestId:'step713_mock',attemptNumber:1,
      writing:5.5,date:'2026-10-21',createdAt:'2026-10-21T00:00:00Z'
    })
  })
})
test('transferred student: newly admitted teacher updates existing band, preserves original score identity',async()=>{
  await assertFails(updateDoc(ref(T,'scores/legacy_teacher_score'),{
    writing:7,writingSource:'teacher',updatedBy:T,updatedAt:'2026-10-21T01:00:00Z'
  }))
  assert.equal((await getDoc(ref(T,'scores/legacy_teacher_score'))).data().writing,5.5)
  await assertSucceeds(updateDoc(ref(T,'scores/transferred_manual'),{
    writing:7,overall:6.5,updatedBy:T,updatedAt:'2026-10-21T01:00:00Z'
  }))
  const snap=await assertSucceeds(getDoc(ref(T,'scores/transferred_manual')))
  await assertFails(updateDoc(ref(OLD,'scores/transferred_manual'),{writing:6,overall:6}))
  assert.equal(snap.data().writing,7)
  assert.equal(snap.data().teacherId,OLD)
  assert.equal(snap.data().addedBy,OLD)
  assert.deepEqual(snap.data().teacherIds,[OLD])
  await assertFails(getDoc(ref(OLD,'scores/legacy_teacher_score')))
  console.log('STEP713_TRANSFER_SCORE_UPDATE ALLOWED IDENTITY_PRESERVED OLD_DENIED')
})
test('no teacher can rewrite score identity / source / moderation fields',async()=>{
  for(const fake of [
    {teacherId:T}, {uid:T}, {studentId:T}, {schoolId:'other'},
    {source:'manual'}, {mockTestId:'other'}, {attemptNumber:2},
    {excludedFromStats:true}
  ]) {
    const err=await assertFails(updateDoc(ref(T,'scores/legacy_teacher_score'),{
      writing:8,...fake
    }))
    assert.equal(String(err.code),'permission-denied')
    await assertFails(updateDoc(ref(T,'scores/transferred_manual'),{writing:7,overall:6.5,...fake,
      ...(fake.source ? {source:'mock_test'} : {})}))
  }
  const snap=await assertSucceeds(getDoc(ref(T,'scores/legacy_teacher_score')))
  assert.equal(snap.data().writing,5.5,'denied writes must not apply')
  console.log('STEP713_SCORE_TAMPER 8/8 DENIED UNCHANGED')
})
