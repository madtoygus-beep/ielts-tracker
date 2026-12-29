'use strict'

// Individual timed exams. Reading, Listening, Writing and Vocabulary run this same flow
// (Speaking uses its start, lists and returns; selfStudySpeaking handles its answers)
// through their own callable and their own pilot switch. All three collections
// are server-only; the slot and source collections keep their first names, so
// account deletion already covers every module. School assignments, legacy
// practice endpoints and institutional grading stay separate.
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { getFirestore } = require('firebase-admin/firestore')
const { idOf, validIndividual, validManager, entitlementActive, pilotExamAllowed, requirePilotExam } = require('./selfStudyAccess')
const { EXAMS, examDurationMs } = require('./selfStudyContent')
const { privateCopy } = require('./selfStudyMedia')

const db = getFirestore()
const SETTLE_MS = 2500
const hash = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
const slotRef = (uid, masterId) => db.doc('selfStudyReadingSlots/' + hash(uid, masterId))
const attemptRef = id => db.collection('selfStudyAttempts').doc(id)
const sourceRef = id => db.collection('selfStudyReadingSources').doc(id)
const fail = (code, message) => { throw new HttpsError(code, message) }
const denied = () => fail('permission-denied', 'This exam is unavailable for this account.')
const conflict = () => fail('failed-precondition', 'Refresh this attempt before continuing.')
const invalid = () => fail('invalid-argument', 'Invalid exam request.')
const isMap = value => value && typeof value === 'object' && !Array.isArray(value)
const validWriterId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{16,128}$/.test(value)
const emptyDraft = () => ({ answers: {}, flaggedQuestions: [], studentNote: '', highlights: [] })

function checkedDraft(draft) {
  if (!isMap(draft) || !isMap(draft.answers) || Buffer.byteLength(JSON.stringify(draft)) > 240000) invalid()
  const { answers, flaggedQuestions = [], highlights = [], studentNote = '' } = draft
  if (!Array.isArray(flaggedQuestions) || !Array.isArray(highlights) ||
      typeof studentNote !== 'string' || studentNote.length > 18000) invalid()
  // Reject unrepresentable values rather than silently truncating an answer.
  function validate(node, depth, metadata = false) {
    if (depth > 8) invalid()
    if (typeof node === 'string') return
    if (metadata && (Number.isFinite(node) || typeof node === 'boolean' || node === null)) return
    if (Array.isArray(node)) {
      if (node.length > 500) invalid()
      for (const v of node) {
        if (Array.isArray(v)) invalid()
        validate(v, depth + 1, metadata)
      }
      return
    }
    if (!isMap(node)) invalid()
    for (const [k, v] of Object.entries(node)) {
      if (!k || k.length > 180 || /^__.*__$/.test(k) || ['constructor', 'prototype', 'toString'].includes(k)) invalid()
      validate(v, depth + 1, metadata)
    }
  }
  validate(answers, 0)
  validate(highlights, 0, true)
  validate(flaggedQuestions, 0, true)
  return { answers, flaggedQuestions, highlights, studentNote }
}

