// B29: what must hold when a device's storage, microphone or recorder misbehaves.
// Synthetic data only: no browser, microphone or network.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createSpeakingRecorderWatch, requestSpeakingMicrophone, withSpeakingAudioTimeout } from '../../src/services/speakingRecorderLifecycle.js'
import { answerWav, limitWav, wavIsDead, wavSeconds } from '../../src/services/speakingAudio.js'
import { browserSpeakingRuntime } from '../../src/services/speakingRecorderRuntime.js'

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
let copies = 0
const freshOutbox = () => import(`../../src/services/speakingAudio.js?b29=${++copies}`)

// A small IndexedDB whose faults can be switched on.
function database(t) {
  const data = new Map(), state = { fault: '', puts: 0, closed: 0, opens: [], held: [] }
  globalThis.indexedDB = { open() {
    const req = {}
    state.opens.push(req)
    if (state.fault === 'throws') throw Error('SecurityError')
    req.answer = () => {
      req.result = { close: () => { state.closed++ }, transaction() {
        const tx = {}, changes = []
        const op = (run, change) => { const r = {}; if (change) changes.push(change); queueMicrotask(() => { r.result = run(); r.onsuccess?.() }); return r }
        tx.abort = () => { tx.aborted = true; queueMicrotask(() => tx.onabort?.()) }
        tx.objectStore = () => ({
          get: key => op(() => data.get(key)), getAllKeys: () => op(() => [...data.keys()]),
          delete: key => op(() => undefined, () => data.delete(key)),
          put(value, key) { state.puts++; if (state.fault === 'clone') throw Error('DataCloneError'); return op(() => key, () => data.set(key, value)) }
        })
        const finish = () => { if (!tx.aborted) { changes.forEach(change => change()); tx.oncomplete?.() } }
        if (state.fault === 'abort') setImmediate(() => tx.onabort?.())
        else if (state.fault === 'transaction') state.held.push(finish)
        else setImmediate(finish)
        return tx
      } }
      req.onsuccess?.()
    }
    if (state.fault !== 'open') queueMicrotask(req.answer)
    return req
  } }
  t.after(() => { delete globalThis.indexedDB })
  return { data, state }
}

test('B29 storage: every failure ends, frees the queue and keeps the value for a retry on this page', async t => {
  for (const fault of ['throws', 'open', 'clone', 'abort', 'transaction']) {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
    const { data, state } = database(t), { outbox } = await freshOutbox()
    state.fault = fault
    const write = assert.rejects(outbox('k', { kind: 'raw', n: 1 }), /unavailable/), read = outbox('k')
    for (let i = 0; i < 3; i++) { await new Promise(setImmediate); await flush() }
    // Only storage that never answers takes the full wait.
    if (['open', 'transaction'].includes(fault)) t.mock.timers.tick(4000)
    await write
    assert.deepEqual(await read, { kind: 'raw', n: 1 }, fault)
    state.fault = ''; t.mock.timers.tick(15000)
    await outbox('k', { n: 2 })
    assert.deepEqual([data.get('k'), await outbox('k')], [{ n: 2 }, { n: 2 }], fault)
    t.mock.timers.reset()
  }
})

test('B29 storage: a database that opens too late is closed and writes nothing old', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const { data, state } = database(t), { outbox } = await freshOutbox()
  state.fault = 'open'
  const write = assert.rejects(outbox('k', { n: 'old' }))
  await flush(); t.mock.timers.tick(4000); await write
  state.fault = ''; state.opens[0].answer(); await new Promise(setImmediate)
  assert.deepEqual([data.size, state.puts, state.closed], [0, 0, 1])
  // Storage that did not answer is not asked again at once: saving goes on without waiting.
  await assert.rejects(outbox('k', { n: 'new' }))
  assert.equal(state.opens.length, 1)
  assert.deepEqual(await outbox('k'), { n: 'new' })
})

