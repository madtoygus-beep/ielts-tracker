import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { claimSpeakingRecording, clearSpeakingRecording, createSpeakingRecorderStopGuard, createSpeakingRecorderWatch, withSpeakingAudioTimeout } from '../../src/services/speakingRecorderLifecycle.js'
import { answerWav, limitWav, wavFromBase64, wavIsDead, wavSeconds } from '../../src/services/speakingAudio.js'

const require = createRequire(import.meta.url)
const parser = require('@babel/parser')
const flush = async () => { for (let i=0;i<8;i++) await Promise.resolve() }
function clock() {
  let id = 0
  const pending = new Map()
  return { setTimeout(fn) { pending.set(++id,fn); return id }, clearTimeout(key) { pending.delete(key) },
    fireNext() { const [key,fn] = pending.entries().next().value || []; assert.ok(fn,'timer is scheduled'); pending.delete(key); fn() },
    get size() { return pending.size } }
}

test('native error already inactive still finalizes if the stop event never arrives', async () => {
  const timers=clock(), events=[]
  const recorder={state:'inactive',stop(){throw Error('must not stop an inactive recorder')}}
  createSpeakingRecorderStopGuard(recorder,{timers,onError:()=>events.push('error'),onStop:()=>events.push('stop')})
  recorder.onerror(Error('interrupted'))
  assert.deepEqual(events,['error']);timers.fireNext();assert.deepEqual(events,['error','stop'])
  recorder.onstop();recorder.onerror(Error('late'));assert.deepEqual(events,['error','stop'])
})

test('final native data arrives before normal stop processing and cancels fallback', () => {
  const timers=clock(), events=[]
  const recorder={state:'recording',stop(){this.state='inactive';events.push('last-data');this.onstop()}}
  const control=createSpeakingRecorderStopGuard(recorder,{timers,onError:()=>{},onStop:()=>events.push('processed')})
  control.stop();assert.deepEqual(events,['last-data','processed']);assert.equal(timers.size,0)
  control.stop();assert.equal(events.length,2)
})

test('a paused recorder can be stopped and disposed screens ignore stale errors', () => {
  const timers=clock();let stops=0,errors=0
  const recorder={state:'paused',stop(){stops++;this.state='inactive'}}
  const control=createSpeakingRecorderStopGuard(recorder,{timers,onStop:()=>{stops++},onError:()=>{errors++}})
  control.stop();assert.equal(stops,1);control.dispose();assert.equal(timers.size,0)
  recorder.onerror(Error('late'));recorder.onstop();assert.equal(stops,1);assert.equal(errors,0)
})

test('hung conversion times out and late completion cannot turn it into success', async () => {
  const timers=clock();let resolve
  const converting=withSpeakingAudioTimeout(()=>new Promise(done=>{resolve=done}),{timers})
  await flush();timers.fireNext();await assert.rejects(converting,/took too long/)
  resolve(new Blob(['late WAV']));await flush();assert.equal(timers.size,0)
})

test('successful conversion returns normally and releases its timer', async () => {
  const timers=clock(), blob=new Blob(['synthetic WAV'])
  assert.equal(await withSpeakingAudioTimeout(async()=>blob,{timers}),blob)
  assert.equal(timers.size,0)
})

test('acknowledging an answer from a remounted screen invalidates its old raw-audio owner',()=>{
  const old=claimSpeakingRecording('old-mount-key')
  assert.equal(old.isCurrent(),true)
  clearSpeakingRecording('old-mount-key')
  assert.equal(old.isCurrent(),false)
})