// A slot is one grant of use per learner and library item across all packages.
// Its generation is also the start idempotency key. Only a refund advances it.
async function open(tx, exam, uid, request, now) {
  const data = request.data
  const masterId = idOf(data.masterId)
  const slot = slotRef(uid, masterId)
  const usage = (await tx.get(slot)).data() || { generation: 0, used: 0 }
  if (data.action === 'start' && data.generation !== usage.generation) conflict()
  if (usage.used === 1) {
    const ref = attemptRef(usage.attemptId)
    const state = (await tx.get(ref)).data()
    if (state?.masterContentId !== masterId) conflict()
    return continueAttempt(tx, exam, uid, ref, state, data, now)
  }
  if (usage.used !== 0) conflict()
  const pilot = (await tx.get(db.doc(`selfStudySettings/${exam.type}Pilot`))).data()
  if (pilot?.enabled !== true || !Array.isArray(pilot.masterIds) || !pilot.masterIds.includes(masterId)) {
    fail('failed-precondition', `New ${exam.label} starts are paused.`)
  }
  const { packageId, source } = await requirePilotExam(tx, request, exam.type)
  const durationMs = examDurationMs(exam, source)
  if (!durationMs || Buffer.byteLength(JSON.stringify(source)) > (exam.maxBytes || 800000)) {
    fail('failed-precondition', `Invalid ${exam.label} duration or size.`)
  }
  // A lost recording must stop the start, not cost the learner the only attempt.
  const files = await Promise.all(exam.media(source).map(privateCopy))
  if (files.some(file => !file)) fail('failed-precondition', `This ${exam.label} is missing its recording or a map image.`)
  const visible = exam.publicSource(source)
  const generation = usage.generation
  if (data.action === 'prepare') {
    return { status: 'ready', masterId, generation, durationMs, title: visible.title || '' }
  }
  const ref = attemptRef(`${exam.type}_` + hash(uid, masterId, generation))
  const state = {
    schemaVersion: 3, userId: uid, masterContentId: masterId, contentType: exam.type,
    title: visible.title || '', packageId, generation, status: 'active', startedAtMs: now,
    writerId: data.writerId, writerEpoch: 1,
    ...(exam.initialState?.(source) || { deadlineMs: now + durationMs, revision: 0, draft: emptyDraft() })
  }
  tx.create(sourceRef(ref.id), { userId: uid, source })
  tx.create(ref, state)
  tx.set(slot, { userId: uid, masterContentId: masterId, generation, used: 1, attemptId: ref.id })
  return { ...view(ref, state, data), source: visible }
}

function view(ref, state, data) {
  const { status, masterContentId, generation, startedAtMs, deadlineMs, writerEpoch, revision, draft } = state
  return {
    attemptId: ref.id, status, masterId: masterContentId, title: state.title || '', generation, startedAtMs, deadlineMs,
    writerEpoch, revision, draft, canWrite: status === 'active' && state.writerId === data.writerId,
    result: state.result || null, timedOut: state.timedOut === true
  }
}

// The answer key belongs to a submitted attempt only. A refunded one can be
// taken again from the same content, so its source stays on the server.
async function closedView(tx, exam, uid, ref, state, data) {
  if (state.status !== 'submitted') return view(ref, state, data)
  const pinned = (await tx.get(sourceRef(ref.id))).data()
  if (pinned?.userId !== uid || !pinned.source) conflict()
  return { ...view(ref, state, data), source: exam.reviewSource(pinned.source) }
}

async function continueAttempt(tx, exam, uid, ref, state, data, now) {
  if (state?.userId !== uid || state.schemaVersion !== 3 || state.contentType !== exam.type) denied()
  if (state.status !== 'active') return closedView(tx, exam, uid, ref, state, data)
  const expired = now >= state.deadlineMs
  const action = data.action
  // Give an already received write time to commit. Never sleep while holding
  // the transaction's locks. The original receipt time still gates all edits.
  if (expired && Date.now() < state.deadlineMs + SETTLE_MS) {
    return { settleUntil: state.deadlineMs + SETTLE_MS }
  }
  if (!expired && (action === 'save' || action === 'submit')) {
    if (state.writerId !== data.writerId || data.writerEpoch !== state.writerEpoch) conflict()
    if (!Number.isSafeInteger(data.revision) || data.revision < 0) invalid()
    if (action === 'save') {
      const draft = checkedDraft(data.draft)
      if (exam.checkAnswers && !exam.checkAnswers(draft.answers)) invalid()
      if (data.revision + 1 === state.revision && isDeepStrictEqual(draft, state.draft)) {
        return view(ref, state, data)
      }
      if (data.revision !== state.revision) conflict()
      const patch = { revision: state.revision + 1, draft, savedAtMs: now }
      tx.update(ref, patch)
      return view(ref, { ...state, ...patch }, data)
    }
    // Submit only an acknowledged revision. No implicit last-second overwrite.
    if (data.revision !== state.revision || data.draft !== undefined || data.answers !== undefined) conflict()
  }
  const pinned = (await tx.get(sourceRef(ref.id))).data()
  if (pinned?.userId !== uid || !pinned.source) conflict()
  if (expired || action === 'submit') {
    const result = exam.grade(pinned.source, state.draft.answers)
    const patch = { status: 'submitted', timedOut: expired, submittedAtMs: now, result }
    tx.update(ref, patch)
    return { ...view(ref, { ...state, ...patch }, data), source: exam.reviewSource(pinned.source) }
  }
  if (action === 'takeover' && state.writerId !== data.writerId) {
    // The epoch alone settles who writes. The other tab may keep saving while
    // the learner confirms, so return its latest draft instead of rejecting.
    if (data.confirm !== true || data.writerEpoch !== state.writerEpoch) conflict()
    const patch = { writerId: data.writerId, writerEpoch: state.writerEpoch + 1 }
    tx.update(ref, patch)
    state = { ...state, ...patch }
  }
  return { ...view(ref, state, data), source: exam.publicSource(pinned.source) }
}

