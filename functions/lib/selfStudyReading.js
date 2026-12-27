'use strict'

// Independent Reading pilot. All three collections are server-only. School
// assignments, legacy practice endpoints and institutional grading stay separate.
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { getFirestore } = require('firebase-admin/firestore')
const { idOf, validIndividual, validManager, entitlementActive, pilotReadingAllowed, requirePilotReading } = require('./selfStudyAccess')
const { publicReading, gradeIndividualReading, readingDurationMs } = require('./selfStudyContent')

const db = getFirestore()
const SETTLE_MS = 2500
const hash = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
const slotRef = (uid, masterId) => db.doc('selfStudyReadingSlots/' + hash(uid, masterId))
const attemptRef = id => db.collection('selfStudyAttempts').doc(id)
const sourceRef = id => db.collection('selfStudyReadingSources').doc(id)
const fail = (code, message) => { throw new HttpsError(code, message) }
const denied = () => fail('permission-denied', 'Reading is unavailable for this account.')
const conflict = () => fail('failed-precondition', 'Refresh this attempt before continuing.')
const invalid = () => fail('invalid-argument', 'Invalid Reading request.')
const isMap = value => value && typeof value === 'object' && !Array.isArray(value)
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
async function open(tx, uid, request, now) {
  const data = request.data
  const masterId = idOf(data.masterId)
  const slot = slotRef(uid, masterId)
  const usage = (await tx.get(slot)).data() || { generation: 0, used: 0 }
  if (data.action === 'start' && data.generation !== usage.generation) conflict()
  if (usage.used === 1) {
    const ref = attemptRef(usage.attemptId)
    const state = (await tx.get(ref)).data()
    if (state?.masterContentId !== masterId) conflict()
    return continueAttempt(tx, uid, ref, state, data, now)
  }
  if (usage.used !== 0) conflict()
  const pilot = (await tx.get(db.doc('selfStudySettings/readingPilot'))).data()
  if (pilot?.enabled !== true || !Array.isArray(pilot.masterIds) || !pilot.masterIds.includes(masterId)) {
    fail('failed-precondition', 'New Reading starts are paused.')
  }
  const { packageId, source } = await requirePilotReading(tx, request)
  const durationMs = readingDurationMs(source)
  if (!durationMs || Buffer.byteLength(JSON.stringify(source)) > 800000) {
    fail('failed-precondition', 'Invalid Reading duration or size.')
  }
  const visible = publicReading(source)
  const generation = usage.generation
  if (data.action === 'prepare') {
    return { status: 'ready', masterId, generation, durationMs, title: visible.title || '' }
  }
  const ref = attemptRef('reading_' + hash(uid, masterId, generation))
  const state = {
    schemaVersion: 3, userId: uid, masterContentId: masterId, contentType: 'reading',
    title: visible.title || '', packageId, generation, status: 'active', startedAtMs: now, deadlineMs: now + durationMs,
    writerId: data.writerId, writerEpoch: 1, revision: 0, draft: emptyDraft()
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
async function closedView(tx, uid, ref, state, data) {
  if (state.status !== 'submitted') return view(ref, state, data)
  const pinned = (await tx.get(sourceRef(ref.id))).data()
  if (pinned?.userId !== uid || !pinned.source) conflict()
  return { ...view(ref, state, data), source: pinned.source }
}

async function continueAttempt(tx, uid, ref, state, data, now) {
  if (state?.userId !== uid || state.schemaVersion !== 3 || state.contentType !== 'reading') denied()
  if (state.status !== 'active') return closedView(tx, uid, ref, state, data)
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
    const result = gradeIndividualReading(pinned.source, state.draft.answers)
    const patch = { status: 'submitted', timedOut: expired, submittedAtMs: now, result }
    tx.update(ref, patch)
    return { ...view(ref, { ...state, ...patch }, data), source: pinned.source }
  }
  if (action === 'takeover' && state.writerId !== data.writerId) {
    // The epoch alone settles who writes. The other tab may keep saving while
    // the learner confirms, so return its latest draft instead of rejecting.
    if (data.confirm !== true || data.writerEpoch !== state.writerEpoch) conflict()
    const patch = { writerId: data.writerId, writerEpoch: state.writerEpoch + 1 }
    tx.update(ref, patch)
    state = { ...state, ...patch }
  }
  return { ...view(ref, state, data), source: publicReading(pinned.source) }
}

async function refund(tx, uid, data, now) {
  const reason = typeof data.reason === 'string' ? data.reason.trim() : ''
  if (!reason || reason.length > 500) invalid()
  const ref = attemptRef(idOf(data.attemptId))
  const state = (await tx.get(ref)).data()
  if (state?.schemaVersion !== 3 || state.contentType !== 'reading') denied()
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
  'deadlineMs', 'submittedAtMs', 'timedOut', 'result', 'refund']
const isReading = d => d.get('schemaVersion') === 3 && d.get('contentType') === 'reading'
function summary(d, now) {
  const { masterContentId, title = '', status, startedAtMs, deadlineMs, submittedAtMs = null, timedOut = false, result } = d.data()
  return {
    attemptId: d.id, masterId: masterContentId, title, startedAtMs, deadlineMs, submittedAtMs, timedOut,
    // Nobody has reopened this attempt since its time ran out.
    status: status === 'active' && now >= deadlineMs ? 'expired' : status,
    result: result ? { correct: result.correct, total: result.total, band: result.band } : null
  }
}

// Manager view for support and technical refunds. Scores and times only: never
// answers, notes or exam text.
const MANAGER_LIMIT = 200
async function listForManager(uid, now) {
  if (!validManager((await db.collection('users').doc(uid).get()).data())) denied()
  const rows = await db.collection('selfStudyAttempts').orderBy('startedAtMs', 'desc')
    .select(...SUMMARY_FIELDS).limit(MANAGER_LIMIT).get()
  const docs = rows.docs.filter(isReading)
  const ids = [...new Set(docs.map(d => d.get('userId')))]
  const users = ids.length
    ? await db.getAll(...ids.map(id => db.collection('users').doc(id)), { fieldMask: ['name', 'fullName', 'email'] }) : []
  const people = new Map(users.map(user => [user.id, user.data() || {}]))
  return {
    limited: rows.size === MANAGER_LIMIT,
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
async function list(uid, now) {
  if (!validIndividual((await db.collection('users').doc(uid).get()).data())) denied()
  const [rows, pilotSnap, grants] = await Promise.all([
    db.collection('selfStudyAttempts').where('userId', '==', uid)
      .select(...SUMMARY_FIELDS).limit(300).get(),
    db.doc('selfStudySettings/readingPilot').get(),
    db.collection('selfStudyEntitlements').where('userId', '==', uid).limit(201).get()
  ])
  const attempts = rows.docs.filter(isReading).map(d => summary(d, now)).sort((a, b) => b.startedAtMs - a.startedAtMs)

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
    const position = active.findIndex((grant, i) => pilotReadingAllowed(
      { uid, packageId: packages[i].id, masterId: master.id }, packages[i].data(), grant.data(), master.data()))
    if (position < 0) return
    const { content } = master.data()
    const durationMs = readingDurationMs(content)
    if (durationMs) available.push({ masterId: master.id, packageId: packages[position].id, title: content.title || '', durationMs })
  })
  return { available, attempts }
}

exports.selfStudyReading = onCall({ invoker: 'public', maxInstances: 10 }, async request => {
  // Capture once. A transaction retry must never extend an exam clock.
  const now = Date.now()
  const uid = request.auth?.uid
  if (!uid) fail('unauthenticated', 'Please sign in.')
  const data = request.data
  if (!isMap(data) || !['prepare', 'start', 'resume', 'takeover', 'save', 'submit', 'refund', 'list', 'attempts'].includes(data.action)) invalid()
  if (data.action === 'list') return { ...await list(uid, now), serverNowMs: Date.now() }
  if (data.action === 'attempts') return { ...await listForManager(uid, now), serverNowMs: Date.now() }
  const run = () => db.runTransaction(async tx => {
    const profile = (await tx.get(db.collection('users').doc(uid))).data()
    if (data.action === 'refund') {
      if (!validManager(profile)) denied()
      return refund(tx, uid, data, now)
    }
    if (!validIndividual(profile)) denied()
    if (data.action !== 'prepare' && (typeof data.writerId !== 'string' || !/^[a-zA-Z0-9_-]{16,128}$/.test(data.writerId))) invalid()
    if (data.action === 'prepare' || data.action === 'start') return open(tx, uid, request, now)
    const ref = attemptRef(idOf(data.attemptId))
    return continueAttempt(tx, uid, ref, (await tx.get(ref)).data(), data, now)
  })
  let response = await run()
  if (response.settleUntil) {
    await new Promise(resolve => setTimeout(resolve, Math.max(0, response.settleUntil - Date.now()) + 10))
    response = await run()
    if (response.settleUntil) conflict()
  }
  if (data.action === 'save') response.saved = response.status === 'active'
  return { ...response, serverNowMs: Date.now() }
})