function componentRecorderFixture(encode,{startError=false}={}) {
  // Execute the actual component record() closure with refs and fake native
  // events. No React renderer, browser permissions, Firebase or real audio.
  const source=fs.readFileSync(new URL('../../src/components/speaking/SpeakingSession.jsx',import.meta.url),'utf8')
  const ast=parser.parse(source,{sourceType:'module',plugins:['jsx']})
  const component=ast.program.body.find(n=>n.type==='ExportDefaultDeclaration').declaration
  const declaration=component.body.body.find(n=>n.type==='VariableDeclaration'&&n.declarations.some(d=>d.id.name==='record'))
  const expression=declaration.declarations.find(d=>d.id.name==='record').init
  const phaseRef={current:'check'}
  let error='',blob=null,notice=''
  const timers=clock(),saved=new Map(),instances=[]
  const refs={phaseRef,watch:{current:null},probe:{current:null},asked:{current:false},cutShort:{current:''},parts:{current:[]},spokenBefore:{current:0},stream:{current:null},offset:{current:0},resumedRecording:{current:null},currentRef:{current:null},micStarting:{current:false},busy:{current:false},recorder:{current:null},recorderControl:{current:null},recordingOwner:{current:null},live:{current:true},recordingStarted:{current:0},interrupted:{current:false},finishedEarly:{current:false},attemptRef:{current:{id:'fake',nextIndex:0,mode:'practice',questions:[{}]}},rawKey:{current:null}}
  const context={...refs,Blob,teacherReview:true,getMic:async()=>({}),runtime:{now:()=>123,recorder:()=>{const instance={state:'inactive',mimeType:'audio/webm',start(){if(startError)throw Error('Native microphone could not start');this.state='recording'},stop(){this.state='inactive'}};instances.push(instance);return instance}},
    setRecordedSeconds:()=>{},key:()=> 'fake-key',outbox:async(key,value)=>{if(value===undefined)return saved.get(key);saved.set(key,value)},setNotice:n=>{notice=n},setError:e=>{error=e},setBlob:b=>{blob=b},setChecked:()=>{},setPhase:p=>{phaseRef.current=p},setNoSound:()=>{},encode,createSpeakingRecorderWatch,answerWav,limitWav,wavFromBase64,wavIsDead:async wav=>wav.size>44&&wavIsDead(wav),wavSeconds,claimSpeakingRecording,clearSpeakingRecording,
    createSpeakingRecorderStopGuard:(instance,options)=>createSpeakingRecorderStopGuard(instance,{...options,timers}),
    withSpeakingAudioTimeout:operation=>withSpeakingAudioTimeout(operation,{timers}),
    wavHasSignal:async()=>true,upload:async()=>{throw Error('practice must not auto-upload')}}
  // The component's own small helpers, in the same scope as record().
  const own=name=>component.body.body.flatMap(n=>n.type==='VariableDeclaration'?n.declarations:[]).find(d=>d.id.name===name).init
  for(const name of ['clock','spoken','beforeDeadline','dropMic','stop','interrupt','nothingRecorded','saveKept'])vm.runInNewContext(name+' = '+source.slice(own(name).start,own(name).end),context)
  vm.runInNewContext('record = '+source.slice(expression.start,expression.end),context)
  for(const name of ['recover','retry']){
    const variable=component.body.body.find(n=>n.type==='VariableDeclaration'&&n.declarations.some(d=>d.id.name===name)).declarations.find(d=>d.id.name===name).init
    vm.runInNewContext(name+' = '+source.slice(variable.start,variable.end),context)
  }
  context.attempt=refs.attemptRef.current
  Object.defineProperty(context,'blob',{get:()=>blob})
  return {context,timers,instances,saved,get phase(){return phaseRef.current},get error(){return error},get notice(){return notice},get blob(){return blob}}
}

test('component interruption plus stalled decoder reaches recovery, keeps raw audio, and permits a new practice recording', async () => {
  let finishDecode
  const f=componentRecorderFixture(()=>new Promise(resolve=>{finishDecode=resolve}))
  await f.context.record(false)
  const instance=f.instances[0]
  instance.ondataavailable({data:new Blob(['synthetic recorded portion'])})
  instance.onerror(Error('native microphone interrupted'))
  assert.equal(instance.state,'inactive');assert.equal(f.phase,'processing')
  instance.onstop();await flush() // Native stop starts decode, cancels fallback.
  f.timers.fireNext();await flush() // Decode timeout must unlock recovery.
  assert.equal(f.phase,'recovery');assert.match(f.error,/took too long/)
  assert.equal(f.saved.get('fake-key').kind,'raw')
  assert.equal(await f.saved.get('fake-key').blob.text(),'synthetic recorded portion')
  assert.equal(f.blob,null)
  await f.context.record(false)
  assert.equal(f.instances.length,2);assert.equal(f.phase,'recording')
  finishDecode(new Blob(['late WAV']));await flush()
  assert.equal(f.phase,'recording');assert.equal(f.blob,null)
})

test('component normal native stop enters processing and preserves practice preview behavior', async () => {
  const wav=new Blob(['synthetic WAV'])
  const f=componentRecorderFixture(async()=>wav)
  await f.context.record(false)
  const instance=f.instances[0]
  instance.ondataavailable({data:new Blob(['synthetic source'])})
  instance.state='inactive'
  const complete=instance.onstop()
  assert.equal(f.phase,'processing')
  await complete;assert.equal(f.phase,'preview');assert.equal(f.blob,wav)
  assert.equal(f.saved.get('fake-key').kind,'raw')
})