async function refund(tx, exam, uid, data, now) {
  const reason = typeof data.reason === 'string' ? data.reason.trim() : ''
  if (!reason || reason.length > 500) invalid()
  const ref = attemptRef(idOf(data.attemptId))
  const state = (await tx.get(ref)).data()
  if (state?.schemaVersion !== 3 || state.contentType !== exam.type) denied()
  if (state.refund) return state.refund
  const slot = slotRef(state.userId, state.masterContentId)
  const usage = (await tx.get(slot)).data()
  if (usage?.attemptId !== ref.id || usage.used !== 1 || usage.generation !== state.generation) conflict()
  const receipt = { attemptId: ref.id, reason, approvedBy: uid, refundedAtMs: now }
  tx.update(ref, { status: 'refunded', refund: receipt })
  tx.update(slot, { generation: usage.generation + 1, used: 0, attemptId: null })
  return receipt
}

const SUMMARY_FIELDS = ['schemaVersion', 'contentType', 'userId', 'masterContentId', 'title', 'status', 'startedAtMs',
  'deadlineMs', 'submittedAtMs', 'timedOut', 'result', 'refund', 'nextIndex', 'questionCount']
const SUMMARY_RESULT = ['correct', 'total', 'band', 'task1Words', 'task2Words', 'answered']
const ofExam = exam => d => d.get('schemaVersion') === 3 && d.get('contentType') === exam.type
function summary(d, now) {
  // Speaking has no deadline of its own: each question has one.
  const { masterContentId, title = '', status, startedAtMs, deadlineMs = null, submittedAtMs = null, timedOut = false, result, nextIndex, questionCount } = d.data()
  return {
    attemptId: d.id, masterId: masterContentId, title, startedAtMs, deadlineMs, submittedAtMs, timedOut,
    // How far a Speaking has got: it is answered one question at a time.
    ...(questionCount && { progress: { done: nextIndex, total: questionCount } }),
    // Nobody has reopened this attempt since its time ran out.
    status: status === 'active' && deadlineMs !== null && now >= deadlineMs ? 'expired' : status,
    result: result ? Object.fromEntries(SUMMARY_RESULT.filter(key => result[key] !== undefined).map(key => [key, result[key]])) : null
  }
}

// Manager view for support and technical refunds. Scores and times only: never
// answers, notes or exam text.
// The newest attempts of one module. Every module shares the collection, so read
// on until this one has enough; a query that filters and sorts would need its own index.
const MANAGER_LIMIT = 200, MANAGER_PAGES = 15
async function recentAttempts(exam) {
  const newest = db.collection('selfStudyAttempts').orderBy('startedAtMs', 'desc').select(...SUMMARY_FIELDS).limit(MANAGER_LIMIT)
  const docs = []
  let last = null
  for (let page = 0; page < MANAGER_PAGES; page++) {
    const rows = await (last ? newest.startAfter(last) : newest).get()
    docs.push(...rows.docs.filter(ofExam(exam)))
    if (docs.length > MANAGER_LIMIT) break
    if (rows.size < MANAGER_LIMIT) return { docs, limited: false }
    last = rows.docs.at(-1)
  }
  return { docs: docs.slice(0, MANAGER_LIMIT), limited: true }
}

async function listForManager(exam, uid, now) {
  if (!validManager((await db.collection('users').doc(uid).get()).data())) denied()
  const { docs, limited } = await recentAttempts(exam)
  const ids = [...new Set(docs.map(d => d.get('userId')))]
  const users = ids.length
    ? await db.getAll(...ids.map(id => db.collection('users').doc(id)), { fieldMask: ['name', 'fullName', 'email'] }) : []
  const people = new Map(users.map(user => [user.id, user.data() || {}]))
  return {
    limited,
    attempts: docs.map(d => {
      const person = people.get(d.get('userId')) || {}, refund = d.get('refund')
      return {
        ...summary(d, now),
        learner: { uid: d.get('userId'), name: String(person.name || person.fullName || ''), email: String(person.email || '') },
        refund: refund ? { reason: refund.reason, refundedAtMs: refund.refundedAtMs } : null
      }
    })
  }
}

