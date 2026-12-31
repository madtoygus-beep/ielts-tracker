import { useAttemptGeneration } from '../../hooks/useAttemptGeneration'
import { useExamConfirm } from '../../hooks/useExamConfirm'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { auth } from '../../firebase'
import { speakingApi, speakingTime } from '../../services/speakingApi'
import { browserSpeakingRuntime } from '../../services/speakingRecorderRuntime'
import { createSpeakingNarrator } from '../../services/speakingNarrator'
import { claimSpeakingRecording, clearSpeakingRecording, createSpeakingRecorderStopGuard, createSpeakingRecorderWatch, requestSpeakingMicrophone, withSpeakingAudioTimeout } from '../../services/speakingRecorderLifecycle'
import { answerWav, wavFromBase64, wavFromBlob, wavHasSignal, wavIsDead, wavSeconds, limitWav, blobBase64, outbox } from '../../services/speakingAudio'
import SpeakingTestLayout from './SpeakingTestLayout'

const NO_REPLY='The server did not answer in time. Keep this page open, check your connection and try again.'
export default function SpeakingSession({taskId,mockId,title,config,mode,onComplete,api=speakingApi,teacherReview=true,runtime=browserSpeakingRuntime,encode=wavFromBlob}) {
  const attemptGeneration = useAttemptGeneration()
  const [narrator] = useState(createSpeakingNarrator)
  const [attempt,setAttempt]=useState(null),[phase,updatePhase]=useState('check'),[error,setError]=useState('')
  const [devices,setDevices]=useState([]),[deviceId,setDeviceId]=useState(''),[checked,setChecked]=useState(false)
  const [blob,setBlob]=useState(null),[url,setUrl]=useState(''),[seconds,setSeconds]=useState(0),[recordedSeconds,setRecordedSeconds]=useState(0)
  const [current,setCurrent]=useState(null),[readQuestions,setReadQuestions]=useState(runtime===browserSpeakingRuntime),[notice,setNotice]=useState('')
  const [opening,setOpening]=useState(false),[noSound,setNoSound]=useState(false),[canContinue,setCanContinue]=useState(false)
  const recorder=useRef(null),stream=useRef(null),recordingStarted=useRef(0)
  const recorderControl=useRef(null)
  const recordingOwner=useRef(null)
  const watch=useRef(null),probe=useRef(null)
  const asked=useRef(false),cutShort=useRef('') // Who ended the recording: the learner or clock, or a fault.
  const parts=useRef([]),spokenBefore=useRef(0) // This answer's recordings from before an interruption.
  const live=useRef(true),busy=useRef(false),offset=useRef(0),phaseRef=useRef(phase),attemptRef=useRef(attempt)
  const currentRef=useRef(current),rawKey=useRef(null),interrupted=useRef(false),finishedEarly=useRef(false)
  // The refs are set together with their state, never from a later render: on a slow
  // phone that would put back a step that is already over.
  const setPhase=value=>{phaseRef.current=value;updatePhase(value)}
  // A browser confirm() would stop the clock and the recording checks behind it.
  const [ask,confirmDialog]=useExamConfirm(phase)
  const key=a=>`${auth.currentUser?.uid||'local-demo'}:${a.id}:${a.nextIndex}`
  const clock=()=>runtime.now()+offset.current
  const spoken=()=>spokenBefore.current+(runtime.now()-recordingStarted.current)/1000
  useEffect(()=>{live.current=true;return()=>{
    live.current=false;recorderControl.current?.dispose();if(['recording','paused'].includes(recorder.current?.state))recorder.current.stop();stream.current?.getTracks().forEach(t=>t.stop());narrator.stop()
  }},[narrator])
  // Object URLs are external browser resources, created and revoked with the Blob lifecycle.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(()=>{if(!blob){setUrl('');return}const value=URL.createObjectURL(blob);setUrl(value);return()=>URL.revokeObjectURL(value)},[blob])
  const getMic=async(timeoutMs=20000)=>{
    if(!runtime.available())throw Error('This browser does not support microphone recording. Try a current Safari or Chrome browser.')
    if(stream.current?.getAudioTracks().some(t=>t.readyState==='live'&&!t.muted))return stream.current
    stream.current?.getTracks().forEach(t=>t.stop());stream.current=null
    const request=audio=>requestSpeakingMicrophone(()=>runtime.getUserMedia({audio}),{timeoutMs})
    let mic
    try{mic=await request(deviceId?{deviceId:{exact:deviceId}}:true)}
    catch(e){
      if(!deviceId||!['NotFoundError','OverconstrainedError'].includes(e.name))throw e
      mic=await request(true);if(live.current){setDeviceId('');setNotice('The selected microphone is not available. The default microphone is used.')}
    }
    if(!live.current){mic.getTracks().forEach(t=>t.stop());throw Error('Recording screen was closed.')}
    stream.current=mic
    mic.getAudioTracks().forEach(t=>t.addEventListener('ended',()=>{if(stream.current===mic)interrupt('The microphone was disconnected.')}))
    // The list only fills the selector. Recording never waits for it.
    Promise.resolve().then(()=>runtime.enumerateDevices()).then(all=>{if(live.current)setDevices(all.filter(d=>d.kind==='audioinput'))}).catch(()=>{})
    return mic
  }
  // The next recording asks for the microphone again instead of reusing a faulty one.
  const dropMic=()=>{stream.current?.getTracks().forEach(t=>t.stop());stream.current=null}
  const stop=()=>{asked.current=true;recorderControl.current?.stop()}
  // A fault ended the recording. What was recorded is kept, never sent by itself.
  const interrupt=reason=>{
    if(asked.current||!['recording','testing'].includes(phaseRef.current))return
    interrupted.current=true;cutShort.current=cutShort.current||reason
    if(phaseRef.current==='recording')setPhase('processing')
    recorderControl.current?.stop()
  }
  const beforeDeadline=()=>{const a=attemptRef.current,c=currentRef.current;return Boolean(c&&(a?.mode==='mock'||a?.timedPart2)&&clock()<c.deadline-500)}
  const handleTeacherRestart=error=>{
    if(!/teacher restarted|newer Speaking attempt/i.test(error?.message||''))return false
    // Preserve old outbox blobs under their old attempt ID; the next start
    // resolves the server's new head instead of retrying that closed session.
    if(recorder.current){recorderControl.current?.dispose();recorder.current.onstop=null;if(['recording','paused'].includes(recorder.current.state))recorder.current.stop()}
    stream.current?.getTracks().forEach(track=>track.stop());narrator.stop()
    if(!mockId)sessionStorage.removeItem(`speaking-active-${auth.currentUser?.uid}-${taskId}`)
    rawKey.current=null;attemptRef.current=null;currentRef.current=null;parts.current=[]
    recordingOwner.current?.release()
    setAttempt(null);setCurrent(null);setBlob(null);setChecked(false);setPhase('check')
    setError('Your teacher restarted this attempt. Check your microphone, then start the fresh attempt.')
    return true
  }
  const micStarting=useRef(false)
  const resumedRecording=useRef(null)
  const record=async(test=false,continuing=false)=>{
    if(micStarting.current||['recording','testing'].includes(phaseRef.current))return
    micStarting.current=true
    let mic
    try{mic=await getMic(!test&&attemptRef.current?.mode==='mock'?10000:20000)}finally{micStarting.current=false}
    if(!live.current)return
    const timed=!test&&(attemptRef.current?.mode==='mock'||attemptRef.current?.timedPart2)
    if(timed&&clock()>=currentRef.current?.deadline){
      // Too late to record. Audio from before the wait stays as it is.
      dropMic()
      throw Error('The time for this question ended before the microphone was ready. '+(parts.current.length?'Your earlier recording is kept. Save it to go on.'
        :attemptRef.current.mode==='mock'?'Nothing was recorded. Choose Continue without audio to go on.':'Nothing was recorded. Record this question again.'))
    }
    recordingStarted.current=runtime.now()
    const before=continuing?parts.current:[]
    parts.current=before
    interrupted.current=continuing||!test && !!resumedRecording.current && resumedRecording.current===currentRef.current
    asked.current=false;cutShort.current='';setNoSound(false)
    if(interrupted.current&&!continuing)setNotice('Recording resumed during a timed answer. Earlier audio may be missing.'+(teacherReview?' This answer will be flagged for teacher review.':''))
    finishedEarly.current=false;setRecordedSeconds(0)
    if(!continuing)spokenBefore.current=0
    const instance=runtime.recorder(mic);recorder.current=instance
    const recordingChunks=[]
    let stopped=false,finishEarly=false
    const a=attemptRef.current;rawKey.current=!test&&a?key(a):null
    const answerKey=rawKey.current
    recordingOwner.current?.release()
    const owner=answerKey?claimSpeakingRecording(answerKey):null
    recordingOwner.current=owner
    const currentRecording=()=>recorder.current===instance
    const limit=test?0:a?.questions[a.nextIndex]?.seconds
    const convert=part=>withSpeakingAudioTimeout(()=>encode(part,limit?{maxSeconds:limit}:undefined))
    watch.current=createSpeakingRecorderWatch()
    probe.current=async()=>wavIsDead(await convert(new Blob(recordingChunks,{type:instance.mimeType})),5)
    instance.onstart=()=>{recordingStarted.current=runtime.now()}
    instance.ondataavailable=e=>{
      if(e.data.size){recordingChunks.push(e.data);if(currentRecording())watch.current?.data(e.data.size)}
      if(owner?.isCurrent()&&recordingChunks.length){
        outbox(answerKey,{kind:'raw',blob:new Blob(recordingChunks,{type:instance.mimeType}),before,interrupted:true,finishEarly:stopped?finishEarly:finishedEarly.current}).catch(()=>{if(live.current&&currentRecording())setNotice('Recovery storage is unavailable. Keep this page open until the recording is saved.')})
        if(stopped&&live.current&&currentRecording()){
          setBlob(null)
          if(!busy.current)setPhase('recovery')
          setNotice('More recording data was recovered. Retry saving the recovered recording.')
        }
      }
    }
    recorderControl.current=createSpeakingRecorderStopGuard(instance,{onError:()=>{if(!live.current||!currentRecording())return;interrupted.current=true;if(test)setChecked(false);cutShort.current=cutShort.current||'Microphone recording was interrupted.';setError('Microphone recording was interrupted. The recorded portion will be preserved.');setPhase(test?'testing':'processing')},onStop:async({fallback})=>{
      stopped=true
      finishEarly=finishedEarly.current
      const raw=new Blob(recordingChunks,{type:instance.mimeType})
      const capturedChunks=recordingChunks.length
      if(!live.current||!currentRecording())return
      setNoSound(false)
      const lasted=spoken()
      // It ended although neither the learner nor the clock had asked for that.
      const unexpected=!test&&(Boolean(cutShort.current)||!asked.current&&(beforeDeadline()||attemptRef.current.mode==='practice'))
      const reason=cutShort.current||'The browser stopped recording.'
      if(unexpected||watch.current?.gap)interrupted.current=true
      if(unexpected||cutShort.current)dropMic()
      if(raw.size)parts.current=[...before,raw]
      const kept=parts.current.length?'The recorded portion is kept.':'No audio was recorded.'
      setPhase(test?'testing':'processing')
      try{
        if(fallback)throw Error(unexpected?`${reason} ${kept}`:'The microphone stopped unexpectedly. Retry saving the recovered recording, or record this question again.')
        if(test&&cutShort.current)throw Error(`${reason} Please test it again.`)
        if(!parts.current.length||test&&!raw.size)throw Error(unexpected?`${reason} ${kept}`:'No audio was captured. Check the microphone and try again.')
        const wav=await answerWav(test?[raw]:parts.current,convert,limit)
        if(!live.current||!currentRecording())return
        if(capturedChunks!==recordingChunks.length)throw Error('More recording data was recovered. Retry saving the recovered recording.')
        setBlob(wav)
        if(test){if(!await wavHasSignal(wav)){setChecked(false);throw Error('No audible sound was captured. Speak during the microphone test and check the selected input.')}setChecked(true);setPhase('check');return}
        // Shorter than the time it ran for: part of it never reached the recorder.
        if(wavSeconds(wav)+2<Math.min(lasted,limit||lasted))interrupted.current=true
        spokenBefore.current=wavSeconds(wav)
        const dead=await wavIsDead(wav)
        if(!live.current||!currentRecording())return
        if(dead){dropMic();parts.current=[];spokenBefore.current=0;finishedEarly.current=false} // Nothing to join: recording again starts afresh.
        const problem=unexpected?`${reason} ${kept}`:dead?'No sound reached this recording. Check that the microphone is not muted, then listen back before you save it.':''
        if(attemptRef.current.mode==='mock'){
          if(problem)throw Error(problem)
          await upload(wav,interrupted.current,finishedEarly.current)
        }else{if(problem)setError(problem);setPhase('preview')}
      }catch(e){if(live.current&&currentRecording()){if(test)setChecked(false);setError(e.message);setPhase(test?'check':'recovery')}}
    }})
    setBlob(null);setPhase(test?'testing':'recording')
    try{instance.start(1000)}catch(e){recorderControl.current.dispose();if(test)setChecked(false);setError(e.message||'Microphone recording could not start.');setPhase(test?'check':'recovery')}
  }
  const finish=async a=>{
    // All answers are acknowledged. A retry here only requests final submission.
    stream.current?.getTracks().forEach(t=>t.stop())
    const result=await withSpeakingAudioTimeout(()=>api('submit',{attemptId:a.id}),{
      timeoutMs:30000,message:'Answers saved. Submission has not been confirmed. Check your connection and retry.'
    })
    if(!live.current)return
    if(!mockId)sessionStorage.removeItem(`speaking-active-${auth.currentUser?.uid}-${taskId}`)
    setAttempt(result);attemptRef.current=result;setPhase('done');onComplete?.(result)
  }
  const next=async a=>{
    resumedRecording.current=null;parts.current=[];setNotice('') // A message about the saved answer does not belong to the next one.
    setAttempt(a);attemptRef.current=a;setBlob(null);currentRef.current=null;setCurrent(null)
    if(a.nextIndex>=a.questions.length){await finish(a);return}
    if(a.mode==='mock')await begin(a)
    else setPhase('ready')
  }
  // Saving the same recording twice is safe: the server recognises it.
  const save=body=>withSpeakingAudioTimeout(()=>api('saveAnswer',body),{timeoutMs:90000,message:NO_REPLY})
  const upload=async(wav,wasInterrupted=false,finishEarly=false)=>{
    if(busy.current)return
    busy.current=true;setError('');setPhase('uploading')
    const a=attemptRef.current
    try {
      const body={attemptId:a.id,index:a.nextIndex,audio:wav?await blobBase64(wav):'',interrupted:wasInterrupted,finishEarly}
      await outbox(key(a),{kind:'ready',body}).catch(()=>setNotice('Local recovery storage is unavailable; keep this page open while saving.'))
      const result=await save(body)
      clearSpeakingRecording(key(a))
      await outbox(key(a),null).catch(()=>{})
      busy.current=false;await next(result)
    } catch(e){busy.current=false;if(live.current&&!handleTeacherRestart(e)){setError(e.message||'Could not save. Your recording is retained on this device.');setPhase('recovery')}}
  }
  const begin=async(a,restartPreparation=false)=>{
    const value=await withSpeakingAudioTimeout(()=>api('beginQuestion',{attemptId:a.id,restartPreparation}),{timeoutMs:30000,message:NO_REPLY})
    if(!live.current)return
    if(value.serverNow)offset.current=value.serverNow-runtime.now()
    currentRef.current=value;setCurrent(value);setAttempt({...a,current:value});attemptRef.current={...a,current:value};setPhase(a.mode==='mock'?'prompt':a.timedPart2?'preparing':'ready')
    if(a.mode==='mock'&&readQuestions)narrator.speak(a.questions[a.nextIndex].text)
  }
  // The last answer was saved but the next question did not open. Asking again
  // returns its clock if it had started after all; it is never skipped unseen.
  const reopenQuestion=async a=>{
    await begin(a)
    if(currentRef.current&&clock()>=currentRef.current.recordAt)resumedRecording.current=currentRef.current
  }
  const recover=async a=>{
    const saved=await outbox(key(a)).catch(()=>null)
    if(saved?.kind==='ready'){
      const limit=a.questions[a.nextIndex]?.seconds,kept=limit&&saved.body.audio?wavFromBase64(saved.body.audio):null
      // Longer than the server accepts: the permitted part is still the learner's answer.
      if(kept&&wavSeconds(kept)>limit+3)saved.body.audio=await blobBase64(limitWav(kept,limit))
      if(kept){parts.current=[kept];spokenBefore.current=wavSeconds(kept)}
      finishedEarly.current=saved.body.finishEarly===true
      setPhase('uploading');const result=await save(saved.body);clearSpeakingRecording(key(a));await outbox(key(a),null).catch(()=>{});await next(result);return true
    }
    if(saved?.kind==='raw'){
      setPhase('processing')
      const limit=a.questions[a.nextIndex]?.seconds
      interrupted.current=true;finishedEarly.current=saved.finishEarly===true;parts.current=[...saved.before||[],saved.blob]
      const wav=await answerWav(parts.current,part=>withSpeakingAudioTimeout(()=>encode(part,limit?{maxSeconds:limit}:undefined)),limit)
      const latest=await outbox(key(a)).catch(()=>null)
      if(latest?.kind==='raw'&&latest.blob.size!==saved.blob.size)throw Error('More recording data was recovered. Retry saving the recovered recording.')
      spokenBefore.current=wavSeconds(wav);setBlob(wav);setPhase('recovery');setNotice('Recovered a recording from this device. Save it before continuing.');return true
    }
    return false
  }
  const start=async()=>{
    if(busy.current||micStarting.current)return;busy.current=true;setOpening(true);setError('')
    try{
      await getMic()
      const request=mockId?{mockId,attemptGeneration}:{taskId,attemptId:sessionStorage.getItem(`speaking-active-${auth.currentUser?.uid}-${taskId}`)||null}
      const a=await withSpeakingAudioTimeout(()=>api('start',request),{timeoutMs:30000,message:NO_REPLY})
      if(!live.current)return
      setAttempt(a);attemptRef.current=a
      // Remove local copies already acknowledged by the server, including a lost save response.
      for(let index=0;index<a.nextIndex;index++){const savedKey=`${auth.currentUser?.uid||'local-demo'}:${a.id}:${index}`;clearSpeakingRecording(savedKey);await outbox(savedKey,null).catch(()=>{})}
      if(a.serverNow)offset.current=a.serverNow-runtime.now()
      if(!mockId) sessionStorage.setItem(`speaking-active-${auth.currentUser?.uid}-${taskId}`,a.id)
      if(a.status!=='recording'){stream.current?.getTracks().forEach(t=>t.stop());setPhase('done');onComplete?.(a);return}
      setBlob(null) // The microphone check is not an answer recording.
      // A Mock question keeps its clock while its recording is recovered: it decides
      // when the learner may go on without audio. A recovery that fails, in practice too,
      // stays on the recovery screen with its ways on.
      const running=a.mode==='mock'&&a.current
      if(running){currentRef.current=a.current;setCurrent(a.current)}
      try{if(await recover(a)){busy.current=false;return}}
      catch(e){if(attemptRef.current!==a||!live.current||handleTeacherRestart(e))throw e;setError(e.message||'The recording could not be recovered.');setPhase('recovery');return}
      // No recoverable audio was found on this device. A new stream cannot
      // include the elapsed portion of an already running recording window.
      resumedRecording.current=a.mode==='mock' && a.current && clock()>=a.current.recordAt ? a.current : null
      if(a.current){currentRef.current=a.current;setCurrent(a.current);setPhase(a.mode==='mock'?'prompt':a.timedPart2?'preparing':'ready')}
      else if(a.mode==='mock')await begin(a)
      else setPhase('ready')
    }catch(e){
      stream.current?.getTracks().forEach(t=>t.stop())
      if(live.current&&!handleTeacherRestart(e)){setError(e.message||'Could not start Speaking.');setPhase('check')}
    }
    finally{busy.current=false;setOpening(false)}
  }
  // Nothing is ever sent without audio unless the learner chooses that.
  const nothingRecorded=()=>{
    setError(attemptRef.current?.mode!=='mock'?'No recording was found for this question. Record it again.'
      :beforeDeadline()?'Nothing has been recorded for this question yet. Choose Record now.':'The time for this question ended without a recording. Choose Continue without audio to go on.')
    setPhase('recovery')
  }
  const saveKept=async()=>{
    // The question's own rule: its time is over, or enough of the answer is there.
    const early=finishedEarly.current||beforeDeadline()&&wavSeconds(blob)>=minimumRecording
    if(attempt.mode==='mock'&&beforeDeadline()&&!early){setError('This recording can be saved when the question timer ends. You can continue recording until then.');return}
    await upload(blob,interrupted.current,early)
  }
  const retry=async()=>{if(busy.current)return;setError('');try{if(attempt?.nextIndex>=attempt?.questions.length){busy.current=true;setPhase('uploading');try{await finish(attempt)}finally{busy.current=false}return}if(blob)await saveKept();else if(attempt){let recovered;busy.current=true;setPhase('processing');try{recovered=await recover(attempt)}finally{busy.current=false}if(recovered)return;if(attempt.mode==='mock'&&!currentRef.current)await reopenQuestion(attempt);else nothingRecorded()}}catch(e){setError(e.message);setPhase('recovery')}}
  // One press at a time: a second one while the first still opens the question or
  // the microphone would leave a recorder running behind a screen that is not recording.
  const openRecording=async work=>{
    if(busy.current||micStarting.current)return
    busy.current=true;setOpening(true);setError('')
    try{await work()}catch(e){if(live.current)setError(e.message)}finally{busy.current=false;if(live.current)setOpening(false)}
  }
  const startPractice=()=>openRecording(async()=>{
    if(attempt.timedPart2){await outbox(key(attempt),null).catch(()=>{});finishedEarly.current=false;setBlob(null);await begin(attempt,true);return}
    if(!current)await begin(attempt)
    await record(false)
  })
  const testMicrophone=()=>openRecording(()=>record(true))
  const continueRecording=()=>openRecording(()=>record(false,true))
  const heard=useRef({dead:false,busy:false,at:0,soon:0})
  // Is the recording on the screen really being made?
  const watchRecording=()=>{
    const instance=recorder.current,track=stream.current?.getAudioTracks()[0]
    const problem=watch.current?.check(instance,track,document.visibilityState==='hidden')
    if(problem){interrupt(problem);return}
    const h=heard.current,at=performance.now()
    if(h.instance!==instance)heard.current={instance,dead:false,busy:false,at:at+5500,soon:at+5500}
    else if(!h.busy&&(at>=h.at||at>=h.soon&&watch.current.thin)&&document.visibilityState!=='hidden'&&phaseRef.current==='recording'){
      h.busy=true
      probe.current().then(dead=>{h.dead=dead},()=>{}).finally(()=>{h.busy=false;h.soon=performance.now()+3000;h.at=h.dead?h.soon:h.soon+37000})
    }
    setNoSound(Boolean(track?.muted||heard.current.dead))
  }
  const tick=useEffectEvent(async()=>{
    if(busy.current)return
    if(['recording','testing'].includes(phaseRef.current))watchRecording()
    const a=attemptRef.current,c=currentRef.current,p=phaseRef.current
    if(p==='testing'){setSeconds(Math.floor((runtime.now()-recordingStarted.current)/1000));if(runtime.now()-recordingStarted.current>3000)stop();return}
    if(!a)return
    if((a.mode==='mock'||a.timedPart2)&&c&&p==='recovery'){setCanContinue(!finishedEarly.current);setSeconds(Math.ceil(Math.max(0,c.deadline-clock())/1000));return}
    if((a.mode==='mock'||a.timedPart2)&&c&&['prompt','preparing','recording'].includes(p)){
      const t=clock()
      if(p==='recording')setRecordedSeconds(Math.max(0,Math.floor(spoken())))
      if(t>=c.deadline){
        narrator.stop()
        if(p==='recording'){setPhase('processing');stop()}
        else nothingRecorded()
      } else if(t>=c.recordAt&&p!=='recording'){
        narrator.stop()
        busy.current=true;setOpening(true);try{await record()}catch(e){if(live.current){setError(e.message);setPhase('recovery')}}finally{busy.current=false;setOpening(false)}
      } else if(t>=c.startedAt+8000&&p==='prompt'){setPhase('preparing')}
      setSeconds(Math.ceil(Math.max(0,(p==='prompt'?c.startedAt+8000:p==='preparing'?c.recordAt:c.deadline)-t)/1000))
    }else if(a.mode==='practice'&&p==='recording'){
      const elapsed=(runtime.now()-recordingStarted.current)/1000,limit=a.questions[a.nextIndex].seconds
      setSeconds(Math.max(0,Math.ceil(limit-elapsed)));if(elapsed>=limit){setPhase('processing');stop()}
    }
  })
  useEffect(()=>{
    const run=()=>{Promise.resolve(tick()).catch(e=>{if(live.current){setError(e.message);setPhase('recovery')}})}
    const timer=setInterval(run,200)
    document.addEventListener('visibilitychange',run) // Back from another app: look at once.
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',run)}
  },[])
  useEffect(()=>{
    const offline=()=>setNotice('You are offline. The recording continues on this device. Reconnect to save it; Mock time continues.')
    const unload=e=>{if(attemptRef.current?.status==='recording'&&phaseRef.current!=='done'){e.preventDefault();e.returnValue=''}}
    window.addEventListener('offline',offline);window.addEventListener('beforeunload',unload)
    return()=>{window.removeEventListener('offline',offline);window.removeEventListener('beforeunload',unload)}
  },[])
  const awake=!['check','testing','done'].includes(phase)
  useEffect(()=>awake?runtime.keepAwake?.():undefined,[awake,runtime])
  const isMock=Boolean(mockId)||mode==='mock'||attempt?.mode==='mock'
  const q=attempt?.questions[attempt.nextIndex]
  const minimumRecording=q?.part===2?60:1
  const finishAnswer=()=>{
    if(phaseRef.current!=='recording'||spoken()<minimumRecording)return
    if(recorder.current?.state!=='recording'){interrupt('The browser stopped recording.');return}
    finishedEarly.current=true;setPhase('processing');stop()
  }
  const checking=['check','testing'].includes(phase)
  const waiting=opening&&!['testing','recording','processing','uploading','done'].includes(phase)
  const status=waiting?(checking?'Preparing Speaking…':'Getting ready to record…'):noSound&&phase==='recording'?'No sound is arriving':{check:'Microphone check',testing:'Recording microphone test…',ready:attempt?.timedPart2?'Ready to prepare':'Ready to record',prompt:'Listen / read the question',preparing:'Preparation time',recording:'Recording…',processing:'Preparing recording…',uploading:'Saving your answer…',preview:'Listen to your answer',recovery:'Recording needs attention',done:'Speaking submitted'}[phase]
  return <SpeakingTestLayout
    title={title||attempt?.title} questions={attempt?.questions||config?.questions||[]}
    question={checking?null:q} questionIndex={attempt?.nextIndex||0} isMock={isMock}
    status={status} recording={phase==='recording'&&!noSound} complete={phase==='done'}
    timedPart2={attempt?.timedPart2}
    timer={['recording','preparing','prompt','testing'].includes(phase)?speakingTime(seconds):undefined}
    rightTitle={checking?'Microphone check':phase==='done'?'Submission':'Your answer'}
  >
    {confirmDialog}
    {notice&&<p role="status" className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{notice}</p>}
    {noSound&&phase==='recording'&&<p role="status" className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">No sound is reaching this recording at the moment. If you are speaking, check that your microphone is connected and not muted.</p>}
    {waiting&&<p role="status" className="mt-4 rounded-xl bg-purple-50 p-3 text-sm text-purple-900">One moment. If your browser asks for the microphone, allow it.</p>}
    {error&&<p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {['check','testing'].includes(phase)?<div className="mt-6 space-y-5">
      <p className="text-slate-600">Record a short microphone test and listen back before starting. Your test recording stays on this device.</p>
      <label className="block text-sm">Microphone<select aria-label="Microphone" disabled={opening||phase==='testing'} className="block w-full border rounded-xl p-3 mt-2" value={deviceId} onChange={e=>{stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;setDeviceId(e.target.value);setChecked(false)}}><option value="">Default microphone</option>{devices.map(d=><option key={d.deviceId} value={d.deviceId}>{d.label||'Microphone'}</option>)}</select></label>
      <button type="button" disabled={opening||phase==='testing'} className="rounded-xl bg-purple-600 text-white px-5 py-3 disabled:opacity-50" onClick={testMicrophone}>{phase==='testing'?'Recording microphone test…':'Test microphone'}</button>
      {url&&<audio className="w-full" aria-label="Microphone test playback" controls src={url}/>}
      {isMock&&<><p className="text-sm text-slate-600">Finish your answer to save it and continue, or let the question timer move you on. Saved answers cannot be recorded again. Part 2 includes one minute preparation and up to two minutes recording; you can finish after 60 seconds of speaking. Your recordings are private to you and authorised staff.</p><label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={readQuestions} onChange={e=>setReadQuestions(e.target.checked)}/>Read questions aloud using the browser voice</label></>}
      <button type="button" disabled={!checked||opening||phase==='testing'} onClick={start} className="block w-full bg-purple-600 text-white rounded-xl px-5 py-3 disabled:bg-slate-200 disabled:text-slate-500">{isMock?'Start / resume Mock Speaking':'Continue to questions'}</button>
      {!checked&&phase==='check'&&<p className="text-center text-sm text-slate-500">Test your microphone first to continue.</p>}
    </div>:phase==='done'?<div className="mt-8 rounded-xl bg-emerald-50 p-6 text-emerald-900"><h3 className="font-semibold">Speaking submitted</h3><p className="mt-2 text-sm">Your recordings have been saved. Open the Speaking report to listen back or view teacher feedback.</p></div>:<>
      {attempt?.timedPart2&&<p className="mt-4 rounded-xl bg-purple-50 p-3 text-sm text-purple-900">Start when ready. You get one minute to prepare, then 60–120 seconds to record. You can listen back or start a fresh preparation before saving.</p>}
      <div className={`my-6 rounded-xl border px-5 py-10 text-center ${phase==='recording'?noSound?'border-amber-200 bg-amber-50':'border-red-100 bg-red-50':'border-gray-100 bg-gray-50'}`}>
        <span aria-hidden="true" className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full ${phase==='recording'?noSound?'bg-amber-100 text-amber-700':'bg-red-100 text-red-600':'bg-purple-100 text-purple-600'}`}>
          <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/></svg>
        </span>
        <p className="mt-4 text-lg font-semibold text-gray-800">{status}</p>
        <p className="mt-2 text-sm leading-6 text-gray-500">{phase==='recording'?'Speak clearly. Keep this page open while your answer is recorded.':phase==='preparing'?'Use this time to plan your answer. Recording will start automatically.':phase==='prompt'?'Read or listen to the question. Recording will start automatically.':phase==='uploading'?'Your recording is being saved before the next question opens. This can take a minute on a slow connection.':phase==='preview'?'Listen back, then save your answer or record it again.':isMock?'Your recording controls follow the question timer.':'Start when you are ready to answer.'}</p>
      </div>
      {url&&<audio className="w-full" aria-label="Answer playback" controls src={url}/>}
      {!isMock&&phase==='ready'&&<div className="flex flex-col items-center gap-3 py-4">
        <button type="button" disabled={opening} onClick={startPractice} className="disabled:opacity-50 inline-flex min-h-14 items-center justify-center gap-3 rounded-xl bg-purple-600 px-8 py-4 font-semibold text-white shadow-lg shadow-purple-100 transition hover:bg-purple-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-purple-200 focus-visible:ring-offset-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15"><svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/></svg></span>
          {attempt.timedPart2?'Start preparation (1 minute)':'Start recording'}
        </button>
        <p className="text-center text-sm text-slate-500">{attempt.timedPart2?'Recording starts automatically after your preparation minute.':'Start when you are ready. Stop recording when you finish your answer.'}</p>
      </div>}
      {!isMock&&!attempt?.timedPart2&&phase==='recording'&&<div className="flex justify-center py-4"><button type="button" onClick={()=>{setPhase('processing');stop()}} className="inline-flex min-h-14 items-center justify-center gap-3 rounded-xl bg-red-600 px-8 py-4 font-semibold text-white shadow-lg shadow-red-100 hover:bg-red-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-red-200 focus-visible:ring-offset-2"><svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 16 16" fill="currentColor"><rect width="16" height="16" rx="3"/></svg>Stop recording</button></div>}
      {(isMock||attempt?.timedPart2)&&phase==='recording'&&<div className="mt-4 text-center">
        <button type="button" disabled={recordedSeconds<minimumRecording} className="rounded-xl bg-purple-600 text-white px-6 py-3 disabled:bg-slate-200 disabled:text-slate-500" onClick={finishAnswer}>{isMock?'Finish answer & continue':'Finish my answer'}</button>
        <p className="mt-3 text-sm text-slate-500">{q?.part===2&&recordedSeconds<60
          ?`You can finish your answer in ${speakingTime(60-recordedSeconds)}.`
          :isMock?'Your answer will be saved and locked. You cannot record it again.':'You may finish now, or continue until the two-minute limit.'}</p>
      </div>}
      {!isMock&&phase==='preview'&&<div className="flex flex-wrap gap-3 mt-5"><button type="button" disabled={opening} className="border rounded-xl px-5 py-3 disabled:opacity-50" onClick={startPractice}>Record again</button><button type="button" className="bg-purple-600 text-white rounded-xl px-5 py-3" onClick={saveKept}>Save answer & continue</button></div>}
      {phase==='recovery'&&isMock&&current&&<p className="mt-3 text-sm text-amber-900">The question timer continues: {speakingTime(seconds)}. You can go on recording while it runs. When it ends, save the recording or continue without audio.</p>}
      {phase==='recovery'&&isMock&&current&&canContinue&&seconds>1&&<button type="button" disabled={opening} className="mr-3 mt-3 rounded-xl border border-purple-600 px-5 py-3 text-purple-700 disabled:opacity-50" onClick={continueRecording}>{blob?'Continue recording':'Record now'}</button>}
      {phase==='recovery'&&<button type="button" disabled={opening} className="mt-3 bg-purple-600 text-white rounded-xl px-5 py-3 disabled:opacity-50" onClick={retry}>Retry saving / resume</button>}
      {phase==='recovery'&&!isMock&&attempt&&attempt.nextIndex<attempt.questions.length&&<button type="button" className="mt-3 sm:ml-3 border rounded-xl px-5 py-3" onClick={async()=>{if(!await ask('Discard this unsaved recording and record this question again?','Discard and record again'))return;try{clearSpeakingRecording(key(attempt));await outbox(key(attempt),null).catch(()=>{});parts.current=[];setBlob(null);setError('');setPhase('ready')}catch(e){setError(e.message)}}}>Record this question again</button>}
      {phase==='recovery'&&isMock&&attempt&&attempt.nextIndex<attempt.questions.length&&<button type="button" disabled={seconds>0||!current} className="mt-3 sm:ml-3 border rounded-xl px-5 py-3 disabled:opacity-50" onClick={async()=>{if(await ask(teacherReview?'Continue without audio for this question? Your teacher will see that no recording was submitted.':'Continue without audio for this question? No recording will be saved for it.','Continue without audio'))upload(null,true)}}>Continue without audio</button>}
    </>}
  </SpeakingTestLayout>
}