test('missing-stop fallback never uploads partial audio and preserves a delayed final data chunk',async()=>{
  let encodes=0
  const f=componentRecorderFixture(async()=>{encodes++;return new Blob(['WAV'])})
  await f.context.record(false)
  const instance=f.instances[0]
  instance.ondataavailable({data:new Blob(['first-'])})
  instance.onerror(Error('native microphone interrupted'))
  f.timers.fireNext();await flush()
  assert.equal(f.phase,'recovery');assert.equal(encodes,0)
  // Final data arrives after the 1.5-second missing-stop watchdog.
  instance.ondataavailable({data:new Blob(['final'])});instance.onstop();await flush()
  assert.equal(await f.saved.get('fake-key').blob.text(),'first-final')
  assert.equal(f.blob,null);assert.equal(f.phase,'recovery');assert.equal(encodes,0)
})

test('an old recorder cannot overwrite a newer recording under the same answer key or mutate its UI',async()=>{
  const f=componentRecorderFixture(()=>new Promise(()=>{}))
  await f.context.record(false)
  const old=f.instances[0]
  old.ondataavailable({data:new Blob(['old-first'])});old.onerror(Error('interrupted'))
  f.timers.fireNext();await flush()
  await f.context.record(false)
  const current=f.instances[1]
  current.ondataavailable({data:new Blob(['new-recording'])})
  old.ondataavailable({data:new Blob(['late-old-final'])});old.onstop();await flush()
  assert.equal(await f.saved.get('fake-key').blob.text(),'new-recording')
  assert.equal(f.phase,'recording');assert.equal(f.blob,null)
})

test('late raw audio is still salvaged after unmount, but never after its answer was acknowledged',async()=>{
  const f=componentRecorderFixture(()=>new Promise(()=>{}))
  await f.context.record(false)
  const instance=f.instances[0]
  instance.ondataavailable({data:new Blob(['first-'])})
  f.context.live.current=false;f.context.recorderControl.current.dispose()
  instance.ondataavailable({data:new Blob(['final'])});await flush()
  assert.equal(await f.saved.get('fake-key').blob.text(),'first-final')
  f.context.recordingOwner.current.release()
  f.saved.delete('fake-key')
  instance.ondataavailable({data:new Blob(['too-late'])});await flush()
  assert.equal(f.saved.has('fake-key'),false)
})

test('synchronous native start failure returns mic test to check and an answer to recovery',async()=>{
  for(const testing of [true,false]){
    const f=componentRecorderFixture(async()=>new Blob(['WAV']),{startError:true})
    await f.context.record(testing)
    assert.equal(f.phase,testing?'check':'recovery')
    assert.match(f.error,/could not start/)
    assert.equal(f.context.micStarting.current,false);assert.equal(f.timers.size,0)
  }
})

test('retry cannot publish an older converted snapshot when final raw data arrives during conversion',async()=>{
  let finishDecode
  const f=componentRecorderFixture(()=>new Promise(resolve=>{finishDecode=resolve}))
  await f.context.record(false)
  const instance=f.instances[0]
  instance.ondataavailable({data:new Blob(['first-'])});instance.onerror(Error('interrupted'))
  f.timers.fireNext();await flush()
  const retrying=f.context.retry();await flush()
  assert.equal(f.phase,'processing');assert.equal(f.context.busy.current,true)
  instance.ondataavailable({data:new Blob(['final'])})
  finishDecode(new Blob(['obsolete partial WAV']));await retrying
  assert.equal(f.phase,'recovery');assert.equal(f.blob,null)
  assert.match(f.error,/More recording data/)
  assert.equal(await f.saved.get('fake-key').blob.text(),'first-final')
  assert.equal(f.context.busy.current,false)
})

test('a new stream midway through a timed mock marks only the interrupted answer', async () => {
  const f = componentRecorderFixture(async () => new Blob(['WAV']))
  f.context.attemptRef.current.mode = 'mock'
  const flags = []
  f.context.upload = async (_audio, interrupted) => flags.push(interrupted)
  f.context.resumedRecording.current = { index: 0 }
  for (const question of [f.context.resumedRecording.current, { index: 1 }]) {
    f.context.currentRef.current = question
    await f.context.record(false)
    const instance = f.instances.at(-1)
    instance.ondataavailable({ data: new Blob(['source']) })
    instance.state = 'inactive'
    await instance.onstop()
  }
  assert.deepEqual(flags, [true, false])
})

test('only the school screen speaks of a teacher when a recording was interrupted', async () => {
  const missing = 'Recording resumed during a timed answer. Earlier audio may be missing.'
  for (const [teacherReview, expected] of [[true, missing + ' This answer will be flagged for teacher review.'], [false, missing]]) {
    const f = componentRecorderFixture(async () => new Blob(['WAV']))
    f.context.teacherReview = teacherReview
    f.context.resumedRecording.current = f.context.currentRef.current = { index: 0 }
    await f.context.record(false)
    assert.equal(f.notice, expected)
  }
  assert.match(fs.readFileSync(new URL('../../src/components/speaking/SpeakingSession.jsx', import.meta.url), 'utf8'), /teacherReview=true,/)
})