// Read-only overview. It never opens, closes or debits an attempt, and never
// returns answers, drafts or exam text.
async function list(exam, uid, now) {
  if (!validIndividual((await db.collection('users').doc(uid).get()).data())) denied()
  const [rows, pilotSnap, grants] = await Promise.all([
    db.collection('selfStudyAttempts').where('userId', '==', uid).where('contentType', '==', exam.type)
      .select(...SUMMARY_FIELDS).limit(300).get(),
    db.doc(`selfStudySettings/${exam.type}Pilot`).get(),
    db.collection('selfStudyEntitlements').where('userId', '==', uid).limit(201).get()
  ])
  const attempts = rows.docs.filter(ofExam(exam)).map(d => summary(d, now)).sort((a, b) => b.startedAtMs - a.startedAtMs)

  const pilot = pilotSnap.data()
  const masterIds = pilot?.enabled === true && Array.isArray(pilot.masterIds) ? pilot.masterIds.slice(0, 35) : []
  const active = grants.docs.filter(d => d.get('source') === 'admin_grant' && entitlementActive(d.data()))
  if (!masterIds.length || !active.length) return { available: [], attempts }
  const [packages, masters, slots] = await Promise.all([
    db.getAll(...active.map(d => db.collection('selfStudyPackages').doc(d.get('packageId')))),
    db.getAll(...masterIds.map(id => db.collection('masterContent').doc(id))),
    db.getAll(...masterIds.map(id => slotRef(uid, id)))
  ])
  const available = []
  masters.forEach((master, index) => {
    if (slots[index].data()?.used === 1) return
    const position = active.findIndex((grant, i) => pilotExamAllowed(exam.type,
      { uid, packageId: packages[i].id, masterId: master.id }, packages[i].data(), grant.data(), master.data()))
    if (position < 0) return
    const { content } = master.data()
    const durationMs = examDurationMs(exam, content)
    if (durationMs) available.push({ masterId: master.id, packageId: packages[position].id, title: content.title || '', durationMs })
  })
  return { available, attempts }
}

const createExamHandler = type => { const exam = EXAMS[type]; return async request => {
  // Capture once. A transaction retry must never extend an exam clock.
  const now = Date.now()
  const uid = request.auth?.uid
  if (!uid) fail('unauthenticated', 'Please sign in.')
  const data = request.data
  if (!isMap(data) || !['prepare', 'start', 'resume', 'takeover', 'save', 'submit', 'refund', 'list', 'attempts'].includes(data.action)) invalid()
  if (data.action === 'list') return { ...await list(exam, uid, now), serverNowMs: Date.now() }
  if (data.action === 'attempts') return { ...await listForManager(exam, uid, now), serverNowMs: Date.now() }
  const run = () => db.runTransaction(async tx => {
    const profile = (await tx.get(db.collection('users').doc(uid))).data()
    if (data.action === 'refund') {
      if (!validManager(profile)) denied()
      return refund(tx, exam, uid, data, now)
    }
    if (!validIndividual(profile)) denied()
    if (data.action !== 'prepare' && !validWriterId(data.writerId)) invalid()
    if (data.action === 'prepare' || data.action === 'start') return open(tx, exam, uid, request, now)
    const ref = attemptRef(idOf(data.attemptId))
    return continueAttempt(tx, exam, uid, ref, (await tx.get(ref)).data(), data, now)
  })
  let response = await run()
  if (response.settleUntil) {
    await new Promise(resolve => setTimeout(resolve, Math.max(0, response.settleUntil - Date.now()) + 10))
    response = await run()
    if (response.settleUntil) conflict()
  }
  if (data.action === 'save') response.saved = response.status === 'active'
  return { ...response, serverNowMs: Date.now() }
} }

exports.createExamHandler = createExamHandler
exports.validWriterId = validWriterId
exports.createSelfStudyExam = type => onCall({ invoker: 'public', maxInstances: 10 }, createExamHandler(type))
