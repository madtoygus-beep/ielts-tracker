// Keep the existing storage key and top-level fields so a pre-upgrade exam can resume.
export function resumeSection(sections, saved) {
  const keys = sections.map(s => s.key)
  const speaking = keys.indexOf('speaking')
  if (speaking > 0 && saved.speakingAttempt?.id) return keys.indexOf('review')
  const locked = key =>
    (key.startsWith('listening-') && (saved.listeningLocked || saved.readingStarted || saved.writingStarted)) ||
    (key.startsWith('reading-') && (saved.readingLocked || saved.writingStarted)) ||
    (key.startsWith('writing-') && saved.writingLocked) ||
    (key === 'prepare-reading' && (saved.readingStarted || saved.writingStarted)) ||
    (key === 'prepare-writing' && saved.writingStarted) ||
    (key === 'review' && speaking > 0)
  const index = saved.sectionKey ? keys.indexOf(saved.sectionKey) : saved.sectionIndex
  if (Number.isInteger(index) && index > 0 && keys[index] && !locked(keys[index])) return index
  if (!saved.listeningStarted && !saved.readingStarted && !saved.writingStarted && !index) return 0
  const furthest = Math.min(keys.length - 1, Number(saved.maxUnlockedSectionIndex) || 1)
  for (let i = furthest; i > 0; i--) {
    if (!locked(keys[i]) && !keys[i].startsWith('prepare-')) return i
  }
  return keys.findIndex((k,i) => i > 0 && !locked(k))
}

export function previousSection(index, accessible) {
  for (let i = index - 1; i > 0; i--) if (accessible(i)) return i
  return null
}

export function chooseDraft(local, remote) {
  if (!remote?.payload) return local
  const cloud = { ...JSON.parse(remote.payload), sync: { base:remote.revision } }
  if (!local || local.sectionIndex === 0 && !local.maxUnlockedSectionIndex) return cloud
  if (local.sync?.pending === remote.revision || local.sync?.base === remote.revision) return local
  if (local.sync?.dirty || !local.sync) return 'conflict'
  return cloud
}

const token = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8,'0')).join('')

