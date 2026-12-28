// Remembers where a learner was in one attempt's recording: the second only, in this
// tab only. It never starts playback.
export function createAudioPosition(storage, attemptId) {
  const key = `maxima-listening-position:${attemptId}`
  const read = () => {
    try { return Math.max(0, Math.floor(Number(storage.getItem(key))) || 0) } catch { return 0 }
  }
  const write = second => { try { storage.setItem(key, String(second)) } catch { /* The recording just starts over. */ } }

  // Follows one player. Returns the function that stops following it.
  const follow = audio => {
    let target = 0, own = null, timer
    const stop = () => { target = 0; clearInterval(timer) }
    // A long recording arrives in pieces and later pieces wait for the player to come
    // closer, so move as far as possible and try again until the place is reached.
    const step = () => {
      if (!target || !audio.readyState) return
      if (Number.isFinite(audio.duration)) target = Math.min(target, Math.floor(audio.duration))
      if (Math.abs(audio.currentTime - target) < 1) return stop()
      const end = audio.seekable.length ? audio.seekable.end(audio.seekable.length - 1) : 0
      const next = Math.min(target, end)
      if (next > audio.currentTime) audio.currentTime = own = next
    }
    const restore = () => {
      stop()
      target = read()
      own = null
      if (target) timer = setInterval(step, 250)
    }
    // The learner chose another place while the recording was still loading.
    const seeking = () => { if (target && (own === null || Math.abs(audio.currentTime - own) > 1)) stop() }
    const save = () => { if (!target && audio.readyState) write(Math.floor(audio.currentTime)) }
    const events = { emptied: restore, loadstart: restore, loadedmetadata: step, seeking, timeupdate: save }
    for (const name in events) audio.addEventListener(name, events[name])
    restore()
    return () => {
      stop()
      for (const name in events) audio.removeEventListener(name, events[name])
    }
  }
  return { follow, clear: () => { try { storage.removeItem(key) } catch { /* Nothing was kept. */ } } }
}
