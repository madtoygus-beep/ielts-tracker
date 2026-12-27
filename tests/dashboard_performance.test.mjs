import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { attachDashboardAttempts } from '../functions/lib/dashboardAttempts.js'
import { planDashboardAttempts } from '../src/services/dashboardAttempts.js'

const configs = { reading: { submissionCollection: 'readingSubmissions', parentFields: ['readingId'] } }
function scenario(ids, open = []) {
  const rows = ids.map(id => ({ id: 'student_'+id, readingId: id }))
  const batches = []
  const input = {
    uid: 'student', configs, visible: { reading: new Set(ids) },
    byCollection: { readingSubmissions: rows },
    controlPath: (type, id) => type + '/' + id,
    db: {
      doc: path => path,
      getAll: async (...paths) => {
        assert.deepEqual(paths.pop(), {fieldMask:['status']})
        batches.push(paths)
        return paths.map(path => ({
          exists: open.includes(path),
          data: () => ({status:'open',answers:'private'})
        }))
      }
    }
  }
  return {input,rows,batches}
}

test('dashboard batches visible closed attempts, keeps reopened ones on the original endpoint',async()=>{
  const ids = ['closed','retake','hidden','legacy']
  const {input,rows,batches}=scenario(ids,['reading/retake'])
  input.visible.reading.delete('hidden')
  rows[3].id='old-random-id'
  await attachDashboardAttempts(input)
  assert.deepEqual(batches,[['reading/closed','reading/retake']])
  const plan=planDashboardAttempts('student','reading',ids.filter(id=>id!=='hidden').map(id=>({id})),rows)
  assert.deepEqual(plan.pending,['retake','legacy'])
  assert.deepEqual(plan.closed.closed,{open:false,currentSubmissionId:'student_closed'})
  assert.equal(rows[2].closedAttemptFor,undefined)
  assert.doesNotMatch(JSON.stringify(rows),/private|answers/)
})

test('large histories bound each batch and never request one callable per closed result',async()=>{
  const ids=Array.from({length:321},(_,i)=>'id'+i)
  const {input,rows,batches}=scenario(ids)
  await attachDashboardAttempts(input)
  assert.deepEqual(batches.map(batch=>batch.length),[150,150,21])
  assert.deepEqual(planDashboardAttempts('student','reading',ids.map(id=>({id})),rows).pending,[])
})

test('legacy vocabulary aliases, unknown users and old-server responses do not bypass the status check',()=>{
  const items=[{id:'Test'},{id:'other'}]
  const records=[{id:'other_Test',testId:'Test',closedAttemptFor:'Test'}]
  for(const row of [...records,{id:'student_Test',vocabularyId:'test'},{id:'student_Test',homeworkId:'Test'}]){
    assert.deepEqual(planDashboardAttempts('student','vocabulary',items,[row]).pending,['Test'])
  }
  assert.deepEqual(planDashboardAttempts(null,'vocabulary',items,records).pending,[])
})

test('teacher waits for a confirmed write, then reconciles just one item off the save path',()=>{
  const src=readFileSync('src/pages/TeacherDashboard.jsx','utf8')
  const save=src.slice(src.indexOf('const saveAssignments ='),src.indexOf('const closeAssignmentManagerAfterSave ='))
  assert.match(save,/await setContentStudentAccessCall\(scopedAssignment\)[\s\S]*response.data\?\.ok !== true[\s\S]*void refreshOneAssignment\(key\)/)
  assert.doesNotMatch(save,/refreshCanonicalAssignmentSnapshot/)
  assert.match(save,/await setSponsoredPolicyCall[\s\S]*await getSponsoredPolicyCall/)
})

test('admin subscribes only to the expanded learner and cleans up on unmount',()=>{
  const src=readFileSync('src/pages/AdminDashboard.jsx','utf8')
  assert.doesNotMatch(src,/onSnapshot\(collection\(db, 'scores'\)/)
  assert.match(src,/useEffect\(\(\) => onSnapshot\(\s*query\(collection\(db, 'scores'\), where\('uid', '==', uid\)\)/)
  assert.equal(src.match(/<AdminMockHistory key=\{u.id\}/g)?.length,2)
})

test('assignment reads never swallow a mixed write or a legacy full roster payload',async()=>{
  const {runInNewContext}=await import('node:vm')
  const server=readFileSync('functions/index.js','utf8')
  const route=server.slice(server.indexOf('exports.setContentStudentAccess ='),server.indexOf('// Stage 16G-I4C:'))
  const api={}
  runInNewContext(route,{
    exports:api,onCall:fn=>fn,readContentStudentAccess:()=> 'read',
    readManagedAssignmentSnapshot:()=> 'snapshot',
    p8cAssignmentService:{write:()=> 'validate delta'}
  })
  const call=data=>api.setContentStudentAccess({data})
  assert.equal(call({operation:'snapshot',items:[]}), 'snapshot')
  assert.equal(call({operation:'read',contentId:'test',contentType:'reading'}), 'read')
  for(const payload of [{changes:[]},{studentIds:[]},{operation:'snapshot',items:[],changes:[]},
    {operation:'read',studentIds:[]},{operation:'invalid'}]) assert.equal(call(payload),'validate delta')
})