test('B29 storage: waiting copies of one recording are replaced by the newest, in order with other steps', async t => {
  const { data, state } = database(t), { outbox } = await freshOutbox()
  const writes = [1, 2, 3, 4, 5].map(n => outbox('k', { n })), other = outbox('other', { n: 9 })
  await Promise.all([...writes, other])
  assert.deepEqual([state.puts, data.get('k'), data.get('other')], [3, { n: 5 }, { n: 9 }])
  outbox('k', { n: 6 }); const seen = outbox('k'); outbox('k', null)
  assert.deepEqual(await seen, { n: 6 })
  assert.equal(await outbox('k'), undefined)
})

test('B29 storage: clearing a learner also forgets what only this page held', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const { state } = database(t), { outbox, clearOutbox } = await freshOutbox()
  state.fault = 'clone'
  for (const key of ['a:1', 'b:1']) await assert.rejects(outbox(key, { key }))
  state.fault = ''
  await clearOutbox(['a:'])
  assert.deepEqual([await outbox('a:1'), await outbox('b:1')], [undefined, { key: 'b:1' }])
})

function watched() {
  let at = 0
  const recorder = { state: 'recording' }, track = { readyState: 'live', muted: false }, watch = createSpeakingRecorderWatch({ now: () => at })
  // The screen's clock: five looks a second, one data packet a second.
  const run = (ms, { data = true, hidden = false } = {}) => {
    for (const end = at + ms; at < end;) { at += 200; if (data && at % 1000 === 0) watch.data(16000); const problem = watch.check(recorder, track, hidden); if (problem) return problem }
    return ''
  }
  return { recorder, track, watch, run, skip: ms => { at += ms } }
}

test('B29 watch: a lost microphone or recorder is noticed, a silent or recovering one is not', () => {
  let w = watched()
  assert.equal(w.run(120000), '') // Two minutes, whatever the learner says or does not say.
  w.track.muted = true; assert.equal(w.run(800), ''); w.track.muted = false
  assert.deepEqual([w.run(10000), w.watch.gap], ['', false])
  w.track.muted = true; assert.match(w.run(4000), /muted/)
  w = watched(); w.run(2000); w.recorder.state = 'paused'; assert.match(w.run(2500), /stopped recording/)
  w = watched(); w.run(2000); w.recorder.state = 'inactive'; assert.match(w.run(2500), /stopped recording/)
  w = watched(); w.run(2000); w.track.readyState = 'ended'; assert.match(w.run(200), /disconnected/)
  w = watched(); assert.match(w.run(7000, { data: false }), /stopped recording/)
})

test('B29 watch: behind a locked screen late data ends nothing, and real faults are judged on return', () => {
  let w = watched()
  w.run(2000)
  assert.equal(w.run(60000, { data: false, hidden: true }), '')
  w.watch.data(900000) // One large packet.
  assert.equal(w.run(20000), '')
  // Frozen without a single look, then data only after a moment.
  w.skip(90000); assert.equal(w.run(5000, { data: false }), ''); assert.equal(w.run(5000), '')
  // A call: muted while away. Back and well: goes on, but the gap is known.
  w.track.muted = true; assert.equal(w.run(8000, { hidden: true }), '')
  w.track.muted = false; assert.deepEqual([w.run(10000), w.watch.gap], ['', true])
  // Back and still muted, or no data any more: a fault. A lost microphone counts at once.
  w.track.muted = true; w.run(5000, { hidden: true }); assert.match(w.run(4000), /muted/)
  w = watched(); w.run(5000, { data: false, hidden: true }); assert.match(w.run(7000, { data: false }), /stopped recording/)
  w = watched(); w.track.readyState = 'ended'; assert.match(w.run(200, { hidden: true }), /disconnected/)
})

test('B29 watch: only packets that hold next to nothing ask for an early listen', () => {
  const w = createSpeakingRecorderWatch({ now: () => 0 })
  for (let i = 0; i < 4; i++) w.data(254)
  assert.equal(w.thin, false)
  w.data(254); assert.equal(w.thin, true)
  w.data(16438); assert.equal(w.thin, false)
})

