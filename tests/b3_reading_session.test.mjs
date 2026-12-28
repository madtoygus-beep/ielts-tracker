import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSelfStudySession as createReadingSession } from '../src/services/selfStudySession.js'

const draft = q => ({ answers: { q }, studentNote: '', highlights: [], flaggedQuestions: [] })
const start = { action: 'start', packageId: 'p', masterId: 'm', generation: 0 }
function fixture(t) {
  const records = new Map()
  const storage = { setItem: (k, v) => records.set(k, v), getItem: k => records.get(k) ?? null, removeItem: k => records.delete(k),
    get length() { return records.size }, key: i => [...records.keys()][i] ?? null }
  let data = { status: 'active', masterId: 'm', attemptId: 'a', writerEpoch: 1, revision: 0, draft: draft(''),
    deadlineMs: 11000, serverNowMs: 1000, canWrite: true, source: { title: 'Exam' } }
  const calls = []
  const request = async input => {
    calls.push(input)
    if (input.action === 'save') data = { ...data, revision: data.revision + 1, draft: input.draft, saved: true }
    if (input.action === 'submit') data = { ...data, status: 'submitted', canWrite: false }
    return structuredClone(data)
  }
  const session = (options = {}) => {
    let gone = false
    const send = options.request || request
    const s = createReadingSession({ uid: 'solo', writerId: 'unique-tab', storage, delay: 60000, ...options,
      request: async input => { if (gone) throw new Error('page gone'); return send(input) } })
    // A reload or crash ends the page without running close() to its end.
    s.kill = () => { gone = true; s.close() }
    t.after(s.kill)
    return s
  }
  return { session, request, calls, records, update: patch => { data = { ...data, ...patch } } }
}

test('B3 client: explicit submit drains queued saves first and sends only a confirmed revision', async t => {
  const f = fixture(t)
  const s = f.session()
  await s.open(start)
  s.edit({ answers: { q: 'A' } })
  assert.equal(s.state().unsent, true)
  assert.equal(f.records.size, 1)
  assert.equal((await s.submit()).server.status, 'submitted')
  assert.deepEqual(f.calls.map(c => c.action), ['start', 'save', 'submit'])
  assert.equal(f.calls[2].revision, 1)
  assert.equal(f.calls[2].draft, undefined)
  assert.equal(f.records.size, 0)
  assert.throws(() => s.edit(draft('B')))
})

test('B3 client: losing the acknowledgment is reconciled by reading the server, without another debit or save', async t => {
  const f = fixture(t)
  const s = f.session({ request: async input => {
    const response = await f.request(input)
    if (input.action === 'save') throw new Error('offline')
    return response
  } })
  await s.open(start)
  s.edit(draft('A'))
  await assert.rejects(s.submit(), /offline/)
  assert.equal(s.state().unsent, true)
  const recovered = await s.refresh()
  assert.equal(recovered.unsent, false)
  assert.equal(recovered.server.revision, 1)
  assert.deepEqual(f.calls.map(c => c.action), ['start', 'save', 'resume'])
})

test('B3 client: offline answers remain visible after a timeout and are separate from scored answers', async t => {
  const f = fixture(t)
  const s = f.session({ request: async input => {
    if (input.action !== 'save') return f.request(input)
    return { ...(await f.request({ action: 'resume' })), status: 'submitted', timedOut: true, saved: false, canWrite: false }
  } })
  await s.open(start)
  s.edit(draft('B'))
  const final = await s.flush()
  assert.equal(final.needsReview, true)
  assert.equal(final.local.answers.q, 'B')
  assert.equal(final.server.draft.answers.q, '')
  assert.equal(f.records.size, 1)
  assert.throws(() => s.resolve('local'))
  s.resolve('server')
  assert.equal(f.records.size, 0)
})

