// Keep native recorder interruptions and audio conversion from leaving a dead
// recording screen. This changes no server question deadlines or saved audio.
export function withSpeakingAudioTimeout(operation, { timeoutMs = 20000, timers = globalThis, message = 'Preparing the recording took too long. Your recording is kept on this device; retry saving or record the answer again.' } = {}) {
  let timer
  const expired = new Promise((_, reject) => {
    timer = timers.setTimeout(() => reject(Error(message)), timeoutMs)
  })
  return Promise.race([Promise.resolve().then(operation), expired]).finally(() => timers.clearTimeout(timer))
}

const recordingOwners = new Map()
export function clearSpeakingRecording(key) { recordingOwners.delete(key) }
export function claimSpeakingRecording(key) {
  const owner = {}
  recordingOwners.set(key, owner)
  return { isCurrent: () => recordingOwners.get(key) === owner,
    release() { if (recordingOwners.get(key) === owner) recordingOwners.delete(key) } }
}

export function createSpeakingRecorderStopGuard(instance, { onStop, onError, stopWaitMs = 3000, timers = globalThis }) {
  let settled = false, fallback = null
  const finish = (fallbackStop = false) => {
    if (settled) return
    settled = true
    if (fallback !== null) timers.clearTimeout(fallback)
    return onStop({ fallback: fallbackStop })
  }
  const stop = () => {
    if (settled) return
    // Some mobile interruptions report an inactive recorder before onstop, or
    // omit onstop altogether. Give its final data event time to arrive first.
    if (fallback === null) fallback = timers.setTimeout(() => finish(true), stopWaitMs)
    if (instance.state === 'recording' || instance.state === 'paused') {
      try { instance.stop() } catch (error) { onError(error) }
    }
  }
  instance.onstop = () => finish(false)
  instance.onerror = error => { if (!settled) { onError(error); stop() } }
  return { stop, dispose() { settled = true; if (fallback !== null) timers.clearTimeout(fallback) } }
}

const MICROPHONE_PROBLEMS = {
  NotAllowedError: 'Microphone access is blocked. Allow the microphone for this site in your browser, then try again.',
  NotFoundError: 'No microphone was found. Connect one, then try again.',
  NotReadableError: 'The microphone could not be opened. Close other apps that are using it, then try again.'
}
// Browsers can leave a microphone request unanswered. A stream that arrives after
// its wait is closed again, so it never keeps the microphone open unseen.
export function requestSpeakingMicrophone(request, { timeoutMs = 20000, timers = globalThis } = {}) {
  let expired = false, timer
  const wait = new Promise((_, reject) => {
    timer = timers.setTimeout(() => { expired = true; reject(Error('The microphone did not respond. If the browser asked for permission, allow it, then try again.')) }, timeoutMs)
  })
  const asked = Promise.resolve().then(request).then(stream => {
    if (expired) stream.getTracks().forEach(track => track.stop())
    return stream
  }, error => { throw MICROPHONE_PROBLEMS[error?.name] ? Object.assign(Error(MICROPHONE_PROBLEMS[error.name]), { name: error.name }) : error })
  return Promise.race([asked, wait]).finally(() => timers.clearTimeout(timer))
}

// What the browser does not always announce: a recorder or microphone that stopped
// working while the screen still says it is recording. Asked on every clock tick.
// Silence is not a fault here. A short mute that ends by itself is left alone.
// Behind a locked screen or another app a phone delays everything, then delivers it
// in one piece: only a lost microphone counts there, the rest is judged on return.
const LIMITS = { inactive: 1500, paused: 1500, muted: 3000, noData: 6000 }
export function createSpeakingRecorderWatch({ now = () => performance.now() } = {}) {
  const since = {}, recent = []
  let last = now(), lastData = last, mutedFor = 0, wasMuted = false
  const lasting = (name, active, at) => {
    if (!active) { delete since[name]; return false }
    since[name] ??= at
    return at - since[name] >= LIMITS[name]
  }
  return {
    data(size = 0) { lastData = now(); recent.push(size); if (recent.length > 5) recent.shift() },
    // Digital silence compresses to almost nothing, a quiet room does not. Only a hint
    // to listen now: decoding a long answer again and again would strain a phone.
    get thin() { return recent.length === 5 && recent.reduce((sum, size) => sum + size, 0) < 5000 },
    // Too long to call the answer complete, although it recovered.
    get gap() { return mutedFor >= 1000 },
    check(recorder, track, hidden = false) {
      const at = now(), passed = at - last
      last = at
      if (track?.muted && wasMuted) mutedFor += passed
      wasMuted = track?.muted === true
      if (track?.readyState === 'ended') return 'The microphone was disconnected.'
      // Hidden, or the page itself was asleep: count again from here.
      if (hidden || passed > 3000) { lastData = at; for (const name of Object.keys(since)) delete since[name]; return '' }
      if (lasting('muted', track?.muted === true, at)) return 'The microphone was muted by the device or another app.'
      if (lasting('paused', recorder.state === 'paused', at) || lasting('inactive', recorder.state === 'inactive', at) || at - lastData >= LIMITS.noData) return 'The browser stopped recording.'
      return ''
    }
  }
}
