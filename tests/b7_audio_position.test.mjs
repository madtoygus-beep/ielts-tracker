import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAudioPosition } from '../src/services/audioPosition.js'
import { createSelfStudySession } from '../src/services/selfStudySession.js'

const memory = () => {
  const map = new Map()
  return { map, get length() { return map.size }, key: i => [...map.keys()][i] ?? null, getItem: k => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) }
}
// A player whose recording arrives in pieces: `end` is how far it can go now.
function player({ ahead = Infinity, duration = 900 } = {}) {
  const audio = new EventTarget()
  let time = 0
  Object.assign(audio, { readyState: 0, duration: NaN, end: 0, plays: 0, play() { this.plays++ } })
  Object.defineProperty(audio, 'seekable', { get: () => ({ length: audio.end ? 1 : 0, end: () => audio.end }) })
  Object.defineProperty(audio, 'currentTime', { get: () => time, set: value => {
    time = Math.min(value, audio.end)
    audio.dispatchEvent(new Event('seeking'))
    audio.dispatchEvent(new Event('timeupdate'))
    audio.end = Math.min(duration, time + ahead)
  } })
  audio.at = value => { time = value; audio.dispatchEvent(new Event('timeupdate')) }
  audio.load = () => {
    audio.readyState = 0; time = 0
    for (const name of ['emptied', 'timeupdate', 'loadstart']) audio.dispatchEvent(new Event(name))
    audio.readyState = 1; audio.duration = Number.isFinite(ahead) ? Infinity : duration; audio.end = Math.min(duration, ahead)
    audio.dispatchEvent(new Event('loadedmetadata'))
  }
  return audio
}

test('B7: a reload or a second load returns to the same second without playing', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const storage = memory()
  const first = player()
  const leave = createAudioPosition(storage, 'a').follow(first)
  first.load()
  first.at(305.77)
  leave()
  first.at(10)
  assert.deepEqual([...storage.map], [['maxima-listening-position:a', '305']])

  // The same page loads the recording again, now in pieces that wait for the listener.
  const streamed = player({ ahead: 90 })
  createAudioPosition(storage, 'a').follow(streamed)
  streamed.load()
  assert.equal(storage.getItem('maxima-listening-position:a'), '305')
  t.mock.timers.tick(2000)
  assert.equal(streamed.currentTime, 305)
  streamed.at(310.2)
  streamed.load()
  t.mock.timers.tick(2000)
  assert.equal(streamed.currentTime, 310)
  assert.equal(streamed.plays, 0)

  const other = player()
  createAudioPosition(storage, 'b').follow(other)
  other.load()
  t.mock.timers.tick(1000)
  assert.equal(other.currentTime, 0)
})

test('B7: the learner can choose another place while loading, and submitting forgets it', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const storage = memory()
  storage.setItem('maxima-listening-position:a', '600')
  const audio = player({ ahead: 90 })
  const position = createAudioPosition(storage, 'a')
  position.follow(audio)
  audio.load()
  audio.currentTime = 20
  t.mock.timers.tick(2000)
  assert.equal(audio.currentTime, 20)
  position.clear()
  assert.equal(storage.map.size, 0)
  // Blocked storage must not break the player.
  const blocked = player()
  createAudioPosition(null, 'a').follow(blocked)
  blocked.load()
  blocked.at(5)
})

test('B7: each module keeps its own backup of unsent answers, Reading keeps its old one', async () => {
  for (const [examType, name] of [[undefined, 'reading'], ['listening', 'listening'], ['vocabulary', 'vocabulary']]) {
    const storage = memory()
    const session = createSelfStudySession({ uid: 'u', examType, storage, writerId: 'w', clock: () => 0, delay: 1e6,
      request: async () => ({ attemptId: 't', masterId: 'm', status: 'active', revision: 0, writerEpoch: 1, canWrite: true,
        deadlineMs: 1e6, serverNowMs: 0, draft: { answers: {}, flaggedQuestions: [], highlights: [], studentNote: '' }, source: {} }) })
    await session.open({ action: 'resume', attemptId: 't' })
    session.edit({ ...session.draft(), answers: { q: ['A', 'C'] } })
    assert.deepEqual([...storage.map.keys()].map(key => JSON.parse(key)), [['individual', name, 'u', 'm', 't', 'w']])
    session.close()
  }
})