test('B3 client: a reloaded draft cannot overwrite edits from another tab or leak across accounts', async t => {
  const f = fixture(t)
  const s = f.session()
  await s.open(start)
  s.edit(draft('A'))
  s.kill()
  f.update({ writerEpoch: 2, revision: 4, draft: draft('B') })
  const other = f.session({ uid: 'someone-else' })
  assert.equal((await other.open(start)).unsent, false)
  const restored = f.session()
  assert.equal((await restored.open(start)).needsReview, true)
  await restored.flush()
  assert.equal(f.calls.some(c => c.action === 'save'), false)
  await assert.rejects(restored.submit(), /Resolve/)
  restored.resolve('local')
  await restored.flush()
  assert.equal(f.calls.at(-1).revision, 4)
  assert.equal(f.calls.at(-1).writerEpoch, 2)
  assert.equal(restored.state().unsent, false)
})

test('B3 client: edits during a slow save are serialized on the latest revision', async t => {
  const f = fixture(t)
  const inflight = Promise.withResolvers()
  const release = Promise.withResolvers()
  const s = f.session({ request: async input => {
    if (input.action === 'save' && input.revision === 0) {
      inflight.resolve()
      await release.promise
    }
    return f.request(input)
  } })
  await s.open(start)
  s.edit(draft('A'))
  const saving = s.flush()
  await inflight.promise
  s.edit(draft('B'))
  release.resolve()
  await saving
  assert.deepEqual(f.calls.filter(c => c.action === 'save').map(c => [c.revision, c.draft.answers.q]), [[0, 'A'], [1, 'B']])
  assert.equal(s.state().unsent, false)
})

test('B4 client: typing on after a lost acknowledgment continues from the saved revision without a false conflict', async t => {
  const f = fixture(t)
  let drop = true
  const s = f.session({ request: async input => {
    const response = await f.request(input)
    if (input.action === 'save' && drop) { drop = false; throw new Error('offline') }
    return response
  } })
  await s.open(start)
  s.edit(draft('A'))
  await assert.rejects(s.flush(), /offline/)
  s.edit(draft('AB'))
  const done = await s.flush()
  assert.equal(done.needsReview, false)
  assert.equal(done.unsent, false)
  assert.deepEqual(f.calls.map(c => [c.action, c.revision]), [['start', undefined], ['save', 0], ['resume', 0], ['save', 1]])
  assert.equal(f.calls.at(-1).draft.answers.q, 'AB')
})

test('B4 client: a reload after a lost acknowledgment restores newer answers and saves them by itself', async t => {
  const f = fixture(t)
  const s = f.session({ request: async input => {
    const response = await f.request(input)
    if (input.action === 'save') throw new Error('offline')
    return response
  } })
  await s.open(start)
  s.edit(draft('A'))
  await assert.rejects(s.flush(), /offline/)
  s.edit(draft('AB'))
  s.kill()
  const saved = Promise.withResolvers()
  const next = f.session({ delay: 5, onChange: state => { if (state.server.revision === 2) saved.resolve(state) } })
  const opened = await next.open({ action: 'resume', attemptId: 'a' })
  assert.equal(opened.needsReview, false)
  assert.equal(opened.local.answers.q, 'AB')
  assert.equal((await saved.promise).unsent, false)
})

test('B4 client: a dropped connection is retried, a refusal is not', async t => {
  for (const [code, retried] of [['functions/unavailable', true], ['functions/permission-denied', false]]) {
    const f = fixture(t)
    let failing = true
    const s = f.session({ retryDelay: 5, request: async input => {
      if (input.action === 'save' && failing) { failing = false; throw Object.assign(new Error('failed'), { code }) }
      return f.request(input)
    } })
    await s.open(start)
    s.edit(draft('A'))
    await assert.rejects(s.flush())
    assert.equal(s.state().error, code)
    await new Promise(resolve => setTimeout(resolve, 60))
    assert.equal(s.state().unsent, !retried)
    assert.equal(s.state().local?.answers.q, retried ? undefined : 'A')
  }
})

test('B4 client: after another tab takes over, the old tab turns read-only at once and keeps its unsent answers', async t => {
  const f = fixture(t)
  const locked = Promise.withResolvers()
  const s = f.session({ retryDelay: 20, onChange: state => { if (state.server?.canWrite === false) locked.resolve(state) }, request: async input => {
    if (input.action === 'save') throw Object.assign(new Error('changed'), { code: 'functions/failed-precondition' })
    const response = await f.request(input)
    return input.action === 'resume' ? { ...response, canWrite: false, writerEpoch: 2 } : response
  } })
  await s.open(start)
  s.edit(draft('A'))
  await assert.rejects(s.flush())
  const state = await locked.promise
  assert.equal(state.editable, false)
  assert.equal(state.local.answers.q, 'A')
  assert.equal(f.calls.filter(c => c.action === 'save').length, 0)
})

