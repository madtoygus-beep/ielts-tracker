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
  for (const { type, options, paragraphs, columns, rows } of source.questions) {
    const complete = type === 'mcq' ? filled(options)
      : type === 'matching' ? filled(source.headings) && filled(paragraphs)
      : type === 'table' || type === 'summary' ? filled(columns) && filled(rows) && rows.every(row => filled(row?.cells))
      : true
    if (!complete) throw new HttpsError('failed-precondition', 'This Reading is missing part of a question.')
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