test('B29 microphone: an unanswered request ends, its late stream is closed, and refusals are explained', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let give, stopped = 0
  const asking = requestSpeakingMicrophone(() => new Promise(resolve => { give = resolve }), { timeoutMs: 10000 })
  await flush(); t.mock.timers.tick(10000)
  await assert.rejects(asking, /did not respond/)
  give({ getTracks: () => [{ stop: () => { stopped++ } }] }); await flush()
  assert.equal(stopped, 1)
  for (const [name, text] of [['NotAllowedError', /blocked/], ['NotFoundError', /No microphone/], ['NotReadableError', /other apps/]])
    await assert.rejects(requestSpeakingMicrophone(async () => { throw Object.assign(Error('raw'), { name }) }), error => error.name === name && text.test(error.message))
  const stream = { getTracks: () => [{ stop: () => assert.fail('a stream in time stays open') }] }
  assert.equal(await requestSpeakingMicrophone(async () => stream), stream)
})

test('B29 saving: a server that never answers gives the screen back with its own message', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const saving = withSpeakingAudioTimeout(() => new Promise(() => {}), { timeoutMs: 90000, message: 'no answer' })
  await flush(); t.mock.timers.tick(90000)
  await assert.rejects(saving, /no answer/)
})

const wav = (seconds, value = 1000) => new Blob([new Uint8Array(44), Int16Array.from({ length: seconds * 16000 }, () => value)])
test('B29 audio: parts are joined and kept within the question time, one unreadable part does not lose the rest', async () => {
  const same = async part => { if (part === 'bad') throw Object.assign(Error('damaged'), { name: 'EncodingError' }); if (part === 'slow') throw Error('took too long'); return part }
  assert.equal(wavSeconds(await answerWav([wav(2), wav(3)], same, 30)), 5)
  const joined = await answerWav([wav(2), 'bad', wav(4)], same, 5), head = new DataView(await joined.arrayBuffer())
  assert.deepEqual([wavSeconds(joined), head.getUint32(40, true), head.getUint32(4, true), head.getUint32(24, true), head.getInt16(44, true)], [5, 160000, 160036, 16000, 1000])
  await assert.rejects(answerWav(['bad'], same, 5), /damaged/)
  await assert.rejects(answerWav(['bad', 'bad'], same, 5), /damaged/)
  await assert.rejects(answerWav([wav(2), 'slow'], same, 5), /too long/) // May still be readable: nothing is dropped.
  const short = wav(2)
  assert.equal(limitWav(short, 5), short)
})

test('B29 audio: only digital silence counts as a dead microphone, a quiet room does not', async () => {
  assert.equal(await wavIsDead(wav(2, 0)), true)
  assert.equal(await wavIsDead(wav(2, 12)), false)
  const lost = new Blob([wav(3), new Uint8Array(5 * 32000)])
  assert.deepEqual([await wavIsDead(lost), await wavIsDead(lost, 5)], [false, true])
})

test('B29 screen lock: held while visible, asked again on return, released, and never required', async t => {
  const listeners = new Set(), log = []
  const doc = { visibilityState: 'visible', addEventListener: (_, f) => listeners.add(f), removeEventListener: (_, f) => listeners.delete(f) }
  const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const wake = value => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { wakeLock: value } })
  globalThis.document = doc
  t.after(() => { delete globalThis.document; Object.defineProperty(globalThis, 'navigator', navigatorBefore) })
  wake({ request: async () => { log.push('on'); return { release: async () => log.push('off') } } })
  let release = browserSpeakingRuntime.keepAwake(); await flush()
  doc.visibilityState = 'hidden'; listeners.forEach(f => f()); await flush()
  doc.visibilityState = 'visible'; listeners.forEach(f => f()); await flush()
  release(); await flush()
  assert.deepEqual([log, listeners.size], [['on', 'on', 'off'], 0])
  let grant
  wake({ request: () => new Promise(resolve => { grant = resolve }) })
  release = browserSpeakingRuntime.keepAwake(); await flush(); release()
  grant({ release: async () => log.push('late off') }); await flush()
  assert.equal(log.at(-1), 'late off')
  for (const value of [undefined, { request: async () => { throw Error('refused') } }, { request() { throw Error('refused at once') } }]) {
    wake(value); release = browserSpeakingRuntime.keepAwake(); await flush(); release(); await flush()
  }
})