test('B5 client: a save in one tab keeps the unsent backup of another open tab', async t => {
  const f = fixture(t)
  const liveWriters = async () => ['tab-one', 'tab-two']
  const one = f.session({ writerId: 'tab-one', liveWriters })
  await one.open(start)
  one.edit(draft('unsent in one'))
  const two = f.session({ writerId: 'tab-two', liveWriters })
  assert.equal((await two.open(start)).unsent, false)
  f.update({ writerEpoch: 2 })
  await two.refresh()
  two.edit(draft('from two'))
  await two.flush()
  one.kill()
  const reloaded = f.session({ writerId: 'tab-one', liveWriters })
  const state = await reloaded.open(start)
  assert.equal(state.needsReview, true)
  assert.equal(state.local.answers.q, 'unsent in one')
  assert.equal(state.server.draft.answers.q, 'from two')
})

test('B5 client: the backup of a closed tab is recovered once, only for the same learner and attempt', async t => {
  const f = fixture(t)
  const closed = f.session({ writerId: 'closed-tab' })
  await closed.open(start)
  closed.edit(draft('left behind'))
  closed.kill()
  f.records.set('unrelated', 'not json')
  assert.equal((await f.session({ uid: 'someone-else', writerId: 'new-tab' }).open(start)).unsent, false)
  const next = await f.session({ writerId: 'new-tab' }).open(start)
  assert.equal(next.local.answers.q, 'left behind')
  assert.equal((await f.session({ writerId: 'third-tab', liveWriters: async () => ['new-tab'] }).open(start)).unsent, false)
  assert.equal([...f.records.keys()].filter(key => key.includes('individual')).length, 1)
})

test('B4 client: steady typing still saves, and answers lock early enough for the final save', async t => {
  const f = fixture(t)
  let elapsed = 0
  const s = f.session({ delay: 20, clock: () => elapsed })
  await s.open(start)
  for (let i = 0; i < 12; i++) {
    s.edit(draft('x'.repeat(i + 1)))
    await new Promise(resolve => setTimeout(resolve, 8))
  }
  assert.ok(f.calls.filter(c => c.action === 'save').length >= 2)
  s.edit(draft('last'))
  elapsed = 8500
  assert.equal(s.state().editable, false)
  assert.equal(s.state().remainingMs, 0)
  assert.throws(() => s.edit(draft('too late')))
  assert.equal((await s.flush()).server.draft.answers.q, 'last')
})

test('B4 client: snapshots share the exam text but never the editable draft', async t => {
  const f = fixture(t)
  const s = f.session()
  const first = await s.open(start)
  s.edit(draft('A'))
  assert.equal(s.state().server.source, first.server.source)
  s.state().local.answers.q = 'changed'
  assert.equal(s.draft().answers.q, 'A')
})

test('B3 client: server time locks input and a storage failure is visible', async t => {
  const f = fixture(t)
  let elapsed = 0
  const s = f.session({ clock: () => elapsed, storage: null })
  await s.open(start)
  s.edit(draft('A'))
  assert.equal(s.state().recoverable, false)
  elapsed = 10000
  assert.equal(s.state().remainingMs, 0)
  assert.throws(() => s.edit(draft('B')))
  assert.equal(s.state().local.answers.q, 'A')
})

test('B3 client: auto-save confirms a change and preserves the passage on a compact response', async t => {
  const f = fixture(t)
  const confirmed = Promise.withResolvers()
  const s = f.session({ delay: 5, request: async input => {
    const response = await f.request(input)
    if (input.action === 'save') delete response.source
    return response
  }, onChange: state => { if (state.server?.revision === 1) confirmed.resolve(state) } })
  await s.open(start)
  s.edit(draft('A'))
  const result = await confirmed.promise
  assert.equal(result.server.source.title, 'Exam')
  assert.equal(result.unsent, false)
})

