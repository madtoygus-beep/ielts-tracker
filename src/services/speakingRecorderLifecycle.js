// Keep native recorder interruptions and audio conversion from leaving a dead
// recording screen. This changes no server question deadlines or saved audio.
export function withSpeakingAudioTimeout(operation, { timeoutMs = 20000, timers = globalThis } = {}) {
  let timer
  const expired = new Promise((_, reject) => {
    timer = timers.setTimeout(() => reject(Error('Preparing the recording took too long. Your recording is kept on this device; retry saving or record the answer again.')), timeoutMs)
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

export function createSpeakingRecorderStopGuard(instance, { onStop, onError, stopWaitMs = 1500, timers = globalThis }) {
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
