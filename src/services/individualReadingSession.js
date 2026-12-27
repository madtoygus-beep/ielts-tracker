// One instance per tab and attempt. The caller supplies an authenticated
// selfStudyReading transport. The server owns time, eligibility and scores.
function sameData(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameData(a[key], b[key]))
}

export function createReadingSession({
  uid, request, storage, onChange = () => {}, writerId = crypto.randomUUID(),
  clock = () => performance.now(), delay = 300
}) {
  if (!uid || typeof request !== 'function') throw new Error('An authenticated learner is required.')
  let server, key, pending, saveTimer, expiryTimer, lastSync, error
  let closed = false, finishing = false, recoverable = true
  let queue = Promise.resolve()

  const remaining = () => server?.status === 'active'
    ? Math.max(0, server.deadlineMs - server.serverNowMs - (clock() - lastSync)) : 0
  const writable = () => !closed && server?.canWrite && remaining() > 0
  const review = () => Boolean(pending && (!writable() || pending.revision !== server.revision ||
    pending.writerEpoch !== server.writerEpoch))
  const state = () => structuredClone({
    server, local: pending?.draft, remainingMs: remaining(), editable: Boolean(writable() && !finishing && !review()),
    needsReview: review(), unsent: Boolean(pending), recoverable, finishing, error
  })
  const notify = () => { if (!closed) onChange(state()) }

  function persist() {
    try {
      if (pending) storage.setItem(key, JSON.stringify(pending))
      else storage.removeItem(key)
      recoverable = true
    } catch { recoverable = false }
  }

  function enqueue(task) {
    const next = queue.then(async () => {
      if (closed) throw new Error('Session closed.')
      try {
        return await task()
      } catch (err) {
        error = err.code || 'unconfirmed'
        notify()
        throw err
      }
    })
    queue = next.catch(() => {})
    return next
  }

  function accept(response, sent) {
    if (closed) return
    if (server && response.attemptId !== server.attemptId) throw new Error('Attempt changed.')
    if (!server) {
      key = JSON.stringify(['individual', 'reading', uid, response.masterId, response.attemptId])
      try { pending = JSON.parse(storage.getItem(key)) } catch { recoverable = false }
    }
    // A successful save need not resend the passage. Never persist exam content.
    server = { ...response }
    lastSync = clock()
    error = null
    if (pending && sameData(pending.draft, server.draft)) {
      pending = null
      persist()
    } else if (pending && sent && server.canWrite && sameData(sent.draft, server.draft)) {
      // The student typed again while the earlier revision was in flight.
      pending.revision = server.revision
      persist()
    }
    clearTimeout(expiryTimer)
    if (server.status === 'active') {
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
  async function send(action, extra = {}, sent) {
    const response = await request({ action, ...fields(), ...extra })
    const next = response.status === 'active' && !response.source ? { ...response, source: server.source } : response
    const snapshot = accept(next, sent)
    if (action === 'save' && next.status === 'active' && (!next.saved || !sameData(sent.draft, next.draft))) {
      throw new Error('The server has not confirmed this draft.')
    }
    return snapshot
  }
  function refresh() { return enqueue(() => send('resume')) }
  async function drain() {
    clearTimeout(saveTimer)
    while (pending && writable() && !review()) {
      const sent = pending
      await send('save', { draft: sent.draft }, sent)
    }
    return state()
  }
  function flush() { return enqueue(drain) }
  function schedule() {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => flush().catch(() => {}), delay)
  }
  function edit(draft) {
    if (!writable() || finishing || review()) throw new Error('Draft is locked.')
    pending = {
      revision: server.revision, writerEpoch: server.writerEpoch,
      draft: structuredClone({ answers: draft.answers, flaggedQuestions: draft.flaggedQuestions ?? [],
        highlights: draft.highlights ?? [], studentNote: draft.studentNote ?? '' })
    }
    persist()
    notify()
    schedule()
  }
  return {
    state, edit, flush, refresh,
    open: data => enqueue(async () => {
      if (server || !['start', 'resume'].includes(data.action)) throw new Error('Invalid session open.')
      return accept(await request({ ...data, writerId }))
    }),
    takeOver: () => enqueue(() => send('takeover', { confirm: true })),
    // Explicit decision after showing the two versions. Stale edits are never
    // automatically rebased on another tab's answers.
    resolve(choice) {
      if (!pending || closed || finishing) throw new Error('No draft to resolve.')
      if (choice === 'server') { pending = null; persist(); notify(); return }
      if (choice !== 'local' || !writable()) throw new Error('Draft is locked.')
      pending = { ...pending, revision: server.revision, writerEpoch: server.writerEpoch }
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
    close() {
      closed = true
      clearTimeout(saveTimer)
      clearTimeout(expiryTimer)
    }
  }
}
