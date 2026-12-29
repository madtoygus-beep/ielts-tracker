'use strict'

const { HttpsError } = require('firebase-functions/v2/https')
const {
  deepClone, sanitizeReading, sanitizeVocabulary, gradeReading, gradeListening, gradeVocabulary, normalizeListeningParts
} = require('./grading')
const { prepareAiWritingEvaluation, countWords } = require('./aiWritingGrading')
const speaking = require('./speaking/policy')
const { stripInstitutionalListeningUrls } = require('./p0bInstitutionalListeningProjection')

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

const filled = value => Array.isArray(value) && value.length > 0
const text = value => typeof value === 'string' && value.trim() !== ''
const choices = value => Array.isArray(value) && value.some(text)
// Answers are stored by these ids. A repeated or missing one would let one answer replace another.
const distinct = ids => ids.every(id => id !== undefined && id !== null && id !== '') &&
  new Set(ids.map(String)).size === ids.length

// Lists the Reading screen cannot render without. Checked only before a new
// start: a running attempt must still be able to resume and be graded.
function validateReadingLayout(source) {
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
function examDurationMs(exam, source) {
  const ms = Number(source.timeLimit ?? (typeof exam.minutes === 'function' ? exam.minutes(source) : exam.minutes)) * 60000
  return Number.isSafeInteger(ms) && ms > 0 ? ms : 0
}

function gradeIndividualReading(source, answers) {
  validateReadingChoices(source)
  return gradeReading(source, answers, { institutionalScoring: true })
}

const missing = label => { throw new HttpsError('failed-precondition', `This ${label} is missing part of a question.`) }
// The letter of an option the learner can see and choose.
const offered = (options, letter) => typeof letter === 'string' && /^[A-Z]$/.test(letter) &&
  Array.isArray(options) && text(options[letter.charCodeAt(0) - 65])

const listeningQuestions = source => normalizeListeningParts(source).flatMap(part => part.questions)

// Recordings and maps are private files of this library copy. Nothing else is
// ever read for a learner, whatever path a document holds.
function selfStudyMediaPath(path, asset, masterId) {
  const prefix = `self-study-master/${masterId}/assets/${asset}-`
  return typeof path === 'string' && path.startsWith(prefix) && /^[0-9a-f]{40}\.[a-z0-9]{2,5}$/.test(path.slice(prefix.length))
}

// Every file the exam needs. Question ids are unique in a valid exam.
function listeningAssets(source) {
  return [{ asset: 'audio', path: source.audioStoragePath },
    ...listeningQuestions(source).filter(q => q.type === 'map')
      .map(q => ({ asset: 'map', questionId: q.id, path: q.mapImageStoragePath }))]
}

// Before a start only, like the Reading checks: a question that the screen cannot
// show, or that nobody can answer correctly, must not use up an attempt.
function validateListening(source) {
  const blanks = (groups, answered) => {
    const found = groups.flat().filter(part => part?.type === 'blank')
    return found.length > 0 && found.every(part => answered(part.answer))
  }
  const grid = q => Array.isArray(q.columns) && filled(q.rows) && q.rows.every(row => filled(row?.cells)) &&
    distinct(q.rows.map(row => row.id)) && blanks(q.rows.map(row => row.cells), text)
  const complete = {
    tfng: q => ['true', 'false', 'not given'].includes(String(q.answer || '').trim().toLowerCase()),
    fitb: q => text(q.answer),
    // The screen says "Choose TWO".
    mcq: q => q.mode === 'multi'
      ? Array.isArray(q.answers) && q.answers.length === 2 && distinct(q.answers) && q.answers.every(a => offered(q.options, a))
      : offered(q.options, q.answer),
    matching: q => filled(q.matchingItems) && distinct(q.matchingItems.map(item => item?.id)) &&
      q.matchingItems.every(item => offered(q.options, item.answer)),
    map: q => filled(q.mapItems) && distinct(q.mapItems.map(item => item?.id)) && filled(q.mapLocations) &&
      q.mapItems.every(item => text(item.answer) && q.mapLocations.some(place => place?.label === item.answer)),
    listeningCompletion: q => filled(q.sections) && distinct(q.sections.map(section => section?.id)) &&
      q.sections.every(section => Array.isArray(section.parts) &&
        distinct(section.parts.filter(part => part?.type === 'blank').map(part => part.id))) &&
      blanks(q.sections.map(section => section.parts),
        q.completionMode === 'choose' ? answer => offered(q.options, answer) : text),
    table: grid,
    note: grid
  }
  const parts = normalizeListeningParts(source), questions = listeningQuestions(source)
  if (!questions.length || !distinct(parts.map(part => part.id)) || !distinct(questions.map(q => q?.id)) ||
      !questions.every(q => Object.hasOwn(complete, q.type) && complete[q.type](q))) missing('Listening')
  if (!listeningAssets(source).every(({ asset, path }) => selfStudyMediaPath(path, asset, source.id))) {
    throw new HttpsError('failed-precondition', 'This Listening is missing its recording or a map image.')
  }
}

// The browser learns that a file exists, never where it is stored.
function markListeningMedia(safe, source, audio) {
  delete safe.audioUrl
  delete safe.audioFileName
  if (audio) safe.protectedAudio = true
  const originals = listeningQuestions(source)
  listeningQuestions(safe).forEach((q, index) => {
    if (originals[index].type === 'map') q.protectedMap = true
    if (originals[index].type === 'mcq' && originals[index].mode === 'multi') q.answerCount = originals[index].answers.length
  })
  return safe
}
const publicListening = source => markListeningMedia(stripKeys(stripInstitutionalListeningUrls(source)), source, true)

// After submission: answers and maps, without the recording or any file path.
function reviewListening(source) {
  const strip = node => {
    if (Array.isArray(node)) return node.map(strip)
    if (!node || typeof node !== 'object') return node
    return Object.fromEntries(Object.entries(node).filter(([key]) => !/StoragePath$/i.test(key)).map(([key, value]) => [key, strip(value)]))
  }
  return markListeningMedia(strip(deepClone(source)), source, false)
}

function validateVocabulary(source) {
  const typed = q => (text(q.sentence) || text(q.question)) && (text(q.answerText) || text(q.answer))
  const complete = {
    mcq: q => text(q.question) && offered(q.options, q.answer),
    match_definition: q => (text(q.word) || text(q.question)) && text(q.definition),
    word_bank: typed,
    grammar_form: typed
  }
  const questions = source.questions
  if (!filled(questions) || !distinct(questions.map(q => q?.id)) ||
      !questions.every(q => Object.hasOwn(complete, q.type || 'mcq') && complete[q.type || 'mcq'](q))) missing('Vocabulary')
}

// The screen shows this flag's separate list of definitions, in the same order
// that gradeVocabulary uses.
const publicVocabulary = source => ({ ...stripKeys(sanitizeVocabulary(source)), answerKeySeparated: true })

// The same rules as the later AI report, which is a learner's only feedback: a
// Writing that could never be assessed must not use up the attempt.
function validateWriting(source) {
  try { prepareAiWritingEvaluation({ source, submission: {} }) } catch {
    throw new HttpsError('failed-precondition', 'This Writing is missing a task or its image.')
  }
}

// Which tasks the learner sees, as on the school screen.
const writingMode = source => source.contentType || source.writingMode || 'full_writing'
const WRITING_LIMITS = { task1: 50000, task2: 80000 }
function checkWritingAnswers(answers) {
  return Object.entries(answers).every(([task, value]) => Object.hasOwn(WRITING_LIMITS, task) &&
    typeof value === 'string' && value.length <= WRITING_LIMITS[task])
}

// Nobody marks a Writing on submission. The band stays empty until the learner
// asks for an AI report.
function measureWriting(source, answers) {
  const mode = writingMode(source)
  return {
    task1Words: mode === 'task2_only' ? 0 : countWords(answers.task1),
    task2Words: mode === 'task1_only' ? 0 : countWords(answers.task2),
    band: null
  }
}

// The Speaking section of a shared school Mock: Parts 1 to 3 with their own times.
function speakingQuestions(source) {
  try {
    const { enabled, questions } = speaking.config(source?.speakingConfig, true)
    if (enabled) return questions
  } catch { /* Refused below. */ }
  throw new HttpsError('failed-precondition', 'This Speaking is missing one of its three parts.')
}
const speakingMinutes = source => Math.ceil(speakingQuestions(source)
  .reduce((sum, question) => sum + 8 + question.preparationSeconds + question.seconds, 0) / 60)
const publicSpeaking = source => ({ id: source.id, title: source.title || '', mode: 'mock', questions: speakingQuestions(source) })

const institutional = { institutionalScoring: true }
const hasQuestions = content => filled(content?.questions)
// minutes: the time the school screen gives when none is stored.
const EXAMS = {
  reading: {
    type: 'reading', label: 'Reading', collection: 'readings', minutes: 60, hasQuestions,
    validate: source => { validateReadingChoices(source); validateReadingLayout(source) },
    publicSource: publicReading, reviewSource: source => source, grade: gradeIndividualReading, media: () => []
  },
  listening: {
    type: 'listening', label: 'Listening', collection: 'listenings', minutes: 30,
    hasQuestions: content => listeningQuestions(content).length > 0,
    validate: validateListening, publicSource: publicListening, reviewSource: reviewListening, media: listeningAssets,
    grade: (source, answers) => gradeListening(source, answers, institutional)
  },
  writing: {
    type: 'writing', label: 'Writing', collection: 'writingHomeworks',
    minutes: source => ({ task1_only: 20, task2_only: 40 })[writingMode(source)] || 60,
    // The Task 1 image is stored inside the exam itself.
    maxBytes: 1000000,
    hasQuestions: content => text(content?.task1?.prompt) || text(content?.task2?.prompt),
    validate: validateWriting, publicSource: stripKeys, reviewSource: stripKeys, media: () => [],
    checkAnswers: checkWritingAnswers, grade: measureWriting
  },
  speaking: {
    type: 'speaking', label: 'Speaking', collection: 'mockTests',
    // The longest it can take. Each question has its own clock, the exam has none.
    minutes: speakingMinutes,
    hasQuestions: content => filled(content?.speakingConfig?.questions),
    validate: speakingQuestions, publicSource: publicSpeaking, reviewSource: publicSpeaking, media: () => [],
    initialState: source => ({ nextIndex: 0, current: null, answers: [], questionCount: speakingQuestions(source).length })
  },
  vocabulary: {
    type: 'vocabulary', label: 'Vocabulary', collection: 'vocabularyTests', minutes: 20, hasQuestions,
    validate: validateVocabulary, publicSource: publicVocabulary, reviewSource: source => source, media: () => [],
    grade: (source, answers) => gradeVocabulary(source, answers, institutional)
  }
}

module.exports = {
  EXAMS, speakingQuestions, stripKeys, validateReadingLayout, publicReading, gradeIndividualReading, examDurationMs, listeningAssets, selfStudyMediaPath
}
