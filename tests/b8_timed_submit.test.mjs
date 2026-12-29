import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createSelfStudySession } from '../src/services/selfStudySession.js'

const read = file => readFileSync(file, 'utf8')
const draft = q => ({ answers: { q }, studentNote: '', highlights: [], flaggedQuestions: [] })
const later = ms => new Promise(resolve => setTimeout(resolve, ms))

// A small copy of the server's rules: it scores the last saved draft and accepts nothing after the deadline.
function exam(t, { limitMs = 2150, slowMs = 0 } = {}) {
  const began = performance.now()
  const now = () => performance.now() - began
  const calls = []
  let data = { status: 'active', masterId: 'm', attemptId: 'a', writerEpoch: 1, revision: 0, draft: draft(''),
    deadlineMs: limitMs, canWrite: true, source: {} }
  const request = async input => {
    const received = now()
    if (input.action === 'save') await later(slowMs)
    const open = data.status === 'active' && received < data.deadlineMs
    calls.push({ action: input.action, open })
    if (open && input.action === 'save') data = { ...data, revision: data.revision + 1, draft: input.draft }
    if (data.status === 'active' && (!open || input.action === 'submit')) {
      data = { ...data, status: 'submitted', canWrite: false, timedOut: !open }
    }
    return structuredClone({ ...data, saved: open && input.action === 'save', serverNowMs: now() })
  }
  const records = new Map()
  const storage = { setItem: (k, v) => records.set(k, v), getItem: k => records.get(k) ?? null,
    removeItem: k => records.delete(k), get length() { return records.size }, key: i => [...records.keys()][i] ?? null }
  const session = createSelfStudySession({ uid: 'solo', writerId: 'tab', storage, request })
  t.after(() => session.close())
  return { session, calls, scored: () => data }
}

for (const slowMs of [0, 400]) {
  test(`B8: words typed just before time runs out are scored while a question stays open (save takes ${slowMs} ms)`, async t => {
    const { session, scored } = exam(t, { slowMs })
    await session.open({ action: 'resume', attemptId: 'a' })
    session.edit(draft('almost'))
    await later(100)
    session.edit(draft('the last word'))
    // The learner never answers the question: the clock alone has to finish this.
    await later(2300 + slowMs)
    assert.equal(scored().status, 'submitted')
    assert.equal(scored().timedOut, true)
    assert.equal(scored().draft.answers.q, 'the last word')
    assert.equal(session.state().unsent, false)
  })
}

test('B8: a page that stands still past the deadline loses the last words, which is why no exam may use confirm()', async t => {
  const { session, scored } = exam(t)
  await session.open({ action: 'resume', attemptId: 'a' })
  session.edit(draft('typed before the browser question'))
  const until = performance.now() + 2300
  while (performance.now() < until) { /* What window.confirm() does to the page. */ }
  await later(100)
  assert.equal(scored().draft.answers.q, '')
  assert.equal(session.state().local.answers.q, 'typed before the browser question')
})

test('B8: answering yes as time runs out sends one submission with every word', async t => {
  const { session, calls, scored } = exam(t, { limitMs: 2400 })
  await session.open({ action: 'resume', attemptId: 'a' })
  session.edit(draft('A'))
  const first = session.submit()
  await assert.rejects(session.submit(), /in progress/)
  await first
  await later(2500)
  assert.equal(calls.filter(call => call.action === 'submit').length, 1)
  assert.equal(scored().timedOut, false)
  assert.equal(scored().draft.answers.q, 'A')
})

test('B8: no timed exam stops the page with a browser question or message', () => {
  const pages = readdirSync('src/pages').filter(name => /^Do.*\.jsx$/.test(name)).map(name => 'src/pages/' + name)
  const parts = ['reading', 'listening', 'vocabulary', 'writing', 'selfStudy'].flatMap(dir =>
    readdirSync('src/components/' + dir).filter(name => name.endsWith('.jsx')).map(name => `src/components/${dir}/${name}`))
  assert.ok(pages.length >= 9)
  for (const file of [...pages, ...parts]) {
    // Asked before a school Writing starts its clock, so nothing can be lost there.
    const source = read(file).replace("window.confirm(\n            'A saved writing draft was found.", '')
    assert.doesNotMatch(source, /\b(confirm|alert|prompt)\(/, file)
  }
})

test('B8: a question closes as "no" when time is up or the exam is being submitted', () => {
  const hook = read('src/hooks/useExamConfirm.jsx')
  assert.match(hook, /useLayoutEffect\(\(\) => \(\) => answer\(false\), \[scope, answer\]\)/)
  for (const file of ['reading/ReadingExam', 'listening/ListeningExam', 'vocabulary/VocabularyExam']) {
    const source = read(`src/components/${file}.jsx`)
    assert.match(source, /useExamConfirm\(`\$\{submitting\}\|\$\{submitted\}\|\$\{(expired|timeLeft <= 0)\}/, file)
    // The answer uses the newest submit function, not the one from when the question opened.
    assert.match(source, /if \(await ask\([^\n]*\)\) latestSubmit\.current\(false\)/, file)
    assert.match(source, /<\/nav>[\s\S]{0,120}\{confirmDialog\}/, file)
  }
  assert.match(read('src/pages/DoWriting.jsx'), /handleSubmitRef\.current\?\.\(false, selectedChoice, true\)/)
  assert.match(read('src/pages/DoMockTest.jsx'), /if \(ok\) handleSubmitMockRef\.current\?\.\(\{ confirmed: true \}\)\s*return/)
})

test('B8: a failed Writing or Mock submission is announced on the page and can be retried', () => {
  assert.match(read('src/components/ExamAlert.jsx'), /role="alert"/)
  for (const file of ['DoWriting', 'DoMockTest']) {
    const source = read(`src/pages/${file}.jsx`)
    assert.match(source, /<ExamAlert message=\{problem\?\.text\}[\s\S]{0,120}onRetry=/, file)
    assert.match(source, /setProblem\(\{ text: [`']Submission unconfirmed\./, file)
  }
  // Its own time running out also closes a Mock question.
  assert.match(read('src/pages/DoMockTest.jsx'), /useExamConfirm\(\s*\[id, activeSection\.key, submitting[^\]]*writingLocked\]/)
})

test('B8: school Reading and Listening save every change at once and lock while submitting', () => {
  for (const [file, name] of [['DoReading', 'reading'], ['DoListening', 'listening']]) {
    const source = read(`src/pages/${file}.jsx`)
    const save = source.indexOf('localStorage.setItem(\n        storageKey')
    assert.ok(save > 0 && save < source.indexOf(`restoredRef.current || !${name}) return`), file)
    assert.doesNotMatch(source, /setTimeout\(/, file)
    const submit = source.slice(source.indexOf('const handleSubmit = '))
    assert.doesNotMatch(submit, /clearInterval|alert\(/, file)
  }
  assert.match(read('src/pages/DoListening.jsx'), /locked=\{submitting \|\| timeLeft <= 0\}/)
  assert.match(read('src/components/reading/ReadingExam.jsx'), /inert=\{submitting \|\| expired\}/)
})
