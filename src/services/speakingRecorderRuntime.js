// Browser implementation is replaceable only by the development preview's explicit simulator.
export const browserSpeakingRuntime={
  now:()=>Date.now(),
  available:()=>Boolean(navigator.mediaDevices?.getUserMedia&&typeof MediaRecorder!=='undefined'),
  getUserMedia:constraints=>navigator.mediaDevices.getUserMedia(constraints),
  enumerateDevices:()=>navigator.mediaDevices.enumerateDevices(),
  // Phones otherwise lock the screen during a long answer, which ends the recording.
  // Returns its own release. Where this is unsupported nothing changes.
  keepAwake:()=>{
    let released=false,lock=null
    const request=()=>{
      if(released||document.visibilityState!=='visible'||!navigator.wakeLock)return
      Promise.resolve().then(()=>navigator.wakeLock.request('screen')).then(value=>{if(released)value.release().catch(()=>{});else lock=value}).catch(()=>{})
    }
    request();document.addEventListener('visibilitychange',request)
    return()=>{released=true;document.removeEventListener('visibilitychange',request);lock?.release().catch(()=>{})}
  },
  recorder:(stream)=>{const mime=['audio/webm;codecs=opus','audio/mp4','audio/webm'].find(t=>MediaRecorder.isTypeSupported(t));return new MediaRecorder(stream,mime?{mimeType:mime}:undefined)}
}
