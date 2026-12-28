// One instance per tab and attempt. The caller supplies an authenticated
// self-study transport for the exam type. The server owns time, eligibility and scores.
function sameData(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameData(a[key], b[key]))
}

// Editing stops shortly before the server deadline so that the last answers
// can still be received in time.
const LOCK_MS = 2000
// Above this, the first reading of the server clock is worth a second look.
const SLOW_MS = 1500
const FINAL_ERRORS = /(permission-denied|unauthenticated|invalid-argument|not-found)$/

export function createSelfStudySession({
  uid, examType = 'reading', request, storage, onChange = () => {}, writerId = crypto.randomUUID(), liveWriters = async () => [],
  clock = () => performance.now(), delay = 1500, retryDelay = 4000
}) {
  if (!uid || typeof request !== 'function') throw new Error('An authenticated learner is required.')
  let server, key, pending, saveTimer, retryTimer, lockTimer, expiryTimer, error, lastReply
  // Server time minus this device's clock. A reply is always late, never early,
  // so the largest difference seen is the closest to the truth.
  let offset = -Infinity
  let closed = false, finishing = false, recoverable = true, uncertain = false, failures = 0
  let queue = Promise.resolve(), live = []

  const remaining = () => server?.status === 'active'
    ? Math.max(0, server.deadlineMs - clock() - offset) : 0
  const writable = () => !closed && server?.canWrite && remaining() > 0
  const review = () => Boolean(pending && (!writable() || pending.revision !== server.revision ||
    pending.writerEpoch !== server.writerEpoch))
  const editingMs = () => Math.max(0, remaining() - LOCK_MS)
  const editable = () => Boolean(writable() && editingMs() > 0 && !finishing && !review())
  const state = () => {
    // The exam text never changes within an attempt. Share it instead of
    // copying a long passage on every keystroke.
    const { source, ...rest } = server || {}
    const copy = structuredClone({ server: server && rest, local: pending?.draft, remainingMs: editingMs(),
      editable: editable(), needsReview: review(), unsent: Boolean(pending), recoverable, finishing, error })
    if (server) copy.server.source = source
    return copy
  }
  const notify = () => { if (!closed) onChange(state()) }

  function persist() {
    try {
      if (pending) storage.setItem(key, JSON.stringify({ ...pending, at: Date.now() }))
      else storage.removeItem(key)
      recoverable = true
    } catch { recoverable = false }
  }

  // Each tab keeps its own backup, so one tab's save cannot delete answers that
  // another tab has not sent. A closed tab's backup passes to the next one.
  function restore(scope) {
    key = JSON.stringify([...scope, writerId])
    const own = storage.getItem(key)
    if (own) return JSON.parse(own)
    let newest = null
    for (let i = 0; i < storage.length; i++) {
      const name = storage.key(i)
      let parts
      try { parts = JSON.parse(name) } catch { continue }
      if (!Array.isArray(parts) || parts.length !== scope.length + 1 ||
          !scope.every((value, n) => parts[n] === value) || live.includes(parts.at(-1))) continue
      const value = JSON.parse(storage.getItem(name))
      if (!newest || value.at > newest.value.at) newest = { name, value }
    }
    if (!newest) return null
    storage.setItem(key, JSON.stringify(newest.value))
    storage.removeItem(newest.name)
    return newest.value
  }

  function enqueue(task) {
    const next = queue.then(async () => {
      if (closed) throw new Error('Session closed.')
      try {
        return await task()
      } catch (err) {
        error = err.code || 'unconfirmed'
        // The server may or may not have received it. Look before sending again.
        uncertain = true
        // A conflict means another tab wrote or took over: find out at once.
        const conflict = error.endsWith('failed-precondition') && failures === 0
        if (server?.status === 'active' && !FINAL_ERRORS.test(error)) retryLater(conflict ? Math.min(retryDelay, 300) : undefined)
        notify()
        throw err
      }
    })
    queue = next.catch(() => {})
    return next
  }

  function retryLater(wait) {
    clearTimeout(retryTimer)
    if (closed) return
    retryTimer = setTimeout(() => flush().catch(() => {}), wait ?? Math.min(retryDelay * 2 ** failures, 30000))
    failures += 1
  }

  function accept(response) {
    if (closed) { lastReply = response; return }
    if (server && response.attemptId !== server.attemptId) throw new Error('Attempt changed.')
    if (!server) {
      try {
        pending = restore(['individual', examType, uid, response.masterId, response.attemptId])
      } catch { recoverable = false }
    }
    // A successful save need not resend the passage. Never persist exam content.
    server = { ...response, source: response.status === 'active' && server?.source ? server.source : response.source }
    offset = Math.max(offset, response.serverNowMs - clock())
    error = null
    uncertain = false
    failures = 0
    clearTimeout(retryTimer)
    if (pending && sameData(pending.draft, server.draft)) {
      pending = null
      persist()
    } else if (pending?.sent && server.canWrite && pending.writerEpoch === server.writerEpoch &&
        pending.revision + 1 === server.revision && sameData(pending.sent, server.draft)) {
      // The student typed again after this tab sent the now saved revision.
      pending = { revision: server.revision, writerEpoch: server.writerEpoch, draft: pending.draft }
      persist()
    }
    clearTimeout(lockTimer)
    clearTimeout(expiryTimer)
    if (server.status === 'active') {
      lockTimer = setTimeout(() => {
        notify()
        if (pending) flush().catch(() => {})
      }, Math.min(editingMs() + 10, 2147483647))
      expiryTimer = setTimeout(() => {
        notify()
        refresh().catch(() => {})
      }, Math.min(remaining() + 50, 2147483647))
    }
    notify()
    return state()
  }

  function fields() {
    return { writerId, attemptId: server.attemptId, writerEpoch: server.writerEpoch, revision: server.revision }
  }
  async function send(action, extra = {}) {
    const response = await request({ action, ...fields(), ...extra })
    const snapshot = accept(response)
    if (action === 'save' && response.status === 'active' && (!response.saved || !sameData(extra.draft, response.draft))) {
      throw new Error('The server has not confirmed this draft.')
    }
    return snapshot
  }
  function refresh() { return enqueue(() => send('resume')) }
  async function drain({ once = false } = {}) {
    clearTimeout(saveTimer)
    saveTimer = null
    if (server?.status === 'active' && (uncertain || remaining() === 0)) await send('resume')
    while (pending && writable() && !review()) {
      pending = { ...pending, sent: pending.draft }
      persist()
      await send('save', { draft: pending.sent })
      if (once) break
    }
    if (pending && writable() && !review()) schedule()
    return state()
  }
  function flush() { return enqueue(drain) }
  // Do not restart the timer on every keystroke: steady typing must still save.
  function schedule() {
    saveTimer ??= setTimeout(() => enqueue(() => drain({ once: true })).catch(() => {}), delay)
  }
  function edit(draft) {
    if (!editable()) throw new Error('Draft is locked.')
    pending = {
      revision: server.revision, writerEpoch: server.writerEpoch, sent: pending?.sent,
      draft: structuredClone({ answers: draft.answers, flaggedQuestions: draft.flaggedQuestions ?? [],
        highlights: draft.highlights ?? [], studentNote: draft.studentNote ?? '' })
    }
    persist()
    notify()
    schedule()
  }
  return {
    state, edit, flush, refresh, timeLeft: editingMs,
    draft: () => pending?.draft ?? server?.draft,
    open: data => enqueue(async () => {
      if (server || !['start', 'resume'].includes(data.action)) throw new Error('Invalid session open.')
      const asked = clock()
      const response = await request({ ...data, writerId })
      const slow = clock() - asked > SLOW_MS
      live = await liveWriters().catch(() => [])
      const opened = accept(response)
      // A learner who only reads sends nothing else that could correct the timer.
      if (slow && server?.status === 'active') refresh().catch(() => {})
      // Answers kept on this device from before a reload.
      if (pending && writable() && !review()) schedule()
      return opened
    }),
    // After sleep or a reconnect, trust the server clock and draft again.
    sync: () => enqueue(() => {
      uncertain = true
      return drain()
    }),
    takeOver: () => enqueue(() => send('takeover', { confirm: true })),
    // Explicit decision after showing the two versions. Stale edits are never
    // automatically rebased on another tab's answers.
    resolve(choice) {
      if (!pending || closed || finishing) throw new Error('No draft to resolve.')
      if (choice === 'server') { pending = null; persist(); notify(); return }
      if (choice !== 'local' || !writable()) throw new Error('Draft is locked.')
      pending = { draft: pending.draft, revision: server.revision, writerEpoch: server.writerEpoch }
      persist()
      notify()
      schedule()
    },
    submit() {
      if (finishing || closed) return Promise.reject(new Error('Submission in progress.'))
      finishing = true
      notify()
      return enqueue(async () => {
        try {
          await drain()
          if (server.status !== 'active') return state()
          if (remaining() === 0) return await send('resume')
          if (!writable() || pending) throw new Error('Resolve unconfirmed answers before submitting.')
          return await send('submit')
        } finally {
          finishing = false
          notify()
        }
      }).then(state)
    },
    // Leaving the page inside the app must not drop the last answers. From here
    // on this session only finishes one save. A new session of the same tab may
    // already own the backup, so remove it only if it is still the same.
    close() {
      if (closed) return
      const last = pending && writable() && !review() ? pending : null
      closed = true
      for (const timer of [saveTimer, retryTimer, lockTimer, expiryTimer]) clearTimeout(timer)
      if (!last) return
      const { attemptId } = server
      let kept = null
      try { kept = storage.getItem(key) } catch { /* No backup to clean up. */ }
      const forget = () => { if (kept && storage.getItem(key) === kept) storage.removeItem(key) }
      queue = queue.then(async () => {
        let { revision } = last
        // An earlier save may have reached the server without its reply. Look first.
        if (!lastReply && uncertain) lastReply = await request({ action: 'resume', writerId, attemptId })
        // A request was still running. Follow it only if it confirmed this tab's own save.
        if (lastReply) {
          if (lastReply.status !== 'active' || !lastReply.canWrite || lastReply.writerEpoch !== last.writerEpoch) return
          if (sameData(lastReply.draft, last.draft)) return forget()
          if (lastReply.revision !== revision) {
            if (lastReply.revision !== revision + 1 || !sameData(last.sent, lastReply.draft)) return
            revision = lastReply.revision
          }
        }
        const response = await request({ action: 'save', writerId, attemptId, writerEpoch: last.writerEpoch, revision, draft: last.draft })
        if (response.saved && sameData(response.draft, last.draft)) forget()
      }).catch(() => {})
    }
  }
}
