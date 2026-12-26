import test from 'node:test'
import assert from 'node:assert/strict'
import { previousSection, resumeSection, chooseDraft } from '../src/services/mockDraft.js'
import mod from '../functions/lib/mockDraft.js'
const sections = ['intro','listening-0','prepare-reading','reading-0','reading-1','prepare-writing','writing-task1','writing-task2','speaking','review'].map(key => ({ key }))
test('the intro and locked skills can never be a previous destination', () => {
  assert.equal(previousSection(3, i => i === 0), null)
  assert.equal(previousSection(6, i => i === 0), null)
  assert.equal(previousSection(4, i => i === 3), 3)
  assert.equal(previousSection(7, i => i === 6), 6)
})
test('repair legacy saves stranded at Start and in locked Listening', () => {
  const reading = { readingStarted:true, listeningLocked:true, maxUnlockedSectionIndex:4 }
  for (const sectionIndex of [0,1,2,100]) assert.equal(resumeSection(sections,{ ...reading, sectionIndex }),4)
  assert.equal(resumeSection(sections,{ ...reading, sectionIndex:0, writingStarted:true, maxUnlockedSectionIndex:6 }),6)
  assert.equal(resumeSection(sections,{ sectionIndex:0 }),0)
})
test('a saved Speaking receipt resumes at Review and never restarts recording', () => {
  assert.equal(resumeSection(sections,{ sectionIndex:8, speakingAttempt:{ id:'saved' } }),9)
  assert.equal(resumeSection(sections,{ sectionIndex:9, writingLocked:true, maxUnlockedSectionIndex:9 }),8)
})
test('reconcile offline edits, dropped acknowledgements and conflicting devices', () => {
  const r = { revision:'v2',payload:JSON.stringify({ sectionIndex:3 }) }
  const saved = { sectionIndex:4, sync:{ base:'v1', dirty:true } }
  assert.equal(chooseDraft(saved,r),'conflict')
  assert.equal(chooseDraft({ ...saved,sync:{ base:'v1' } },r).sectionIndex,3)
  assert.equal(chooseDraft({ ...saved,sync:{ pending:'v2' } },r).sectionIndex,4)
  assert.equal(chooseDraft(saved,null),saved)
  assert.equal(chooseDraft(null,r).sectionIndex,3)
})
function fake() {
  const docs = new Map()
  class Fault extends Error { constructor(code,message) { super(message); this.code=code } }
  const service = mod.createMockDraft({
    db:{ doc:k=>k, runTransaction:f=>f({
      get:k=>({ exists:docs.has(k), data:()=>docs.get(k),id:k.split('/')[1] }),
      set:(k,v)=>docs.set(k,v)
    }) },
    requireStudent:async()=>({ uid:'student',schoolId:'s' }),requireStudentAttemptSource:async()=>{},
    assertDocumentId:x=>x,attemptControlId:()=> 'key', HttpsError:Fault,
    assertCurrent:async ({generation})=>{if(generation!=='live') throw new Fault('failed-precondition','stale')},
    findCurrentSubmissionRecord:async()=>({ ref:'mockSubmissions/student_id' })
  })
  const save = { op:'save',revision:'first-revision',base:'',payload:JSON.stringify({
    sectionIndex:1,updatedAt:new Date().toISOString(),writingAnswers:{},listeningAnswers:{},readingAnswers:{} }) }
  return {docs,save,call:patch=>service({ data:{ mockId:'id',generation:'live',attempt:1,...patch } })}
}
test('a retried write is idempotent and a stale writer cannot replace it',async()=>{
  const {call,save}=fake()
  await call(save);await call(save)
  await assert.rejects(call({...save,revision:'other-revision'}),{code:'already-exists'})
  assert.equal((await call({op:'read'})).revision,save.revision)
  await call({...save,base:save.revision,revision:'next-revision'})
})
test('reject an empty intro, stale generation and late writes after submission',async()=>{
  const {call,save,docs}=fake()
  await assert.rejects(call({...save,payload:'{}'}),{code:'invalid-argument'})
  await assert.rejects(call({...save,generation:'old'}),{code:'failed-precondition'})
  docs.set('mockSubmissions/student_id',{attemptNumber:1})
  await assert.rejects(call(save),{code:'failed-precondition'})
  await assert.rejects(call({...save,attempt:2}),{code:'failed-precondition'})
  docs.set('submissionAttemptControls/key',{status:'open',uid:'student',contentId:'id',schoolId:'s',contentType:'mock',baseSubmissionId:'student_id',nextAttemptNumber:2})
  await call({...save,attempt:2})
  assert.equal(docs.get('mockDrafts/key').attempt,2)
})

test('submit cannot delete an updated draft, including on a reopened mock', async () => {
  const tx = { get:async () => ({ data:() => ({ revision:'second', attempt:2, generation:'g' }) }) }
  const check = (version, attempt = 2, generation = 'g') =>
    mod.checkMockSubmissionDraft(tx, 'ref', version, attempt, generation, Error)
  await assert.rejects(check('first'), /failed-precondition/)
  await assert.rejects(check(''), /failed-precondition/)
  await check('second')
  await check('', 3)
  await check('', 2, 'reset')
  await check(undefined)
})
