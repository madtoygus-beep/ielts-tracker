const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { gradeReading, gradeListening, gradeVocabulary } = require('../functions/lib/grading')

const institutional = { institutionalScoring: true }
const typed = ['insects', 'Insects', 'İnsects', 'İNSECTS', 'INSECTS', 'ınsects', 'i\u0307nsects']
const one = (type, extra) => ({ questions: [{ id: 'g', type, ...extra }] })
const blank = { id: 'b', type: 'blank', answer: 'insects', maxWords: 1 }

test('phone: a Turkish keyboard does not cost a typed Reading or Listening mark', () => {
  const cases = [
    ['fitb', gradeReading, one('fitb', { answer: 'insects', maxWords: 1 }), v => ({ g: v })],
    ['short answer', gradeReading, one('shortAnswer', { maxWords: 1, items: [{ id: 's', answer: 'insects' }] }), v => ({ g: { s: v } })],
    ['note', gradeReading, one('noteCompletion', { mode: 'type', paragraphs: [{ id: 'p', parts: [blank] }] }), v => ({ g_p_b: v })],
    ['table', gradeReading, one('table', { rows: [{ id: 'r', cells: [blank] }] }), v => ({ g_r_0: v })],
    ['listening', gradeListening, one('fitb', { answer: 'insects', maxWords: 1 }), v => ({ g: v })]
  ]
  for (const [name, grade, source, answers] of cases) {
    for (const value of typed) assert.equal(grade(source, answers(value), institutional).correct, 1, `${name}: ${value}`)
    for (const value of ['insect', 'ansects', '', 'two insects']) {
      assert.equal(grade(source, answers(value), institutional).correct, 0, `${name}: ${value}`)
    }
  }
  const key = one('fitb', { answer: 'İstanbul', acceptedAnswers: 'Constantinople' })
  assert.equal(gradeReading(key, { g: 'istanbul' }, institutional).correct, 1)
})

test('phone: vocabulary still tells the Turkish letters apart', () => {
  const source = one('word_bank', { answer: 'ılık', answerText: 'ılık' })
  assert.equal(gradeVocabulary(source, { g: 'ılık' }, institutional).correct, 1)
  assert.equal(gradeVocabulary(source, { g: 'ilik' }, institutional).correct, 0)
})

test('phone: the browser marks an answer the way the server scored it', async () => {
  const web = await import('../src/services/ieltsObjectiveScoring.js')
  for (const value of [...typed, 'insect', 'ığdır', ' Iron ']) {
    const server = gradeListening(one('fitb', { answer: 'insects', maxWords: 1 }), { g: value }, institutional).correct === 1
    assert.equal(web.isIELTSListeningBlankCorrect(value, 'insects', '', 1), server, value)
    assert.equal(web.normalizeReadingBlank(value) === web.normalizeReadingBlank('insects'),
      gradeReading(one('fitb', { answer: 'insects' }), { g: value }, institutional).correct === 1, value)
  }
})

test('phone: every typed exam answer turns off phone corrections and Safari zoom', () => {
  const count = (text, pattern) => (text.match(pattern) || []).length
  for (const file of ['components/reading/ReadingExam', 'components/listening/ListeningExam', 'pages/DoMockTest']) {
    const text = readFileSync(`src/${file}.jsx`, 'utf8')
    const fields = count(text, /placeholder="(answer|Type answer\.\.\.|Type your answer\.\.\.)"/g)
    assert.ok(fields >= 4, file)
    for (const area of text.match(/<textarea[\s\S]*?\/>/g) || []) assert.match(area, /exam-answer/, file)
    assert.equal(count(text, /placeholder="(?:answer|Type answer\.\.\.|Type your answer\.\.\.)"\s+\{\.\.\.typedAnswerProps\}\s+(?:aria-[a-z]+=\{[^\n]*\}\s+)*className=(?:"|\{`)[^"`]*exam-answer/g), fields, file)
  }
  assert.match(readFileSync('src/index.css', 'utf8'), /pointer: coarse[\s\S]*\.exam-answer \{ font-size: 16px; \}/)
})
