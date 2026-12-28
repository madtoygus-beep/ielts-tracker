import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { answerStatus, isReadingBlankCorrect, scoreMultipleAnswers } from '../src/services/ieltsObjectiveScoring.js'
const require = createRequire(import.meta.url)
const { validateReadingLayout } = require('../functions/lib/selfStudyContent.js')
const { gradeReading } = require('../functions/lib/grading.js')

const blank = { id: 'b', type: 'blank', answer: 'x' }
const valid = {
  tfng: { answer: 'True' },
  fitb: { answer: 'x' },
  mcq: { options: ['One', 'Two'], answer: 'A' },
  matching: { paragraphs: [{ letter: 'A' }, { letter: 'B' }] },
  matchingInformation: { items: [{ id: 'i', answer: 'A' }], sectionLetters: ['A'] },
  sentenceEndings: { items: [{ id: 'i' }], endings: ['one', ''] },
  summaryOptions: { items: [{ id: 'i' }], options: ['one'] },
  shortAnswer: { items: [{ id: 'i' }] },
  noteCompletion: { paragraphs: [{ id: 'p', parts: [blank, { ...blank, id: 'c' }, { type: 'text' }] }] },
  table: { columns: ['c'], rows: [{ id: 'r', cells: [{ type: 'text' }, blank] }] },
  summary: { columns: ['c'], rows: [{ id: 'r', cells: [blank] }] }
}
const source = (type, change = {}, more = {}) =>
  ({ headings: ['i'], questions: [{ id: 'q', type, ...valid[type], ...change }], ...more })
const refused = value => assert.throws(() => validateReadingLayout(value), { code: 'failed-precondition' })

test('review: every type the exam screen shows can start, anything else is refused before a use is spent', () => {
  for (const type of Object.keys(valid)) assert.doesNotThrow(() => validateReadingLayout(source(type)), type)
  for (const type of ['note', undefined, 'essay', 'toString']) refused(source(type))
  refused(source('tfng', {}, { passageMode: 'sections' }))
  refused(source('tfng', {}, { passageMode: 'sections', paragraphs: [] }))
  assert.doesNotThrow(() => validateReadingLayout(source('tfng', {}, { passageMode: 'sections', paragraphs: [{ letter: 'A' }] })))
  assert.doesNotThrow(() => validateReadingLayout(source('matchingInformation', { sectionLetters: undefined }, { paragraphs: [{ letter: 'A' }] })))
})

test('review: missing choices, blanks or ids are refused', () => {
  refused(source('matchingInformation', { sectionLetters: [] }))
  refused(source('matchingInformation', { items: [{ id: 'i', answer: 'C' }] }))
  refused(source('matchingInformation', { items: [{ id: 'i' }] }))
  refused(source('matchingInformation', { items: [{ id: 'i', answer: 'a' }] }))
  refused(source('sentenceEndings', { endings: ['', ' '] }))
  refused(source('summaryOptions', { options: undefined }))
  refused(source('noteCompletion', { mode: 'choose' }))
  refused(source('noteCompletion', { paragraphs: [{ id: 'p', parts: [{ type: 'text' }] }] }))
  refused(source('table', { rows: [{ id: 'r', cells: [{ type: 'text' }] }] }))
  for (const type of ['matchingInformation', 'sentenceEndings', 'summaryOptions', 'shortAnswer']) {
    refused(source(type, { items: [] }))
    refused(source(type, { items: [{ id: 'i' }, { id: 'i' }] }))
    refused(source(type, { items: [{}] }))
  }
  refused(source('noteCompletion', { paragraphs: [{ id: 'p', parts: [blank, blank] }] }))
  refused({ questions: [{ id: 'q', type: 'tfng' }, { id: 'q', type: 'tfng' }] })
})

test('review: the browser judges a typed Reading answer exactly like the server', () => {
  const key = { answer: 'insect', acceptedAnswers: 'insects, two insects', maxWords: 2 }
  for (const value of ['insect', 'İnsects', ' INSECTS ', 'two insects', 'two  insects', 'the two insects', 'insects.', '', ' ', undefined, 7]) {
    for (const extra of [{}, { acceptedAnswers: '' }, { maxWords: '' }, { maxWords: 1 }, { answer: '' }, { answer: 7 }]) {
      const question = { id: 'q', type: 'fitb', ...key, ...extra }
      assert.equal(isReadingBlankCorrect(value, question.answer, question.acceptedAnswers, question.maxWords),
        gradeReading({ questions: [question] }, { q: value }, { institutionalScoring: true }).correct === 1, JSON.stringify([value, extra]))
    }
  }
})

test('review: a listed accepted answer keeps its commas, saved text is still split', () => {
  const correct = (value, acceptedAnswers) => {
    const question = { id: 'q', type: 'fitb', answer: '35 million', acceptedAnswers, maxWords: '2' }
    const server = gradeReading({ questions: [question] }, { q: value }, { institutionalScoring: true }).correct === 1
    assert.equal(isReadingBlankCorrect(value, question.answer, acceptedAnswers, question.maxWords), server, value)
    return server
  }
  const values = ['35 million', '35,000,000', '35', '000', '35 million people', '']
  assert.deepEqual(values.map(value => correct(value, ['35,000,000'])), [true, true, false, false, false, false])
  assert.deepEqual(['x', 'y', 'x, y'].map(value => correct(value, 'x, y')), [true, true, false])
  assert.deepEqual(['x', ''].map(value => correct(value, [null, '', ' x '])), [true, false])
})

test('review: a half right Choose TWO is shown as partly correct', () => {
  const status = selected => answerStatus(scoreMultipleAnswers(selected, ['A', 'C']))
  assert.deepEqual([['A', 'C'], ['A', 'B'], ['A'], ['B', 'D'], [], ['A', 'B', 'C']].map(status),
    ['Correct', 'Partly correct (1/2)', 'Partly correct (1/2)', 'Wrong', 'Wrong', 'Wrong'])
  for (const file of ['components/reading/ReadingExam', 'components/listening/ListeningExam', 'pages/TeacherDashboard']) {
    assert.match(readFileSync(`src/${file}.jsx`, 'utf8'), /answerStatus\(/, file)
  }
})

test('review: exam pages keep the time visible above a phone keyboard', () => {
  for (const file of ['components/reading/ReadingExam', 'components/listening/ListeningExam', 'components/writing/WritingExam', 'pages/DoMockTest']) {
    assert.match(readFileSync(`src/${file}.jsx`, 'utf8'), /<\/nav>\s*(\{[^<]*)?<KeyboardTimer time=/, file)
  }
  assert.equal((readFileSync('src/components/writing/WritingExam.jsx', 'utf8').match(/<textarea[\s\S]*?exam-answer[\s\S]*?\/>/g) || []).length, 2)
})
