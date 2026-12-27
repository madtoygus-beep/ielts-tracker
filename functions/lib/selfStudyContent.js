'use strict'

const { HttpsError } = require('firebase-functions/v2/https')
const { sanitizeReading, gradeReading } = require('./grading')

const SECRET_KEY = /(answer|correct|solution|explan|rubric|markscheme|scoringkey|teachernote|marking|isright)/i
function stripKeys(node, depth = 0) {
  if (depth > 40) { throw new HttpsError('failed-precondition', 'Activity content is too deeply nested.') }
  if (Array.isArray(node)) return node.map(item => stripKeys(item, depth + 1))
  if (node === null || typeof node !== 'object') return node
  const result = {}
  for (const [k, v] of Object.entries(node)) {
    if (SECRET_KEY.test(k) || /StoragePath$/i.test(k) || k === 'assetManifest') continue
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
    result[k] = stripKeys(v, depth + 1)
  }
  return result
}

// The shared Reading screen implements Choose TWO. Reject malformed masters
// before a seat can be consumed or a different total can be displayed.
function validateReadingChoices(source) {
  if (!Array.isArray(source?.questions) || !source.questions.length) {
    throw new HttpsError('failed-precondition', 'Reading questions are missing.')
  }
  for (const q of source.questions) {
    if (!q || typeof q !== 'object' || Array.isArray(q)) {
      throw new HttpsError('failed-precondition', 'Invalid Reading question.')
    }
    if ((q?.type || 'mcq') !== 'mcq' || q.mode !== 'multi') continue
    const keys = q.answers
    if (!Array.isArray(keys) || keys.length !== 2 || new Set(keys).size !== 2 ||
        !Array.isArray(q.options) || keys.some(key => typeof key !== 'string' ||
          !/^[A-Z]$/.test(key) || !q.options[key.charCodeAt(0) - 65]?.trim?.())) {
      throw new HttpsError('failed-precondition', 'This Reading needs two distinct valid choices.')
    }
  }
}

// Lists the Reading screen cannot render without. Checked only before a new
// start: a running attempt must still be able to resume and be graded.
function validateReadingLayout(source) {
  const filled = value => Array.isArray(value) && value.length > 0
  const choices = value => Array.isArray(value) && value.some(option => typeof option === 'string' && option.trim())
  // Answers are stored by these ids. A repeated or missing one would let one answer replace another.
  const distinct = ids => ids.every(id => id !== undefined && id !== null && id !== '') &&
    new Set(ids.map(String)).size === ids.length
  const items = q => filled(q.items) && distinct(q.items.map(item => item?.id))
  const sections = filled(source.paragraphs)
  // Only the types the shared screen can show.
  const complete = {
    tfng: () => true,
    fitb: () => true,
    mcq: q => choices(q.options),
    matching: q => filled(source.headings) && filled(q.paragraphs) && distinct(q.paragraphs.map(p => p?.letter)),
    matchingInformation: q => {
      const letters = (filled(q.sectionLetters) ? q.sectionLetters : (source.paragraphs || []).map(p => p?.letter)).map(String)
      // Deleting a paragraph in the editor can leave an answer nobody can choose.
      // Compared exactly, as gradeReading does.
      return items(q) && q.items.every(item => item.answer && letters.includes(String(item.answer)))
    },
    sentenceEndings: q => items(q) && choices(q.endings),
    summaryOptions: q => items(q) && choices(q.options),
    shortAnswer: items,
    noteCompletion: q => filled(q.paragraphs) && distinct(q.paragraphs.map(p => p?.id)) &&
      (q.mode !== 'choose' || choices(q.options)) && hasBlank(q.paragraphs.map(p => p.parts)) &&
      q.paragraphs.every(p => distinct((p.parts || []).filter(part => part?.type === 'blank').map(part => part.id))),
    table: grid,
    summary: grid
  }
  function hasBlank(groups) { return groups.some(group => Array.isArray(group) && group.some(part => part?.type === 'blank')) }
  function grid(q) {
    return filled(q.columns) && filled(q.rows) && q.rows.every(row => filled(row?.cells)) &&
      distinct(q.rows.map(row => row.id)) && hasBlank(q.rows.map(row => row.cells))
  }
  if ((source.passageMode === 'sections' && !sections) || !distinct(source.questions.map(q => q.id)) ||
      !source.questions.every(q => Object.hasOwn(complete, q.type) && complete[q.type](q))) {
    throw new HttpsError('failed-precondition', 'This Reading is missing part of a question.')
  }
}

// Only restore a count computed from the original choices. Never pass through
// arbitrary answerCount values from a master document or nested metadata.
function publicReading(source) {
  validateReadingChoices(source)
  const safe = stripKeys(sanitizeReading(source))
  safe.questions.forEach((q, index) => {
    if ((q.type || 'mcq') === 'mcq' && q.mode === 'multi') {
      q.answerCount = source.questions[index].answers.length
    }
  })
  return safe
}

// 0 means the stored limit is unusable.
function readingDurationMs(source) {
  const ms = Number(source.timeLimit ?? 60) * 60000
  return Number.isSafeInteger(ms) && ms > 0 ? ms : 0
}

function gradeIndividualReading(source, answers) {
  validateReadingChoices(source)
  return gradeReading(source, answers, { institutionalScoring: true })
}

module.exports = { stripKeys, validateReadingChoices, validateReadingLayout, publicReading, readingDurationMs, gradeIndividualReading }
