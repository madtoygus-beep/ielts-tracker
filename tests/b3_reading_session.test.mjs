import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createReadingSession } from '../src/services/individualReadingSession.js'

const draft = q => ({ answers: { q }, studentNote: '', highlights: [], flaggedQuestions: [] })
const start = { action: 'start', packageId: 'p', masterId: 'm', generation: 0 }
function fixture(t) {
  const records = new Map()
  const storage = { setItem: (k, v) => records.set(k, v), getItem: k => records.get(k) ?? null, removeItem: k => records.delete(k) }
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
    const s = createReadingSession({ uid: 'solo', request, writerId: 'unique-tab', storage, delay: 60000, ...options })
    t.after(() => s.close())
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
  s.close()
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