export function openMockDraft({ key, request, status, ready, decide }) {
  let stopped = false, blocked = false, release, timer, busy, state, savedLocally = false
  let base = '', pending = '', dirty = false, serial = 0, lastSend = 0, lastSection = ''
  let heartbeat, hasLease = false, restoredClean = false
  const locks = navigator.locks
  const owner = token(), lockKey = key + ':writer'
  // Older browsers use a renewable lease so a crashed tab cannot keep a permanent lock.
  const lease = () => JSON.parse(localStorage.getItem(lockKey) || 'null')
  const renew = () => localStorage.setItem(lockKey, JSON.stringify({ owner, until:Date.now() + 30000 }))
  const notify = value => { if (!stopped) status(value) }
  const block = reason => { blocked = true; clearTimeout(timer); notify(reason) }
  function canWrite() {
    if (stopped || blocked) return false
    if (hasLease) {
      try {
        if (lease()?.owner !== owner) { block('duplicate'); return false }
      } catch { /* compare-and-set on the server still protects storage-disabled browsers */ }
    }
    return true
  }
  function persist() {
    if (!state || !canWrite()) return false
    try {
      localStorage.setItem(key, JSON.stringify({ ...state, sync:{ base, pending, dirty } }))
      savedLocally = true
    } catch { savedLocally = false }
    return savedLocally
  }
  function schedule(delay) {
    if (timer || stopped || blocked) return
    timer = setTimeout(() => { timer = null; void flush() }, delay)
  }
  async function flush() {
    if (!canWrite()) return false
    if (!state || !dirty) return true
    if (!navigator.onLine) { notify(savedLocally ? 'offline' : 'unsafe'); return savedLocally }
    if (busy) {
      const result = await busy
      if (!result || !dirty || !canWrite()) return result && !blocked
      return flush()
    }
    clearTimeout(timer); timer = null
    const sending = serial, revision = token(), payload = JSON.stringify(state)
    pending = revision
    persist()
    lastSend = Date.now()
    busy = request({ op:'save', base, revision, payload }).then(result => {
      if (result.revision !== revision) throw Error('Checkpoint not acknowledged')
      base = revision; pending = ''
      if (!canWrite()) return false
      dirty = sending !== serial
      persist()
      if (dirty) schedule(4000)
      notify(dirty ? (savedLocally ? 'local' : 'pending') : savedLocally ? 'synced' : 'cloud')
      return true
    }).catch(async error => {
      if (stopped) return false
      if (['functions/already-exists','functions/failed-precondition','functions/permission-denied'].includes(error.code)) {
        block('conflict')
        return false
      }
      // A timeout may mean a lost acknowledgement. Reconcile before retrying.
      try {
        const remote = await request({ op:'read' })
        if (remote.revision === revision) {
          base = revision; pending = ''; dirty = sending !== serial
          persist()
          if (!dirty) { notify(savedLocally ? 'synced' : 'cloud'); return true }
        } else if (remote.revision !== base) { block('conflict'); return false }
      } catch { /* keep the local copy and retry */ }
      notify(savedLocally ? 'offline' : 'unsafe')
      schedule(15000)
      return false
    }).finally(() => { busy = null })
    return busy
  }
  function save(data, changed) {
    if (!canWrite() || !data.sectionIndex) return
    // Merely opening the same checkpoint on a second device must not create
    // a new revision and invalidate the active student's next answer.
    if (!state && restoredClean && lastSection === data.sectionKey) {
      state = data
      notify(persist() ? 'synced' : 'cloud')
      return
    }
    const moved = lastSection !== data.sectionKey
    lastSection = data.sectionKey
    // Timer-only ticks do not require another network write. Restoration deducts
    // the elapsed time from updatedAt even when the browser has been suspended.
    state = data
    if (!changed && !moved && !dirty && (!data.audioStarted || data.audioLocked)) { persist(); return }
    if (changed || moved) serial++
    dirty = true
    const ok = persist()
    notify(ok ? (navigator.onLine ? 'local' : 'offline') : navigator.onLine ? 'pending' : 'unsafe')
    if (moved) { clearTimeout(timer); timer = null }
    schedule(moved ? 100 : Math.max(300, lastSend + (ok ? 8000 : 1500) - Date.now()))
  }
  const online = () => { if (state && dirty) void flush() }
  const restored = e => { if (e.persisted) window.location.reload() }
  function close(remove = false) {
    if (stopped) return
    if (remove && canWrite()) {
      try { localStorage.removeItem(key) } catch { /* server submission is definitive */ }
    }
    stopped = true; clearTimeout(timer); clearInterval(heartbeat)
    window.removeEventListener('online', online)
    window.removeEventListener('pagehide', leave)
    if (!locks) {
      try { if (lease()?.owner === owner) localStorage.removeItem(lockKey) } catch { /* unavailable */ }
    }
    release?.()
  }
  function leave() {
    window.addEventListener('pageshow', restored, { once:true })
    close()
  }
  async function begin() {
    if (stopped) return
    if (!locks) {
      try {
        if (lease()?.until > Date.now()) { block('duplicate'); return }
        renew()
        hasLease = true
        heartbeat = setInterval(() => {
          try { if (canWrite()) renew() } catch { /* use cloud storage */ }
        }, 10000)
      } catch { /* no device storage */ }
    }
    window.addEventListener('pagehide', leave)
    window.addEventListener('online', online)
    let local = null, remote = null
    try { local = JSON.parse(localStorage.getItem(key)) } catch { /* try server copy */ }
    try { remote = await request({ op:'read' }) } catch (error) {
      if (stopped) return
      if (['functions/failed-precondition','functions/permission-denied'].includes(error.code)) {
        block('conflict'); return
      }
      if (!local) { block('unavailable'); return }
    }
    if (!canWrite()) return
    let draft = chooseDraft(local,remote)
    if (draft === 'conflict') {
      draft = await decide(local, JSON.parse(remote.payload))
      if (!canWrite()) return
    }
    base = remote?.revision ?? local?.sync?.base ?? ''
    restoredClean = !!remote?.revision && draft?.sync?.base === remote.revision && !draft.sync.dirty
    if (restoredClean) lastSection = draft.sectionKey
    notify(remote ? 'ready' : 'offline')
    ready(draft)
  }
  if (locks) {
    locks.request(lockKey, { ifAvailable:true }, async lock => {
      if (stopped) return
      if (!lock) { block('duplicate'); return }
      const held = new Promise(resolve => { release = resolve })
      try { await begin(); await held } catch { block('unavailable') }
    }).catch(() => block('unavailable'))
  } else void begin().catch(() => block('unavailable'))
  return { save, flush, close, canWrite, revision:() => base, local:() => savedLocally, active:() => !!state }
}
