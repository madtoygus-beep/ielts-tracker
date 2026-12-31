// The shared Speaking screen's own saving steps, run with the individual adapter:
// nothing may start by itself once the learner has left. No browser, voice or network.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { answerWav, limitWav, wavFromBase64, wavSeconds } from '../src/services/speakingAudio.js'
import { createSpeakingAdapter } from '../src/services/selfStudySpeakingAdapter.js'

const parser = createRequire(import.meta.url)('@babel/parser')
const source = fs.readFileSync(new URL('../src/components/speaking/SpeakingSession.jsx', import.meta.url), 'utf8')
const body = parser.parse(source, { sourceType: 'module', plugins: ['jsx'] }).program.body
  .find(node => node.type === 'ExportDefaultDeclaration').declaration.body.body
const questions = [{ id: 'q1', text: 'One' }, { id: 'q2', text: 'Two' }]
const attempt = (nextIndex = 0, status = 'recording') => ({ id: 'a', mode: 'mock', status, questions, nextIndex })

function screen(reply) {
  const sent = [], saved = new Map(), done = [], phases = [], notices = [], errors = [], views = []
  const api = createSpeakingAdapter('a', async data => { sent.push(data.action); return reply(data) },
    { writerId: async () => 'tab-1', onView: view => views.push(view) })
  const ref = current => ({ current })
  const context = {
    api, taskId: 'a', mockId: undefined, sessionStorage: { removeItem() {}, setItem() {}, getItem: () => null }, auth: { currentUser: { uid: 'u' } },
    busy: ref(false), live: ref(true), attemptRef: ref(attempt()), currentRef: ref(null), resumedRecording: ref(null),
    finishedEarly: ref(false), offset: ref(0), stream: ref(null), readQuestions: false, runtime: { now: () => 0 }, narrator: { speak() {} },
    setError: value => errors.push(value), setNotice: value => notices.push(value), setChecked() {}, setDevices() {}, setAttempt() {}, setBlob() {}, setCurrent() {}, setPhase: value => phases.push(value),
    onComplete: value => done.push(value.status), handleTeacherRestart: () => false, clearSpeakingRecording() {},
    phaseRef: ref('check'), parts: ref([]), spokenBefore: ref(0), interrupted: ref(false), setOpening() {}, NO_REPLY: 'no reply', answerWav, limitWav, wavFromBase64, wavSeconds,
    micStarting: ref(false), getMic: async () => {}, attemptGeneration: 0,
    key: a => `u:${a.id}:${a.nextIndex}`, blobBase64: async () => 'AUDIO', withSpeakingAudioTimeout: run => run(), encode: async () => 'WAV',
    outbox: async (key, value) => { if (value === undefined) return saved.get(key); if (value === null) saved.delete(key); else saved.set(key, value) }
  }
  vm.createContext(context)
  for (const name of ['finish', 'next', 'upload', 'begin', 'reopenQuestion', 'recover', 'start', 'retry', 'clock', 'save', 'beforeDeadline', 'nothingRecorded', 'saveKept']) {
    const { init } = body.flatMap(node => node.type === 'VariableDeclaration' ? node.declarations : []).find(item => item.id.name === name)
    vm.runInContext(`${name} = ${source.slice(init.start, init.end)}`, context)
  }
  const leave = () => { context.live.current = false; api.setShown(false) }
  return { context, sent, saved, done, phases, notices, errors, views, leave, api }
}
const next = index => ({ ...attempt(index), serverNow: 0 })

test('B9 screen: while it is open, a saved answer leads to the next question and the last one to the result', async () => {
  const s = screen(({ action }) => action === 'answer' ? next(1) : action === 'begin' ? { index: 1, serverNow: 0 } : attempt(2, 'submitted'))
  await s.context.upload('wav')
  assert.deepEqual([s.sent, s.phases.at(-1), s.saved.size], [['answer', 'begin'], 'prompt', 0])
  await s.context.next(next(2))
  assert.deepEqual([s.sent.at(-1), s.done], ['finish', ['submitted']])
})

test('B9 screen: leaving while an answer is being saved starts no question and no submission', async () => {
  for (const index of [1, 2]) {
    let s
    s = screen(({ action }) => { assert.equal(action, 'answer'); s.leave(); return next(index) })
    await s.context.upload('wav')
    assert.deepEqual([s.sent, s.done, s.saved.size, s.context.busy.current], [['answer'], [], 0, false])
  }
})

