'use strict'

const { randomBytes } = require('node:crypto')
const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { defineSecret } = require('firebase-functions/params')
const { getFirestore } = require('firebase-admin/firestore')
const { idOf, validIndividual } = require('./selfStudyAccess')
const { prepareAiWritingEvaluation, eligibleTasks, validAiWritingReport, MIN_AI_WORDS } = require('./aiWritingGrading')
const { gradeWithOpenAi } = require('./openAiWritingProvider')

exports.selfStudyWriting = require('./selfStudyExam').createSelfStudyExam('writing')

// An individual learner has no teacher, so a submitted attempt may ask for one AI
// report. This is separate from the school's credits, quota and triggers. Three
// limits hold the cost: a switch that is off until its settings document exists,
// a monthly number of requests for all learners together, and two per attempt.
const MONTHLY_CEILING = 60
const REQUESTS_PER_ATTEMPT = 2 // The second only after the first one failed.
const LEASE_MS = 180000 // Longer than the provider's own time limit.
const apiKey = defineSecret('MAXIMA_OPENAI_API_KEY')

const db = getFirestore()
const fail = (code, message) => { throw new HttpsError(code, message) }
const denied = () => fail('permission-denied', 'This feedback is unavailable for this account.')
const invalid = () => fail('invalid-argument', 'Invalid feedback request.')
const settingsRef = db.doc('selfStudySettings/writingAi')
// One document per calendar month (UTC). It holds a count, never learner data.
const usageRef = now => db.doc('selfStudyAiUsage/writing_' + new Date(now).toISOString().slice(0, 7))

function ownSubmitted(user, state, uid) {
  if (!validIndividual(user) || state?.userId !== uid || state.schemaVersion !== 3 ||
      state.contentType !== 'writing' || state.status !== 'submitted') denied()
}

function monthlyLeft(settings, usage) {
  if (settings?.enabled !== true || !Number.isSafeInteger(settings.monthlyLimit) || settings.monthlyLimit < 1) return 0
  // An unreadable count must stop spending, not restart it.
  const used = usage ? usage.requestCount : 0
  return Number.isSafeInteger(used) && used >= 0 ? Math.max(0, Math.min(settings.monthlyLimit, MONTHLY_CEILING) - used) : 0
}

const longEnough = result => result?.task1Words >= MIN_AI_WORDS.task1 || result?.task2Words >= MIN_AI_WORDS.task2

function feedbackView(state, left, now) {
  const { evaluation, result } = state
  if (evaluation?.status === 'completed') return { status: 'completed', report: evaluation.report, canRequest: false }
  if (evaluation?.status === 'processing' && evaluation.leaseUntilMs > now) return { status: 'processing', canRequest: false }
  if (!longEnough(result)) return { status: 'too_short', canRequest: false }
  // A reservation nobody finished counts as a failed request.
  const requestsLeft = REQUESTS_PER_ATTEMPT - (evaluation?.requests || 0)
  return { status: evaluation ? 'failed' : 'not_started', canRequest: requestsLeft > 0 && left > 0, requestsLeft }
}

async function readFeedback(uid, ref, now) {
  const [user, attempt, settings, usage] = await db.getAll(db.doc('users/' + uid), ref, settingsRef, usageRef(now))
  ownSubmitted(user.data(), attempt.data(), uid)
  return feedbackView(attempt.data(), monthlyLeft(settings.data(), usage.data()), now)
}

// Counts the request before it is sent. A failed one is not given back, because
// the provider may already have charged for it.
function reserve(uid, ref, now) {
  const month = usageRef(now), leaseId = randomBytes(16).toString('hex')
  return db.runTransaction(async tx => {
    const [user, attempt, settings, usage, pinned] = await tx.getAll(
      db.doc('users/' + uid), ref, settingsRef, month, db.doc('selfStudyReadingSources/' + ref.id))
    const state = attempt.data()
    ownSubmitted(user.data(), state, uid)
    const view = feedbackView(state, monthlyLeft(settings.data(), usage.data()), now)
    if (!view.canRequest) return { view }
    if (pinned.data()?.userId !== uid || !pinned.data().source) denied()
    let prepared
    try {
      prepared = prepareAiWritingEvaluation({ source: pinned.data().source, submission: writtenAnswers(state.draft.answers) })
    } catch { fail('failed-precondition', 'This Writing cannot be assessed.') }
    if (!eligibleTasks(prepared).length) return { view: { status: 'too_short', canRequest: false } }
    tx.set(month, { requestCount: (usage.data()?.requestCount || 0) + 1, updatedAtMs: now })
    tx.update(ref, { evaluation: {
      status: 'processing', leaseId, leaseUntilMs: now + LEASE_MS, requests: (state.evaluation?.requests || 0) + 1
    } })
    return { prepared, leaseId }
  })
}

const writtenAnswers = answers => ({
  task1Answer: typeof answers?.task1 === 'string' ? answers.task1 : '',
  task2Answer: typeof answers?.task2 === 'string' ? answers.task2 : ''
})

// Saves the outcome only while this request still owns the attempt. A returned
// attempt or an account that is being deleted receives nothing.
function settle(uid, ref, leaseId, outcome) {
  return db.runTransaction(async tx => {
    const [user, attempt] = await tx.getAll(db.doc('users/' + uid), ref)
    const state = attempt.data()
    ownSubmitted(user.data(), state, uid)
    if (state.evaluation?.status !== 'processing' || state.evaluation.leaseId !== leaseId) return
    const { requests } = state.evaluation
    tx.update(ref, outcome
      ? { evaluation: { status: 'completed', requests, report: outcome.report, model: outcome.model, completedAtMs: Date.now() },
          'result.band': outcome.report.estimatedBand }
      : { evaluation: { status: 'failed', requests } })
  })
}

// The report is already paid for, so a database hiccup must not lose it.
async function save(write) {
  for (let left = 2; ; left--) {
    try { return await write() } catch (error) {
      if (error instanceof HttpsError || !left) throw error
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
  }
}

exports.selfStudyWritingFeedback = onCall({
  invoker: 'public', maxInstances: 5, timeoutSeconds: 180, memory: '512MiB', secrets: [apiKey]
}, async request => {
  const now = Date.now()
  const uid = request.auth?.uid
  if (!uid) fail('unauthenticated', 'Please sign in.')
  const data = request.data
  if (!data || typeof data !== 'object' || Array.isArray(data) || !['get', 'request'].includes(data.action) ||
      Object.keys(data).some(key => !['action', 'attemptId'].includes(key))) invalid()
  const ref = db.doc('selfStudyAttempts/' + idOf(data.attemptId, 'attempt ID'))
  if (data.action === 'get') return readFeedback(uid, ref, now)

  const reservation = await reserve(uid, ref, now)
  if (reservation.view) return reservation.view
  let outcome = null
  try {
    outcome = await gradeWithOpenAi(reservation.prepared, apiKey.value())
    if (!validAiWritingReport(outcome.report, reservation.prepared)) throw new Error('AI provider report is invalid.')
  } catch (error) {
    outcome = null
    // Only the transport's own fixed messages: others could repeat the learner's text.
    console.error('Individual Writing feedback failed.', /^AI provider [\w ().]*$/.test(error?.message) ? error.message : error?.name)
  }
  await save(() => settle(uid, ref, reservation.leaseId, outcome))
  return readFeedback(uid, ref, Date.now())
})
