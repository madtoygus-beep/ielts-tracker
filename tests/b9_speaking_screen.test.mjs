// The shared Speaking screen's own saving steps, run with the individual adapter:
// nothing may start by itself once the learner has left. No browser, voice or network.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { createSpeakingAdapter } from '../src/services/selfStudySpeakingAdapter.js'

const parser = createRequire(import.meta.url)('@babel/parser')
const source = fs.readFileSync(new URL('../src/components/speaking/SpeakingSession.jsx', import.meta.url), 'utf8')
const body = parser.parse(source, { sourceType: 'module', plugins: ['jsx'] }).program.body
  .find(node => node.type === 'ExportDefaultDeclaration').declaration.body.body
const questions = [{ id: 'q1', text: 'One' }, { id: 'q2', text: 'Two' }]
const attempt = (nextIndex = 0, status = 'recording') => ({ id: 'a', mode: 'mock', status, questions, nextIndex })

function screen(reply) {
  const sent = [], saved = new Map(), done = [], phases = []
  const api = createSpeakingAdapter('a', async data => { sent.push(data.action); return reply(data) })
  const ref = current => ({ current })
  const context = {
    api, taskId: 'a', mockId: undefined, sessionStorage: { removeItem() {}, setItem() {}, getItem: () => null }, auth: { currentUser: { uid: 'u' } },
    busy: ref(false), live: ref(true), attemptRef: ref(attempt()), currentRef: ref(null), resumedRecording: ref(null),
    finishedEarly: ref(false), offset: ref(0), stream: ref(null), readQuestions: false, runtime: { now: () => 0 }, narrator: { speak() {} },
    setError() {}, setNotice() {}, setAttempt() {}, setBlob() {}, setCurrent() {}, setPhase: value => phases.push(value),
    onComplete: value => done.push(value.status), handleTeacherRestart: () => false, clearSpeakingRecording() {},
    key: a => `u:${a.id}:${a.nextIndex}`, blobBase64: async () => 'AUDIO', withSpeakingAudioTimeout: run => run(), encode: async () => 'WAV',
    outbox: async (key, value) => { if (value === undefined) return saved.get(key); if (value === null) saved.delete(key); else saved.set(key, value) }
  }
  vm.createContext(context)
  for (const name of ['finish', 'next', 'upload', 'begin', 'recover']) {
    const { init } = body.flatMap(node => node.type === 'VariableDeclaration' ? node.declarations : []).find(item => item.id.name === name)
    vm.runInContext(`${name} = ${source.slice(init.start, init.end)}`, context)
  }
  const leave = () => { context.live.current = false; api.setShown(false) }
  return { context, sent, saved, done, phases, leave, api }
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
  const requests = [], api = createSpeakingAdapter('mine', async data => { requests.push(data) })
  await api('saveAnswer', { attemptId: 'other', index: 0, audio: 'A', interrupted: false, finishEarly: true, teacherId: 'x' })
  await api('beginQuestion', { attemptId: 'other', restartPreparation: true })
  assert.deepEqual(requests, [{ action: 'answer', index: 0, audio: 'A', interrupted: false, finishEarly: true, attemptId: 'mine' }, { action: 'begin', attemptId: 'mine' }])
  for (const step of ['evaluate', 'review', 'list', 'toString']) await assert.rejects(api(step), /not available/)
})
