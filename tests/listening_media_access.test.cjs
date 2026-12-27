'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createPrivateListeningMediaService } = require('../functions/lib/p0bPrivateListeningMedia')
class Fault extends Error {
  constructor(code,message) { super(message); this.code = code }
}

// Existing media is delivered in authenticated chunks, never by direct SDK read.
test('assigned Listening audio and map reach the learner only while access is current', async () => {
  const paths = {
    audio: 'listening-audios/teacher1/clip.mp3',
    map: 'listening-map-images/teacher1/map.png'
  }
  const docs = {
    'users/student1': { role:'student', schoolId:'maxima' },
    'listenings/lesson1': { schoolId:'maxima', createdBy:'teacher1', audioStoragePath:paths.audio,
      questions:[{id:'q1',type:'map',mapImageStoragePath:paths.map}] }
  }
  let assigned = true
  const downloads = []
  const serve = createPrivateListeningMediaService({
    HttpsError:Fault,
    db:{ doc:path=>({ get:async()=>({id:path.split('/')[1],exists:!!docs[path],data:()=>docs[path]}) }) },
    schoolIdOf:data=>data.schoolId,
    requireStudent:async req=>({uid:req.auth.uid,schoolId:docs['users/student1'].schoolId}),
    requireAvailableStudentSource:async ({student,contentId,contentType})=>{
      assert.equal(student.uid,'student1')
      assert.equal(contentId,'lesson1')
      assert.equal(contentType,'listening')
      if (!assigned) throw new Fault('permission-denied','Removed assignment')
    },
    bucket:{file:path=>({
      getMetadata:async()=>[{contentType:path===paths.audio?'audio/mpeg':'image/png',size:3,
        metadata:{schoolId:'maxima',createdBy:'teacher1'}}],
      download:async range=>{ downloads.push({path,...range}); return [Buffer.from('abc')] }
    })}
  })
  for (const asset of ['audio','map']) {
    const request = { auth:{uid:'student1'}, data:{listeningId:'lesson1',asset,...(asset==='map'?{questionId:'q1'}:{})} }
    assigned=true
    const chunk=await serve(request)
    assert.equal(chunk.base64,'YWJj')
    assert.deepEqual(downloads.at(-1),{path:paths[asset],start:0,end:2})
    docs['users/student1'].schoolId='other'
    await assert.rejects(serve(request),{code:'permission-denied'})
    docs['users/student1'].schoolId='maxima'
    assigned=false
    await assert.rejects(serve(request),{code:'permission-denied'})
  }
  assert.equal(downloads.length,2)
})