test('B9 screen: leaving while the save fails keeps the recording, and coming back sends it once', async () => {
  let s
  s = screen(() => { s.leave(); throw new Error('offline') })
  await s.context.upload('wav', true)
  assert.deepEqual([s.sent, [...s.saved.keys()]], [['answer'], ['u:a:0']])
  const back = screen(({ action }) => action === 'answer' ? next(1) : { index: 1, serverNow: 0 })
  back.saved.set('u:a:0', s.saved.get('u:a:0'))
  assert.equal(await back.context.recover(attempt()), true)
  assert.deepEqual([back.sent, back.saved.size], [['answer', 'begin'], 0])
})

test('B9 screen: leaving during recovery starts nothing either', async () => {
  let s
  s = screen(({ action }) => { assert.equal(action, 'answer'); s.leave(); return next(1) })
  s.saved.set('u:a:0', { kind: 'ready', body: { index: 0, audio: 'AUDIO', interrupted: true, finishEarly: false } })
  await assert.rejects(s.context.recover(attempt()), /was closed/)
  assert.deepEqual([s.sent, s.saved.size], [['answer'], 0])
})

test('B9 screen: the adapter sends its own attempt and offers no school step', async () => {
  const requests = [], api = createSpeakingAdapter('mine', async data => { requests.push(data); return { status: 'recording', canWrite: true, writerEpoch: 3 } },
    { writerId: async () => 'tab-1' })
  await api('start', { taskId: 'x' })
  await api('saveAnswer', { attemptId: 'other', index: 0, audio: 'A', interrupted: false, finishEarly: true, teacherId: 'x' })
  await api('beginQuestion', { attemptId: 'other', restartPreparation: true })
  const mine = { attemptId: 'mine', writerId: 'tab-1' }
  assert.deepEqual(requests, [{ action: 'open', ...mine },
    { action: 'answer', index: 0, audio: 'A', interrupted: false, finishEarly: true, ...mine, writerEpoch: 3 }, { action: 'begin', ...mine, writerEpoch: 3 }])
  for (const step of ['evaluate', 'review', 'list', 'toString']) await assert.rejects(api(step), /not available/)
})

const ours = (extra = {}) => ({ ...attempt(), canWrite: true, writerEpoch: 1, serverNow: 0, ...extra })
const changed = () => Object.assign(new Error('behind'), { code: 'functions/failed-precondition', details: { reason: 'changed' } })

test('B9.1 screen: an exam that moved, was returned or fell behind is drawn again from the server', async () => {
  for (const view of [ours({ canWrite: false, writerEpoch: 2 }), { id: 'a', status: 'refunded' }, ours({ nextIndex: 1 })]) {
    const s = screen(({ action }) => { if (action === 'open') return view; throw changed() })
    await s.context.upload('wav')
    assert.deepEqual([s.sent, s.views, s.saved.size], [['answer', 'open'], [view], 1]) // The recording stays here.
  }
  // Without a connection there is nothing to draw: the screen offers its retry.
  const offline = screen(({ action }) => { throw action === 'open' ? new Error('offline') : changed() })
  await offline.context.upload('wav')
  assert.deepEqual([offline.views, offline.phases.at(-1), offline.saved.size], [[], 'recovery', 1])
  // An ordinary refusal belongs to the recording screen.
  const early = screen(() => { throw Object.assign(new Error('Too early'), { code: 'functions/failed-precondition' }) })
  await early.context.upload('wav')
  assert.deepEqual([early.sent, early.views, early.errors.at(-1)], [['answer'], [], 'Too early'])
})

test('B9.1 screen: a tab that does not hold the exam cannot start it, and taking over looks first', async () => {
  let held = ours({ canWrite: false, writerEpoch: 4 })
  const s = screen(({ action }) => action === 'takeover' ? (held = ours({ writerEpoch: 5 })) : held)
  await assert.rejects(s.api('start'), /another tab or device/)
  assert.deepEqual(s.views, [held])
  assert.equal((await s.api.takeOver()).writerEpoch, 5)
  assert.deepEqual(s.sent, ['open', 'open', 'takeover'])
  await s.api.takeOver() // Already here: nothing to take.
  assert.deepEqual(s.sent.slice(3), ['open'])
  await s.api.check()
  assert.equal(s.views.length, 1) // Silent while this tab holds it.
  held = { id: 'a', status: 'refunded' }
  await s.api.check()
  assert.deepEqual(s.views.at(-1), held)
  s.api.setShown(false)
  await s.api.check()
  assert.equal(s.views.length, 2)
})