const settle = () => new Promise(resolve => setTimeout(resolve, 10))

test('B6 client: leaving inside the app saves the last answer and clears its backup', async t => {
  const f = fixture(t)
  const s = f.session()
  await s.open(start)
  s.edit(draft('last'))
  s.close()
  await settle()
  assert.deepEqual(f.calls.map(c => c.action), ['start', 'save'])
  assert.equal(f.calls[1].draft.answers.q, 'last')
  assert.equal(f.records.size, 0)
  s.close()
  await settle()
  assert.equal(f.calls.length, 2)
})

test('B6 client: leaving during a save follows only the revision this tab wrote', async t => {
  for (const takenOver of [false, true]) {
    const f = fixture(t)
    const gate = Promise.withResolvers()
    let first = true
    const s = f.session({ request: async input => {
      const response = await f.request(input)
      if (input.action === 'save' && first) {
        first = false
        await gate.promise
        if (takenOver) return { ...response, canWrite: false, writerEpoch: 2, revision: 7, draft: draft('other tab') }
      }
      return response
    } })
    await s.open(start)
    s.edit(draft('A'))
    const saving = s.flush().catch(() => {})
    await settle()
    s.edit(draft('AB'))
    s.close()
    gate.resolve()
    await saving
    await settle()
    const saves = f.calls.filter(c => c.action === 'save')
    assert.deepEqual(saves.map(c => [c.revision, c.draft.answers.q]), takenOver ? [[0, 'A']] : [[0, 'A'], [1, 'AB']])
    // Answers that did not reach the server stay on the device.
    assert.equal(f.records.size, takenOver ? 1 : 0)
  }
})

test('B6 client: a failed last save keeps the backup, and a newer session keeps its own', async t => {
  const f = fixture(t)
  const s = f.session({ request: async input => {
    if (input.action === 'save') throw new Error('offline')
    return f.request(input)
  } })
  await s.open(start)
  s.edit(draft('kept'))
  s.close()
  await settle()
  assert.equal(f.records.size, 1)

  const gate = Promise.withResolvers()
  const old = f.session({ request: async input => {
    if (input.action === 'save') await gate.promise
    return f.request(input)
  } })
  await old.open(start)
  old.resolve('local')
  old.close()
  const next = f.session()
  await next.open(start)
  next.edit(draft('newer'))
  gate.resolve()
  await settle()
  assert.equal(JSON.parse([...f.records.values()][0]).draft.answers.q, 'newer')
})

test('B6 client: a late reply never gives time back, and a slow first reply is checked again', async t => {
  const f = fixture(t)
  let now = 0
  const wait = { start: 0, resume: 0 }
  const s = f.session({ clock: () => now, request: async input => {
    const response = await f.request(input)
    now += wait[input.action] || 0
    return response
  } })
  await s.open(start)
  assert.equal(s.timeLeft(), 8000)
  f.update({ serverNowMs: 1000 })
  wait.resume = 4000
  await s.refresh()
  assert.equal(s.timeLeft(), 4000)

  const g = fixture(t)
  now = 0
  const slow = g.session({ clock: () => now, request: async input => {
    const response = await g.request(input)
    if (input.action === 'start') { now += 3000; g.update({ serverNowMs: 4000 }) }
    return response
  } })
  await slow.open(start)
  await settle()
  assert.deepEqual(g.calls.map(c => c.action), ['start', 'resume'])
  assert.equal(slow.timeLeft(), 5000)
})

test('B6 client: leaving after a lost acknowledgment checks the server before the last save', async t => {
  const f = fixture(t)
  let lose = true
  const s = f.session({ request: async input => {
    const response = await f.request(input)
    if (input.action === 'save' && lose) { lose = false; throw new Error('offline') }
    return response
  } })
  await s.open(start)
  s.edit(draft('A'))
  await assert.rejects(s.flush(), /offline/)
  s.edit(draft('AB'))
  s.close()
  await settle()
  assert.deepEqual(f.calls.map(c => c.action), ['start', 'save', 'resume', 'save'])
  assert.deepEqual([f.calls[3].revision, f.calls[3].draft.answers.q], [1, 'AB'])
  assert.equal(f.records.size, 0)
})
