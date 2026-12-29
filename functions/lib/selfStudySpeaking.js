'use strict'

// Individual Speaking. Access, the single use, lists and technical returns are
// the shared exam flow; answering differs, because every question has its own
// server clock and is locked once saved. The learner's screen is the school's
// SpeakingSession. School Speaking records, teachers and AI are never involved.
const { createHash } = require('node:crypto')
const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { getFirestore } = require('firebase-admin/firestore')
const { getStorage } = require('firebase-admin/storage')
const { INDIVIDUAL_ID, idOf, validIndividual } = require('./selfStudyAccess')
const { speakingQuestions } = require('./selfStudyContent')
const { STORAGE_BUCKET } = require('./selfStudyMedia')
const { validateWav, MAX_AUDIO_BYTES } = require('./speaking/policy')
const { createExamHandler } = require('./selfStudyExam')

const db = getFirestore()
const shared = createExamHandler('speaking')
const SHARED_ACTIONS = new Set(['prepare', 'start', 'list', 'attempts', 'refund'])
const PROMPT_MS = 8000 // Time to read or hear a question, as in a school Mock.
const PART_2_MINIMUM = 60
const LATE_MS = 30000

const fail = (code, message) => { throw new HttpsError(code, message) }
const denied = () => fail('permission-denied', 'This Speaking is unavailable for this account.')
const invalid = message => fail('invalid-argument', message || 'Invalid Speaking request.')
const refused = message => fail('failed-precondition', message)
const attemptRef = id => db.collection('selfStudyAttempts').doc(id)

// Account deletion removes this folder. No client rule opens it, and the files
// carry no download token, so a recording is only ever read through this callable.
const folder = (uid, attemptId) => `speaking-private/${INDIVIDUAL_ID}/${uid}/${attemptId}/`

async function own(reader, uid, ref) {
  const [user, attempt, pinned] = await reader.getAll(
    db.doc('users/' + uid), ref, db.doc('selfStudyReadingSources/' + ref.id))
  const state = attempt.data()
  if (!validIndividual(user.data()) || state?.userId !== uid || state.schemaVersion !== 3 ||
      state.contentType !== 'speaking' || pinned.data()?.userId !== uid) denied()
  return { state, questions: speakingQuestions(pinned.data().source) }
}

// The shape the shared Speaking screen reads. Never a file path.
function view(id, state, questions) {
  const base = { id, title: state.title || '', mode: 'mock', status: state.status, startedAt: state.startedAtMs, nextIndex: state.nextIndex }
  if (state.status === 'refunded') return base
  return {
    ...base, status: state.status === 'active' ? 'recording' : state.status,
    questions, current: state.current,
    answers: state.answers.map(({ index, questionId, duration, interrupted }) => ({ index, questionId, duration, interrupted }))
  }
}

function assertOpen(state) {
  if (state.status === 'refunded') refused('This attempt was given back to you. Return to Self-Study to start again.')
  if (state.status !== 'active') refused('This Speaking is already submitted.')
}

// Asking twice returns the same clock: a reload never gives a question more time.
const begin = (uid, ref, now) => db.runTransaction(async tx => {
  const { state, questions } = await own(tx, uid, ref)
  assertOpen(state)
  if (state.current) return state.current
  const question = questions[state.nextIndex]
  const recordAt = now + PROMPT_MS + question.preparationSeconds * 1000
  const current = { index: state.nextIndex, questionId: question.id, startedAt: now, recordAt, deadline: recordAt + question.seconds * 1000 }
  tx.update(ref, { current })
  return current
})

// The rule of a school Mock: an answer ends at its deadline, or earlier once the
// learner has really recorded for long enough. Half a second covers rounding.
function finishedEarly(current, question, audio, wanted, now) {
  if (now >= current.deadline - 500) return false
  const elapsed = (now - current.recordAt) / 1000
  const minimum = question.part === 2 ? PART_2_MINIMUM : 1
  if (!wanted || !audio || audio.duration < minimum - 0.25 || elapsed < minimum || audio.duration > elapsed + 3) {
    refused(question.part === 2
      ? 'Part 2 can finish after at least 60 seconds of recording.'
      : 'Record your answer before finishing and continuing to the next question.')
  }
  return true
}

