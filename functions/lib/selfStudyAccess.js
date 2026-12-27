'use strict'

const { createHash } = require('node:crypto')
const { HttpsError } = require('firebase-functions/v2/https')
const { getFirestore, Timestamp } = require('firebase-admin/firestore')
const { validateReadingChoices, validateReadingLayout } = require('./selfStudyContent')
const INDIVIDUAL_ID = '__individual__'

function fail(code, message) { throw new HttpsError(code, message) }
function idOf(value, name = 'ID') {
  if (typeof value !== 'string') fail('invalid-argument', `${name} must be a string.`)
  const clean = value.trim()
  if (!clean || clean.length > 160 || clean.includes('/') || clean === '.' || clean === '..') fail('invalid-argument', `Invalid ${name}.`)
  return clean
}
function validIndividual(profile) {
  return profile?.role === 'student' && profile?.accountType === 'individual' &&
    profile?.schoolId === INDIVIDUAL_ID && profile?.status === 'approved' && profile?.deleted !== true &&
    profile.archived !== true && profile.permanentDeleteInProgress !== true
}
function validManager(profile) {
  return profile?.role === 'selfStudyManager' && profile?.accountType === 'platform' &&
    profile?.scope === 'selfStudy' && profile?.schoolId === '__platform__' &&
    profile?.status === 'approved' && profile?.deleted !== true &&
    profile.archived !== true && profile.permanentDeleteInProgress !== true
}
function entitlementId(uid, packageId) {
  const hashed = createHash('sha256').update(`${uid}|${packageId}`).digest('hex').slice(0, 48)
  return `se_${hashed}`
}
function entitlementActive(e, now = Date.now()) {
  if (!e || e.status !== 'active' || !['admin_grant', 'purchase'].includes(e.source)) return false
  if (e.revokedAt != null) return false
  if (e.expiresAt == null) return true
  return e.expiresAt instanceof Timestamp && e.expiresAt.toMillis() > now
}

// The master library stores independent copies as drafts. Publication happens
// through a package or sample selection, not a change to the master status.
function eligibleMaster(master) {
  return master?.schemaVersion === 1 && master.status === 'draft'
}

// One rule for both the start transaction and the learner's exam list.
function pilotReadingAllowed({ uid, packageId, masterId }, p, e, m) {
  return p?.schemaVersion === 1 && p.status === 'active' && p.accessType === 'free' && p.priceMinor === 0 &&
    Array.isArray(p.contentIds) && p.contentIds.includes(masterId) &&
    e?.schemaVersion === 1 && e.userId === uid && e.packageId === packageId &&
    e.source === 'admin_grant' && entitlementActive(e) &&
    eligibleMaster(m) && m.contentType === 'reading' && !m.linkedFromMasterMockId &&
    m.sourceType === 'institution' && m.sourceCollection === 'readings' &&
    Array.isArray(m.content?.questions) && m.content.questions.length > 0
}

// Internal only. B3 must call this inside the start transaction, before writes.
// Catalog visibility and free samples alone do not grant a pilot seat.
async function requirePilotReading(tx, request) {
  const uid = request.auth?.uid
  if (!uid) fail('unauthenticated', 'Please sign in.')
  const packageId = idOf(request.data?.packageId, 'package ID')
  const masterId = idOf(request.data?.masterId, 'master content ID')
  const db = getFirestore()
  const [user, pkg, grant, master] = await tx.getAll(
    db.collection('users').doc(uid),
    db.collection('selfStudyPackages').doc(packageId),
    db.collection('selfStudyEntitlements').doc(entitlementId(uid, packageId)),
    db.collection('masterContent').doc(masterId)
  )
  const m = master.data()
  if (!validIndividual(user.data()) ||
      !pilotReadingAllowed({ uid, packageId, masterId }, pkg.data(), grant.data(), m)) {
    fail('permission-denied', 'This Reading is not available for this account.')
  }
  validateReadingChoices(m.content)
  validateReadingLayout(m.content)
  // Server-only source, including answer keys. Never return it to a client.
  return { uid, packageId, masterId, source: { ...m.content, id: masterId } }
}

module.exports = {
  INDIVIDUAL_ID, idOf, validIndividual, validManager, entitlementId, entitlementActive,
  eligibleMaster, pilotReadingAllowed, requirePilotReading
}