// B29: a timed Mock answer on the component's own functions.
function mockAnswer({ deadline = 100000 } = {}) {
  const wav = (seconds, value = 1000) => new Blob([new Uint8Array(44), Int16Array.from({ length: seconds * 16000 }, () => value)])
  const f = componentRecorderFixture(async part => wav(part.size, f.level)), sent = []
  f.level = 1000; f.now = 0; f.sent = sent; f.wav = wav
  f.context.runtime.now = () => f.now
  f.context.minimumRecording = 1
  Object.assign(f.context.attemptRef.current, { mode: 'mock', questions: [{ seconds: 20 }] })
  f.context.currentRef.current = { deadline }
  f.context.upload = async (blob, interrupted, early) => { sent.push([blob && wavSeconds(blob), interrupted, early]) }
  // One byte of synthetic source stands for one second of sound.
  f.speak = seconds => { f.now += seconds * 1000; if (seconds) f.instances.at(-1).ondataavailable({ data: new Blob(['x'.repeat(seconds)]) }) }
  f.end = async () => { const instance = f.instances.at(-1); instance.state = 'inactive'; await instance.onstop() }
  return f
}

test('B29 a Mock recording that ends by itself is kept, never sent, and can go on as one flagged answer', async () => {
  const f = mockAnswer()
  await f.context.record(); f.speak(5); await f.end()
  assert.deepEqual([f.phase, f.sent, wavSeconds(f.blob)], ['recovery', [], 5])
  assert.match(f.error, /stopped recording.*portion is kept/)
  await f.context.record(false, true); f.speak(4)
  assert.equal(f.saved.get('fake-key').before.length, 1) // A reload would still find both parts.
  f.context.finishedEarly.current = true; f.context.stop(); await f.end()
  assert.deepEqual(f.sent, [[9, true, true]])
})

test('B29 a Mock recording asked to stop is sent as it is', async () => {
  const f = mockAnswer()
  await f.context.record(); f.speak(6); f.context.stop(); await f.end()
  assert.deepEqual(f.sent, [[6, false, false]])
})

test('B29 a lost microphone, missing audio or digital silence is never sent by itself', async () => {
  let f = mockAnswer()
  await f.context.record(); f.speak(3); f.context.interrupt('The microphone was disconnected.'); await f.end()
  assert.deepEqual([f.phase, f.sent, f.context.interrupted.current], ['recovery', [], true])
  assert.match(f.error, /disconnected.*portion is kept/)
  // Nothing arrived at all: the message must not claim that anything is kept.
  f = mockAnswer()
  await f.context.record(); f.speak(0); f.context.interrupt('The browser stopped recording.'); await f.end()
  assert.deepEqual([f.phase, f.sent, f.blob], ['recovery', [], null])
  assert.match(f.error, /No audio was recorded/); assert.doesNotMatch(f.error, /kept/)
  f = mockAnswer(); f.level = 0
  await f.context.record(); f.speak(6); f.context.stop(); await f.end()
  assert.deepEqual([f.phase, f.sent, wavSeconds(f.blob)], ['recovery', [], 6])
  assert.match(f.error, /No sound reached/)
})

test('B29 retrying without audio never sends an empty answer, before or after the time ends', async () => {
  for (const now of [0, 200000]) {
    const f = mockAnswer()
    f.now = now
    await f.context.retry()
    assert.deepEqual([f.phase, f.sent], ['recovery', []])
    assert.match(f.error, now ? /Continue without audio/ : /Record now/)
  }
})

test('B29 a microphone that is ready only after the question ended starts nothing and keeps earlier audio', async () => {
  const f = mockAnswer({ deadline: 20000 })
  const late = async () => { f.now = 21000; return {} }
  f.context.getMic = late
  await assert.rejects(f.context.record(), /ended before the microphone was ready.*Nothing was recorded/)
  assert.equal(f.instances.length, 0)
  f.now = 0; f.context.getMic = async () => ({})
  await f.context.record(); f.speak(5); await f.end()
  f.context.getMic = late
  await assert.rejects(f.context.record(false, true), /earlier recording is kept/)
  assert.deepEqual([f.instances.length, wavSeconds(f.blob), f.context.parts.current.length], [1, 5, 1])
  await f.context.retry()
  assert.deepEqual(f.sent, [[5, true, false]])
})