async function answer(uid, ref, data, now) {
  const { index } = data
  if (!Number.isInteger(index) || index < 0 || typeof data.audio !== 'string') invalid()
  let audio = null
  if (data.audio) try { audio = validateWav(data.audio) } catch (error) { invalid(error.message) }
  const sha256 = audio ? createHash('sha256').update(audio.bytes).digest('hex') : 'unanswered'

  // Returns the saved state when this answer is already there: its reply was lost.
  const check = ({ state, questions }) => {
    const question = questions[index]
    if (!question) invalid()
    if (state.status === 'refunded') assertOpen(state)
    if (state.answers.some(saved => saved.index === index && saved.sha256 === sha256)) return { saved: view(ref.id, state, questions) }
    assertOpen(state)
    if (index !== state.nextIndex || state.current?.questionId !== question.id) refused('This question is already saved. Reload to continue.')
    if (audio && audio.duration > question.seconds + 3) invalid('Recording exceeds the question time limit.')
    return { question, early: finishedEarly(state.current, question, audio, data.finishEarly === true, now) }
  }

  // Refuse before storing anything, then again when the answer is committed.
  const first = check(await own(db, uid, ref))
  if (first.saved) return first.saved
  const storagePath = audio ? `${folder(uid, ref.id)}${first.question.id}-${sha256}.wav` : ''
  const file = audio && getStorage().bucket(STORAGE_BUCKET).file(storagePath)
  if (file) await file.save(audio.bytes, {
    resumable: false, validation: 'crc32c', preconditionOpts: { ifGenerationMatch: 0 },
    metadata: { contentType: 'audio/wav', cacheControl: 'private, no-store' }
  }).catch(error => { if (Number(error?.code) !== 412) throw error }) // The same bytes are already stored.

  try {
    return await db.runTransaction(async tx => {
      const loaded = await own(tx, uid, ref)
      const { saved, question, early } = check(loaded)
      if (saved) return saved
      const { state, questions } = loaded
      const answers = [...state.answers, {
        index, questionId: question.id, storagePath, sha256, savedAtMs: now, finishedEarly: early,
        duration: audio?.duration || 0, audible: audio?.audible || false,
        interrupted: data.interrupted === true || now > state.current.deadline + LATE_MS
      }]
      const patch = { answers, nextIndex: index + 1, current: null }
      // The last answer completes the exam. Nothing is left open if the page closes here.
      if (answers.length === questions.length) Object.assign(patch, {
        status: 'submitted', submittedAtMs: now,
        result: { answered: answers.filter(item => item.storagePath).length, total: questions.length }
      })
      tx.update(ref, patch)
      return view(ref.id, { ...state, ...patch }, questions)
    })
  } catch (error) {
    // Refused for good, for example because the account is being deleted. After
    // an unclear failure the file stays: the same answer may still be committed.
    if (file && error instanceof HttpsError) {
      const saved = (await ref.get()).data()?.answers || []
      if (!saved.some(item => item.storagePath === storagePath)) await file.delete({ ignoreNotFound: true }).catch(() => {})
    }
    throw error
  }
}

// Listening back belongs to a submitted attempt. A returned one can be taken again.
async function recording(uid, ref, questionId) {
  const { state } = await own(db, uid, ref)
  if (state.status !== 'submitted') denied()
  const saved = state.answers.find(item => item.questionId === questionId)
  if (!saved?.storagePath) fail('not-found', 'No recording for this question.')
  if (!saved.storagePath.startsWith(folder(uid, ref.id))) denied()
  const file = getStorage().bucket(STORAGE_BUCKET).file(saved.storagePath)
  const [exists] = await file.exists()
  if (!exists) fail('not-found', 'This recording could not be found.')
  const [bytes] = await file.download()
  if (bytes.length > MAX_AUDIO_BYTES) fail('resource-exhausted', 'This recording is too large.')
  return { audio: bytes.toString('base64'), mimeType: 'audio/wav' }
}

const FIELDS = {
  open: [], begin: [], finish: [], audio: ['questionId'], answer: ['index', 'audio', 'interrupted', 'finishEarly']
}

// Recordings are up to 5 MB per request, so few of them share one instance.
exports.selfStudySpeaking = onCall({
  invoker: 'public', maxInstances: 5, concurrency: 4, memory: '1GiB', timeoutSeconds: 120
}, async request => {
  // Taken once, on arrival: neither the upload nor a retry moves an answer's time.
  const now = Date.now()
  const uid = request.auth?.uid
  if (!uid) fail('unauthenticated', 'Please sign in.')
  const data = request.data
  if (!data || typeof data !== 'object' || Array.isArray(data)) invalid()
  if (SHARED_ACTIONS.has(data.action)) return shared(request)
  if (!Object.hasOwn(FIELDS, data.action) ||
      Object.keys(data).some(key => !['action', 'attemptId', ...FIELDS[data.action]].includes(key))) invalid()
  const ref = attemptRef(idOf(data.attemptId, 'attempt ID'))
  if (data.action === 'begin') return { ...await begin(uid, ref, now), serverNow: Date.now() }
  if (data.action === 'answer') return { ...await answer(uid, ref, data, now), serverNow: Date.now() }
  if (data.action === 'audio') return recording(uid, ref, data.questionId)
  const { state, questions } = await own(db, uid, ref)
  // The screen asks to finish after the last answer, which has already done it.
  if (data.action === 'finish' && state.status !== 'submitted') {
    assertOpen(state)
    refused('Finish all questions before submitting.')
  }
  return { ...view(ref.id, state, questions), serverNow: Date.now() }
})