test('B9.1 screen: a late reply from before the takeover does not send the exam away again', async () => {
  let release
  const replies = [new Promise(resolve => { release = resolve }), ours({ canWrite: false, writerEpoch: 1 }), ours({ writerEpoch: 2 }), ours({ writerEpoch: 2 })]
  const s = screen(() => replies.shift())
  const early = s.api.check()
  await s.api.takeOver()
  release(ours({ canWrite: false, writerEpoch: 1 }))
  await early
  assert.deepEqual([s.views, s.sent], [[], ['open', 'open', 'takeover', 'open']])
})

const running = { index: 0, questionId: 'q1', startedAt: 0, recordAt: 8000, deadline: 28000 }
test('Speaking screen: a recovered recording keeps its question clock and its message ends with it', async () => {
  const s = screen(({ action }) => action === 'open' ? ours({ current: running }) : action === 'answer' ? next(1) : { index: 1, serverNow: 0 })
  s.saved.set('u:a:0', { kind: 'raw', blob: { size: 4 }, finishEarly: false })
  await s.context.start()
  // The clock is what later opens "Continue without audio".
  assert.deepEqual([s.phases.at(-1), s.context.currentRef.current, s.context.busy.current], ['recovery', running, false])
  assert.match(s.notices.at(-1), /Recovered a recording/)
  await s.context.upload('WAV', true)
  assert.deepEqual([s.notices.at(-1), s.phases.at(-1)], ['', 'prompt'])
  assert.match(source, /disabled=\{seconds>0\|\|!current\}/)
})

test('Speaking screen: a recording that cannot be recovered leaves a way on', async () => {
  const s = screen(() => ours({ current: running }))
  s.saved.set('u:a:0', { kind: 'raw', blob: { size: 4 } })
  s.context.encode = async () => { throw new Error('damaged') }
  await s.context.start()
  assert.deepEqual([s.phases.at(-1), s.errors.at(-1), s.context.currentRef.current, s.context.busy.current], ['recovery', 'damaged', running, false])
})

test('Speaking screen: when the next question did not open, retrying opens it and never saves it empty', async () => {
  let online = false
  const s = screen(({ action }) => {
    if (action === 'answer') return next(1)
    if (!online) throw new Error('offline')
    return { ...running, index: 1, questionId: 'q2', serverNow: 9000 }
  })
  await s.context.upload('wav')
  assert.deepEqual([s.sent, s.phases.at(-1)], [['answer', 'begin'], 'recovery'])
  online = true
  Object.assign(s.context, { attempt: s.context.attemptRef.current, blob: null })
  await s.context.retry()
  assert.deepEqual([s.sent, s.phases.at(-1)], [['answer', 'begin', 'begin'], 'prompt'])
  assert.equal(s.context.resumedRecording.current.questionId, 'q2') // It had already been recording time.
})

test('B29.1 opening and final submission release the controls on timeout, late replies cannot advance the screen', async () => {
  for (const action of ['open', 'finish']) {
    let release, expire, delay, stopped = false
    const s = screen(() => new Promise(resolve => { release = resolve }))
    s.context.stream.current = { getTracks: () => [{ stop: () => { stopped = true } }] }
    s.context.withSpeakingAudioTimeout = (operation, options) => {
      delay = options.timeoutMs
      return Promise.race([operation(), new Promise((_, reject) => { expire = () => reject(Error(options.message)) })])
    }
    s.context.attempt = attempt(2)
    const run = action === 'open' ? s.context.start() : s.context.retry()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(s.sent, [action])
    assert.equal(s.context.busy.current, true)
    assert.ok(delay > 0 && delay <= 30000)
    expire()
    await run
    assert.equal(s.context.busy.current, false)
    assert.equal(s.phases.at(-1), action === 'open' ? 'check' : 'recovery')
    assert.ok(s.errors.at(-1))
    assert.equal(stopped, true)
    release(action === 'open' ? ours() : attempt(2, 'submitted'))
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual([s.sent, s.done], [[action], []])
    assert.equal(s.phases.at(-1), action === 'open' ? 'check' : 'recovery')
  }
})
