// Browser-only audio conversion and a per-account recovery outbox. No cloud uploads here.
// maxSeconds keeps the permitted part of a recording that ran on, for example
// because the page was busy at the end of the time. Without it such audio is refused.
export async function wavFromBlob(blob,{maxSeconds}={}) {
  const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext
  if(!Offline)throw Error('Audio recording is not supported in this browser.')
  // Decoding is offline too: opening/closing a live output context for every
  // answer needlessly wakes the speaker device during the next question.
  const decoder=new Offline(1,1,16000)
  const decoded=await decoder.decodeAudioData(await blob.arrayBuffer())
  const duration=maxSeconds?Math.min(decoded.duration,maxSeconds):decoded.duration
  const frames=Math.ceil(duration*16000)
  if(duration>130)throw Error('The recording is too long.')
  const offline=new Offline(1,frames,16000),source=offline.createBufferSource()
  source.buffer=decoded;source.connect(offline.destination);source.start()
  const pcm=(await offline.startRendering()).getChannelData(0)
  const view=new DataView(new ArrayBuffer(pcm.length*2))
  pcm.forEach((s,i)=>view.setInt16(i*2,Math.round(Math.max(-1,Math.min(1,s))*(s<0?32768:32767)),true))
  return wavOf([view.buffer],pcm.length*2)
}
function wavOf(parts,length) {
  const header=new ArrayBuffer(44),view=new DataView(header)
  const str=(at,s)=>[...s].forEach((c,i)=>view.setUint8(at+i,c.charCodeAt(0)))
  str(0,'RIFF');view.setUint32(4,length+36,true);str(8,'WAVE');str(12,'fmt ')
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true)
  view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);str(36,'data');view.setUint32(40,length,true)
  return new Blob([header,...parts],{type:'audio/wav'})
}
export const wavSeconds=wav=>Math.max(0,((wav?.size||0)-44)/32000)
export function limitWav(wav,seconds) {
  const length=Math.floor(seconds*16000)*2
  return wav.size>44+length?wavOf([wav.slice(44,44+length)],length):wav
}
// One answer from the parts recorded before and after an interruption. A part
// that cannot be read never takes the readable ones with it.
export async function answerWav(parts,encode,seconds) {
  const wavs=[];let unreadable
  for(const part of parts){
    try{wavs.push(await encode(part))}
    catch(e){if(parts.length===1||e?.name!=='EncodingError')throw e;unreadable=e}
  }
  if(!wavs.length)throw unreadable
  const whole=wavs.length===1?wavs[0]:wavOf(wavs.map(wav=>wav.slice(44)),wavs.reduce((sum,wav)=>sum+wav.size-44,0))
  return seconds?limitWav(whole,seconds):whole
}
export function wavFromBase64(audio) {
  try{return new Blob([Uint8Array.from(atob(audio),c=>c.charCodeAt(0))],{type:'audio/wav'})}catch{return null}
}
export async function blobBase64(blob) {
  return new Promise((resolve,reject)=>{const r=new FileReader();r.onerror=()=>reject(Error('Recording could not be read.'));r.onload=()=>resolve(String(r.result).split(',')[1]);r.readAsDataURL(blob)})
}
const OUTBOX_WAIT=4000,OUTBOX_REST=15000
const outboxQueues=new Map()
// What the device's storage could not take. This page still holds it for a retry.
const outboxKept=new Map()
let outboxRestUntil=0
// Operations on one answer run in order. Writes still waiting are replaced by the
// newer one, so slow storage never builds up a queue of old copies.
export function outbox(key,value){
  const queue=outboxQueues.get(key)||[],last=queue.at(-1)
  if(value!==undefined&&last&&!last.running&&last.value!==undefined){last.value=value;return last.promise}
  const item={value,running:false}
  item.promise=new Promise((resolve,reject)=>{item.resolve=resolve;item.reject=reject})
  queue.push(item)
  if(queue.length===1){outboxQueues.set(key,queue);drainOutbox(key,queue)}
  return item.promise
}
async function drainOutbox(key,queue){
  while(queue.length){
    const item=queue[0];item.running=true
    try{item.resolve(await accessOutbox(key,item.value))}catch(e){item.reject(e)}
    queue.shift()
  }
  outboxQueues.delete(key)
}
async function accessOutbox(key,value){
  if(value===undefined&&outboxKept.has(key))return outboxKept.get(key)
  try{
    const result=await withOutboxStore(value===undefined?'readonly':'readwrite',(store,done)=>{
      const op=value===undefined?store.get(key):value===null?store.delete(key):store.put(value,key)
      op.onsuccess=()=>done(op.result)
    })
    if(value!==undefined)outboxKept.delete(key)
    return result
  }catch(e){if(value!==undefined)outboxKept.set(key,value);throw e}
}
// Every way local storage can fail ends here in bounded time: refused, blocked by
// another tab, aborted, or never answering. After no answer it is left alone for a
// while, and a database that opens late is closed without writing anything old.
function withOutboxStore(mode,work){
  const failure=()=>Error('Local audio recovery storage is unavailable.')
  if(Date.now()<outboxRestUntil)return Promise.reject(failure())
  return new Promise((resolve,reject)=>{
    let settled=false,db,tx,result
    const end=ok=>{
      if(settled)return
      settled=true;clearTimeout(timer)
      if(!ok)try{tx?.abort()}catch{/* Already finished. */}
      try{db?.close()}catch{/* Already closed. */}
      if(ok)resolve(result);else reject(failure())
    }
    const timer=setTimeout(()=>{outboxRestUntil=Date.now()+OUTBOX_REST;end(false)},OUTBOX_WAIT)
    try{
      const req=indexedDB.open('maxima-speaking-recovery',1)
      req.onupgradeneeded=()=>req.result.createObjectStore('answers')
      req.onerror=()=>end(false)
      req.onsuccess=()=>{
        if(settled){req.result.close();return}
        try{
          db=req.result;tx=db.transaction('answers',mode)
          tx.oncomplete=()=>end(true);tx.onerror=tx.onabort=()=>end(false)
          work(tx.objectStore('answers'),value=>{result=value})
        }catch{end(false)}
      }
    }catch{end(false)}
  })
}

// Removes every copy whose name starts with one of these prefixes.
export function clearOutbox(prefixes) {
  const chosen=key=>prefixes.some(prefix=>String(key).startsWith(prefix))
  for(const key of [...outboxKept.keys()])if(chosen(key))outboxKept.delete(key)
  return withOutboxStore('readwrite',store=>{
    const keys=store.getAllKeys()
    keys.onsuccess=()=>keys.result.filter(chosen).forEach(key=>store.delete(key))
  })
}

// Digital silence: not one sample carries sound. A quiet room or a pause for
// thought still has some; a muted or dead input has none.
export async function wavIsDead(blob,lastSeconds=Infinity){
  const view=new DataView(await blob.arrayBuffer())
  for(let i=Math.max(44,view.byteLength-Math.floor(lastSeconds*16000)*2);i+1<view.byteLength;i+=2)if(Math.abs(view.getInt16(i,true))>2)return false
  return true
}
export async function wavHasSignal(blob){
  const bytes=await blob.arrayBuffer(),view=new DataView(bytes)
  if(bytes.byteLength<46)return false
  let energy=0,count=0
  for(let i=44;i+1<bytes.byteLength;i+=2){energy+=(view.getInt16(i,true)/32768)**2;count++}
  return count>0&&Math.sqrt(energy/count)>0.001
}
