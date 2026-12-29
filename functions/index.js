'use strict'

const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { defineSecret } = require('firebase-functions/params')
const { createHash, randomBytes } = require('crypto')
const { onDocumentWritten } = require('firebase-functions/v2/firestore')
const { initializeApp } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore, FieldValue } = require('firebase-admin/firestore')
const { getStorage } = require('firebase-admin/storage')

const {
  sanitizeReading,
  sanitizeListening,
  sanitizeVocabulary,
  gradeReading,
  gradeListening,
  gradeVocabulary,
  gradeMock,
  getMockEnabledSections,
  getMockWritingMode
} = require('./lib/grading')

initializeApp()
const db = getFirestore()
const adminAuth = getAuth()

// G1: institutional authority admission gate (local candidate only).
const { withG1AuthorityLease } = require('./lib/p0bG1AuthorityLease')

// P8-B5: read-only, attempt-scoped student AI results for My Results cards.
const { prepareAiWritingEvaluation: prepareStudentWritingHistoryAi,
  validAiWritingReport: validStudentWritingHistoryAi } = require('./lib/aiWritingGrading')
const { createStudentWritingHistoryAiService } = require('./lib/studentWritingHistoryAi')
const studentWritingHistoryAi = createStudentWritingHistoryAiService({
  db, prepareAiWritingEvaluation: prepareStudentWritingHistoryAi,
  validAiWritingReport: validStudentWritingHistoryAi
})

// Stage 17D: school / institution status enforcement. Existing data keeps the
// historical `maxima` fallback, but student and teacher product flows now require
// an existing ACTIVE school record. Platform admins remain able to manage and
// reactivate schools even if a school is currently inactive.
const SCHOOL_SCHEMA_VERSION = 1
const SCHOOL_SEAT_SCHEMA_VERSION = 1
const SCHOOL_BRANDING_SCHEMA_VERSION = 1
const DEFAULT_SCHOOL_ID = 'maxima'
const INDIVIDUAL_SCHOOL_ID = '__individual__'
const PLATFORM_SCHOOL_ID = '__platform__'
const SELF_STUDY_MANAGER_ROLE = 'selfStudyManager'
const SELF_STUDY_SCOPE = 'selfStudy'
const SCHOOL_STATUSES = new Set(['active', 'inactive'])
const SCHOOL_LOGIN_PREFERENCES = new Set(['both', 'email', 'username'])
const DEFAULT_SCHOOL_PRIMARY_COLOR = '#7c3aed'
const DEFAULT_SCHOOL_ACCENT_COLOR = '#f97316'
const SCHOOL_SEAT_LOCK_TTL_MS = 60000
const SCHOOL_SEAT_LOCK_RETRY_MS = 150
const SCHOOL_SEAT_LOCK_MAX_ATTEMPTS = 60
const MANAGED_CLASS_SCHEMA_VERSION = 1
const MANAGED_CLASS_COLORS = new Set([
  'purple',
  'blue',
  'green',
  'amber',
  'rose',
  'cyan',
  'indigo',
  'fuchsia'
])

// Stage 18.1: permanent school deletion is an explicit cascade. The school must
// first be inactive. The platform default school is never eligible. Every known
// school-bound Firestore collection is removed, managed Firebase Auth accounts
// are deleted, user-scoped mock resource access is cleaned, and known Storage
// objects are removed. Deactivate remains the non-destructive alternative.
const SCHOOL_CASCADE_COLLECTIONS = [
  'speakingTasks', 'speakingAttempts', 'speakingAiUsage', 'speakingAttemptUsage', 'speakingAttemptControls',
  'classes',
  'readings',
  'listenings',
  'vocabularyTests',
  'writingHomeworks',
  'mockTests',
  'studentAccess',
  'studentReadings',
  'studentListenings',
  'studentVocabularyTests',
  'readingSubmissions',
  'listeningSubmissions',
  'vocabularySubmissions',
  'writingSubmissions',
  'mockSubmissions',
  'vocabularyDrafts',
  'mockDrafts',
  'scores',
  'submissionAttemptControls',
  'submissionAttemptHistory',
  'submissionAttemptRestarts',
  // P5A-1: AI pilot settings, access and adjustment audit cascade with school removal.
  'aiWritingSchoolSettings',
  'aiWritingStudentAccess',
  'aiWritingCreditOperations',
  'aiWritingEvaluations',
  'aiWritingMonthlyUsage',
  'aiWritingSponsoredPolicies',
  'messages',
  'materials',
  'schoolSeatLocks',
  'managedUsernames'
]

const SCHOOL_STORAGE_PATH_COLLECTIONS = [
  'speakingAttempts',
  'listenings',
  'materials'
]

const USER_STORAGE_PREFIXES = [
  'materials',
  'listening-audios',
  'listening-map-images'
]

const MOCK_RESOURCE_ACCESS_SUBCOLLECTIONS = [
  'readings',
  'listenings',
  'vocabularyTests',
  'writingHomeworks',
  'mockTests'
]

const { stripInstitutionalListeningUrls } = require('./lib/p0bInstitutionalListeningProjection')

const STORAGE_BUCKET_NAME = 'maxima-tracker.firebasestorage.app'

const OBJECTIVE_CONFIG = {
  reading: {
    contentType: 'reading',
    sourceCollection: 'readings',
    publicCollection: 'studentReadings',
    submissionCollection: 'readingSubmissions',
    parentField: 'readingId',
    sanitizer: sanitizeReading
  },
  listening: {
    contentType: 'listening',
    sourceCollection: 'listenings',
    publicCollection: 'studentListenings',
    submissionCollection: 'listeningSubmissions',
    parentField: 'listeningId',
    sanitizer: stripInstitutionalListeningUrls
  },
  vocabulary: {
    contentType: 'vocabulary',
    sourceCollection: 'vocabularyTests',
    publicCollection: 'studentVocabularyTests',
    submissionCollection: 'vocabularySubmissions',
    parentField: 'vocabularyTestId',
    sanitizer: sanitizeVocabulary
  }
}

const ACCESS_CONTENT_CONFIG = {
  reading: OBJECTIVE_CONFIG.reading,
  listening: OBJECTIVE_CONFIG.listening,
  vocabulary: OBJECTIVE_CONFIG.vocabulary,
  writing: {
    contentType: 'writing',
    sourceCollection: 'writingHomeworks'
  },
  mock: {
    contentType: 'mock',
    sourceCollection: 'mockTests'
  }
}

// Stage 16L-1: submission-attempt foundation. Existing submission collections
// remain the current/latest head documents; immutable prior attempts live in
// submissionAttemptHistory and reopen permissions live in submissionAttemptControls.
const SUBMISSION_CONTENT_CONFIG = {
  reading: {
    contentType: 'reading',
    sourceCollection: 'readings',
    submissionCollection: 'readingSubmissions',
    parentFields: ['readingId']
  },
  listening: {
    contentType: 'listening',
    sourceCollection: 'listenings',
    submissionCollection: 'listeningSubmissions',
    parentFields: ['listeningId']
  },
  vocabulary: {
    contentType: 'vocabulary',
    sourceCollection: 'vocabularyTests',
    submissionCollection: 'vocabularySubmissions',
    parentFields: ['vocabularyTestId', 'vocabularyId', 'testId', 'homeworkId']
  },
  writing: {
    contentType: 'writing',
    sourceCollection: 'writingHomeworks',
    submissionCollection: 'writingSubmissions',
    parentFields: ['writingId']
  },
  mock: {
    contentType: 'mock',
    sourceCollection: 'mockTests',
    submissionCollection: 'mockSubmissions',
    parentFields: ['mockTestId']
  }
}

const ATTEMPT_SCHEMA_VERSION = 1
const ATTEMPT_CONTROL_COLLECTION = 'submissionAttemptControls'
const ATTEMPT_HISTORY_COLLECTION = 'submissionAttemptHistory'
const ATTEMPT_MODES = new Set(['reopen_answers', 'start_fresh'])

function asString(value) {
  return value === undefined || value === null ? '' : value.toString()
}

function uniqueStrings(values) {
  return Array.from(new Set(
    (values || [])
      .filter(value => value !== undefined && value !== null)
      .map(value => value.toString().trim())
      .filter(Boolean)
  ))
}

function schoolIdOf(data) {
  return data?.schoolId || DEFAULT_SCHOOL_ID
}

function accountTypeOf(data) {
  const explicit = typeof data?.accountType === 'string'
    ? data.accountType.trim().toLowerCase()
    : ''

  if (
    explicit === 'platform' ||
    data?.role === SELF_STUDY_MANAGER_ROLE ||
    data?.schoolId === PLATFORM_SCHOOL_ID
  ) {
    return 'platform'
  }

  if (explicit === 'individual' || data?.schoolId === INDIVIDUAL_SCHOOL_ID) {
    return 'individual'
  }

  return 'institution'
}

function isIndividualAccount(data) {
  return accountTypeOf(data) === 'individual'
}

function isSelfStudyManagerProfile(data) {
  return accountTypeOf(data) === 'platform' &&
    data?.role === SELF_STUDY_MANAGER_ROLE &&
    data?.scope === SELF_STUDY_SCOPE &&
    schoolIdOf(data) === PLATFORM_SCHOOL_ID
}

async function requireActiveSchoolForProfile(profile) {
  const schoolId = schoolIdOf(profile)
  const schoolSnap = await db.doc(`schools/${schoolId}`).get()
  const school = schoolSnap.exists ? (schoolSnap.data() || {}) : null

  if (!school || school.status !== 'active') {
    throw new HttpsError(
      'permission-denied',
      'Your school is not active. Please contact the platform administrator.'
    )
  }

  return { schoolId, school }
}

function teacherIdsOf(data) {
  const explicit = Array.isArray(data?.teacherIds) ? data.teacherIds : []
  if (explicit.length) return uniqueStrings(explicit)
  return uniqueStrings([data?.teacherId, data?.createdBy])
}

const STUDENT_ACCESS_SCHEMA_VERSION = 1
const REVIEW_POLICIES = new Set(['immediate', 'teacher_release', 'scheduled', 'never'])

function studentAccessId(uid, contentType, contentId) {
  return `${uid}_${contentType}_${contentId}`
}

function reviewPolicyOf(data) {
  const value = typeof data?.reviewPolicy === 'string'
    ? data.reviewPolicy.trim()
    : ''
  return REVIEW_POLICIES.has(value) ? value : 'immediate'
}

function studentAccessPayload(contentType, sourceCollection, contentId, source, uid) {
  const teacherIds = teacherIdsOf(source)

  return {
    uid,
    schoolId: schoolIdOf(source),
    contentType,
    contentId,
    sourceCollection,
    accessType: 'assignment',
    status: source?.archived === true ? 'inactive' : 'active',
    assignedBy: teacherIds[0] || '',
    reviewPolicy: reviewPolicyOf(source),
    reviewReleaseAt: source?.reviewReleaseAt ?? null,
    dueAt: source?.dueAt ?? source?.dueDate ?? null,
    schemaVersion: STUDENT_ACCESS_SCHEMA_VERSION,
    updatedAt: FieldValue.serverTimestamp()
  }
}

async function cleanupStudentAccessForDeletedContent({
  contentType,
  sourceCollection,
  contentId
}) {
  if (!contentId) return 0

  const snap = await db.collection('studentAccess')
    .where('contentId', '==', contentId)
    .get()

  const operations = snap.docs
    .map(docSnap => ({ docSnap, access: docSnap.data() || {} }))
    .filter(({ access }) =>
      (access.accessType === 'assignment' || access.accessType === 'unassigned_archive') &&
      access.contentType === contentType &&
      access.sourceCollection === sourceCollection
    )
    .map(({ docSnap }) => ({ type: 'delete', ref: docSnap.ref }))

  await commitAccessOperations(operations)
  return operations.length
}

async function cleanupStudentAccessOnSourceDelete(event, contentType, sourceCollection) {
  const id = event.params?.id
  const after = event.data?.after

  if (!id || after?.exists) return

  await cleanupStudentAccessForDeletedContent({
    contentType,
    sourceCollection,
    contentId: id
  })
  // P5B-3A: school-sponsored selections must not outlive their source.
  const policyRef = db.doc(`aiWritingSponsoredPolicies/${contentType}_${id}`)
  const policySnap = await policyRef.get()
  if (policySnap.exists && policySnap.data()?.contentType === contentType &&
      policySnap.data()?.contentId === id &&
      policySnap.data()?.sourceCollection === sourceCollection) {
    await policyRef.delete()
  }
}

function toPlain(value) {
  if (value === null || value === undefined) return value
  if (Array.isArray(value)) return value.map(toPlain)
  if (value instanceof Date) return value.toISOString()
  if (typeof value?.toDate === 'function') return value.toDate().toISOString()
  if (typeof value !== 'object') return value

  const output = {}
  for (const [key, item] of Object.entries(value)) {
    output[key] = toPlain(item)
  }
  return output
}

function assertJsonSize(value, label, maxBytes) {
  let json = ''
  try {
    json = JSON.stringify(value)
  } catch {
    throw new HttpsError('invalid-argument', `${label} could not be serialized.`)
  }

  if (json === undefined || Buffer.byteLength(json, 'utf8') > maxBytes) {
    throw new HttpsError('invalid-argument', `${label} is too large.`)
  }
}

function assertSmallPlainObject(value, label, maxBytes = 500000) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpsError('invalid-argument', `${label} must be an object.`)
  }

  assertJsonSize(value, label, maxBytes)
}

function safePlainObject(value, label, maxBytes = 50000) {
  if (value === undefined || value === null) return {}
  assertSmallPlainObject(value, label, maxBytes)
  return value
}

function safeJsonArray(value, label, maxItems = 500, maxBytes = 150000) {
  if (!Array.isArray(value)) return []
  const output = value.slice(0, maxItems)
  assertJsonSize(output, label, maxBytes)
  return output
}

function assertDocumentId(value, label = 'Homework ID') {
  if (typeof value !== 'string') {
    throw new HttpsError('invalid-argument', `${label} is required.`)
  }

  const id = value.trim()
  if (!id || id.includes('/') || Buffer.byteLength(id, 'utf8') > 1500) {
    throw new HttpsError('invalid-argument', `Invalid ${label.toLowerCase()}.`)
  }

  return id
}

function objectiveConfigFor(type) {
  if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(OBJECTIVE_CONFIG, type)) {
    throw new HttpsError('invalid-argument', 'Unsupported review type.')
  }
  return OBJECTIVE_CONFIG[type]
}

function safeString(value, maxLength = 5000) {
  return asString(value).slice(0, maxLength)
}

function safeStringArray(value, maxItems = 300, maxLength = 250) {
  if (!Array.isArray(value)) return []
  return value
    .slice(0, maxItems)
    .map(item => safeString(item, maxLength))
    .filter(Boolean)
}

async function requireStudent(request) {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Please sign in again.')
  }

  const uid = request.auth.uid
  const userSnap = await db.doc(`users/${uid}`).get()
  if (!userSnap.exists) {
    throw new HttpsError('permission-denied', 'Student profile was not found.')
  }

  const profile = userSnap.data() || {}
  if (profile.role !== 'student' || profile.status !== 'approved' ||
      profile.deleted === true || profile.archived === true ||
      profile.permanentDeleteInProgress === true) {
    throw new HttpsError('permission-denied', 'This account cannot submit student work.')
  }

  if (isIndividualAccount(profile)) {
    throw new HttpsError(
      'permission-denied',
      'Self-study accounts cannot submit institution assignments.'
    )
  }

  const activeSchool = await requireActiveSchoolForProfile(profile)

  return {
    uid,
    email: request.auth.token?.email || profile.email || '',
    profile,
    schoolId: activeSchool.schoolId
  }
}

function accessContentConfigFor(type) {
  const key = typeof type === 'string' ? type.trim() : ''
  const config = ACCESS_CONTENT_CONFIG[key]
  if (!config) {
    throw new HttpsError('invalid-argument', 'Unsupported content type.')
  }
  return {
    contentType: config.contentType,
    sourceCollection: config.sourceCollection
  }
}

function submissionContentConfigFor(type) {
  const key = typeof type === 'string' ? type.trim() : ''
  const config = SUBMISSION_CONTENT_CONFIG[key]
  if (!config) {
    throw new HttpsError('invalid-argument', 'Unsupported submission content type.')
  }
  return config
}

function assertAttemptMode(value) {
  const mode = typeof value === 'string' ? value.trim() : ''
  if (!ATTEMPT_MODES.has(mode)) {
    throw new HttpsError('invalid-argument', 'Attempt mode must be reopen_answers or start_fresh.')
  }
  return mode
}

function attemptNumberOf(data) {
  const value = Number(data?.attemptNumber)
  return Number.isInteger(value) && value >= 1 ? value : 1
}

function attemptControlId(uid, contentType, contentId) {
  return createHash('sha256')
    .update(`${uid}\u001f${contentType}\u001f${contentId}`, 'utf8')
    .digest('hex')
}

function attemptHistoryId(controlId, attemptNumber) {
  return `${controlId}_attempt_${attemptNumber}`
}

async function requireAssignmentManager(request) {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Please sign in again.')
  }

  const uid = request.auth.uid
  const userSnap = await db.doc(`users/${uid}`).get()
  if (!userSnap.exists) {
    throw new HttpsError('permission-denied', 'Staff profile was not found.')
  }

  const profile = userSnap.data() || {}
  const allowedRole = profile.role === 'teacher' || profile.role === 'admin'
  if (!allowedRole || profile.status !== 'approved' || profile.deleted === true ||
      profile.archived === true || profile.permanentDeleteInProgress === true) {
    throw new HttpsError('permission-denied', 'This account cannot manage assignments.')
  }

  // Teachers are bound to an institution and must stop product activity when
  // that institution is inactive. Platform admins intentionally bypass this
  // check so they can manage/reactivate inactive schools.
  if (profile.role === 'teacher') {
    await requireActiveSchoolForProfile(profile)
  }

  return { uid, profile }
}

async function requireAdmin(request) {
  const manager = await requireAssignmentManager(request)
  if (manager.profile.role !== 'admin') {
    throw new HttpsError('permission-denied', 'Admin access is required for this action.')
  }
  return manager
}

function normalizeSchoolId(value) {
  const schoolId = assertDocumentId(value, 'School ID').toLowerCase()
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(schoolId)) {
    throw new HttpsError(
      'invalid-argument',
      'School ID must be 2-63 characters and use only lowercase letters, numbers and hyphens.'
    )
  }
  return schoolId
}

function normalizeSchoolName(value) {
  const name = safeString(value, 120).trim()
  if (name.length < 2) {
    throw new HttpsError('invalid-argument', 'School name must be at least 2 characters.')
  }
  return name
}

function normalizeSchoolStatus(value) {
  const status = typeof value === 'string' ? value.trim().toLowerCase() : 'active'
  if (!SCHOOL_STATUSES.has(status)) {
    throw new HttpsError('invalid-argument', 'School status must be active or inactive.')
  }
  return status
}

function normalizeSchoolBrandColor(value, fallback, label) {
  const color = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!color) return fallback
  if (!/^#[0-9a-f]{6}$/.test(color)) {
    throw new HttpsError('invalid-argument', `${label} must be a 6-digit hex color such as #7c3aed.`)
  }
  return color
}

function storedSchoolBrandColor(value, fallback) {
  const color = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return /^#[0-9a-f]{6}$/.test(color) ? color : fallback
}

function normalizeSchoolLoginPreference(value, fallback = 'both') {
  const preference = typeof value === 'string' ? value.trim().toLowerCase() : fallback
  if (!SCHOOL_LOGIN_PREFERENCES.has(preference)) {
    throw new HttpsError('invalid-argument', 'Login preference must be both, email or username.')
  }
  return preference
}

function normalizeSchoolLogoPathInput(value, schoolId) {
  if (value === undefined) return { provided: false, value: null }
  if (value === null || value === '') return { provided: true, value: null }

  const logoPath = safeString(value, 300).trim()
  const prefix = `school-branding/${schoolId}/`
  if (!logoPath.startsWith(prefix) || !/^school-branding\/[a-z0-9-]+\/logo\.(png|jpg|jpeg|webp)$/.test(logoPath)) {
    throw new HttpsError('invalid-argument', 'School logo path is invalid.')
  }

  return { provided: true, value: logoPath }
}

function managedSchoolClientState(id, data, usage = { student: 0, teacher: 0 }) {
  const studentSeatLimit = managedSeatLimitFromStored(data?.studentSeatLimit)
  const teacherSeatLimit = managedSeatLimitFromStored(data?.teacherSeatLimit)
  const studentSeatsUsed = Number(usage?.student) || 0
  const teacherSeatsUsed = Number(usage?.teacher) || 0

  return {
    id,
    schoolId: id,
    name: typeof data?.name === 'string' ? data.name : '',
    status: normalizeSchoolStatus(data?.status || 'active'),
    schemaVersion: Number(data?.schemaVersion) || SCHOOL_SCHEMA_VERSION,
    seatSchemaVersion: Number(data?.seatSchemaVersion) || SCHOOL_SEAT_SCHEMA_VERSION,
    brandingSchemaVersion: Number(data?.brandingSchemaVersion) || SCHOOL_BRANDING_SCHEMA_VERSION,
    logoPath: typeof data?.logoPath === 'string' && data.logoPath.trim() ? data.logoPath.trim() : null,
    primaryColor: storedSchoolBrandColor(data?.primaryColor, DEFAULT_SCHOOL_PRIMARY_COLOR),
    accentColor: storedSchoolBrandColor(data?.accentColor, DEFAULT_SCHOOL_ACCENT_COLOR),
    loginPreference: SCHOOL_LOGIN_PREFERENCES.has(data?.loginPreference) ? data.loginPreference : 'both',
    studentSeatLimit,
    teacherSeatLimit,
    studentSeatsUsed,
    teacherSeatsUsed,
    studentSeatsRemaining: studentSeatLimit === null
      ? null
      : Math.max(0, studentSeatLimit - studentSeatsUsed),
    teacherSeatsRemaining: teacherSeatLimit === null
      ? null
      : Math.max(0, teacherSeatLimit - teacherSeatsUsed),
    studentSeatLimitExceeded: studentSeatLimit !== null && studentSeatsUsed > studentSeatLimit,
    teacherSeatLimitExceeded: teacherSeatLimit !== null && teacherSeatsUsed > teacherSeatLimit,
    deleteInProgress: data?.deleteInProgress === true,
    createdAt: toPlain(data?.createdAt || null),
    updatedAt: toPlain(data?.updatedAt || null)
  }
}

// Stage 19A: school metadata now includes live seat usage and license limits.
// Usage is derived from approved, non-archived managed accounts so archived,
// rejected and pending profiles never consume a seat.
exports.getManagedSchools = onCall({ invoker: 'public' }, async request => {
  await requireAdmin(request)

  const [schoolSnap, userSnap] = await Promise.all([
    db.collection('schools').get(),
    db.collection('users').get()
  ])
  const usageBySchool = managedSeatUsageMapFromUserDocs(userSnap.docs)

  const schools = schoolSnap.docs
    .map(docSnap => managedSchoolClientState(
      docSnap.id,
      docSnap.data() || {},
      usageBySchool.get(docSnap.id) || { student: 0, teacher: 0 }
    ))
    .sort((a, b) => a.name.localeCompare(b.name) || a.schoolId.localeCompare(b.schoolId))

  return {
    ok: true,
    schools,
    defaultSchoolId: DEFAULT_SCHOOL_ID
  }
})

// P3: login branding is intentionally public but strictly limited to non-sensitive
// institution identity fields. Seat usage, license limits and user data stay behind
// admin-only callables. Inactive/deleting schools are not exposed as usable brands.
exports.getPublicSchoolBranding = onCall({ invoker: 'public' }, async request => {
  const data = request.data || {}
  const schoolId = normalizeSchoolId(data.schoolId || DEFAULT_SCHOOL_ID)
  const schoolSnap = await db.doc(`schools/${schoolId}`).get()

  if (!schoolSnap.exists) {
    return { ok: true, found: false, schoolId }
  }

  const school = schoolSnap.data() || {}
  if (normalizeSchoolStatus(school.status || 'active') !== 'active' || school.deleteInProgress === true) {
    return { ok: true, found: false, schoolId }
  }

  return {
    ok: true,
    found: true,
    branding: {
      schoolId,
      name: typeof school.name === 'string' && school.name.trim() ? school.name.trim() : schoolId,
      logoPath: typeof school.logoPath === 'string' && school.logoPath.trim() ? school.logoPath.trim() : null,
      primaryColor: storedSchoolBrandColor(school.primaryColor, DEFAULT_SCHOOL_PRIMARY_COLOR),
      accentColor: storedSchoolBrandColor(school.accentColor, DEFAULT_SCHOOL_ACCENT_COLOR),
      loginPreference: SCHOOL_LOGIN_PREFERENCES.has(school.loginPreference) ? school.loginPreference : 'both'
    }
  }
})

// Stage 19A: seat limits are platform-admin metadata. Missing/null limits mean
// Unlimited for backward compatibility. A finite limit can never be saved below
// current live usage. Seat-changing operations and limit changes share the same
// short-lived server lock so concurrent admins cannot overbook a school.
exports.saveManagedSchool = onCall({ invoker: 'public' }, async request => {
  const admin = await requireAdmin(request)
  const data = request.data || {}
  const schoolId = normalizeSchoolId(data.schoolId)
  const name = normalizeSchoolName(data.name)
  const status = normalizeSchoolStatus(data.status)
  const studentSeatInput = normalizeManagedSeatLimitInput(data.studentSeatLimit, 'Student seat limit')
  const teacherSeatInput = normalizeManagedSeatLimitInput(data.teacherSeatLimit, 'Teacher seat limit')
  const logoPathInput = normalizeSchoolLogoPathInput(data.logoPath, schoolId)
  const schoolRef = db.doc(`schools/${schoolId}`)
  return withG1AuthorityLease({ db, FieldValue, HttpsError,
    schoolId: schoolId, actorUid: admin.uid, operation: 'saveManagedSchool'
  }, async () => {

  return withManagedSchoolSeatLock(schoolId, async () => {
    const currentSnap = await schoolRef.get()
    const current = currentSnap.exists ? (currentSnap.data() || {}) : null

    if (current?.deleteInProgress === true) {
      throw new HttpsError(
        'failed-precondition',
        'This school is being permanently deleted and can no longer be edited or reactivated.'
      )
    }

    const studentSeatLimit = studentSeatInput.provided
      ? studentSeatInput.value
      : managedSeatLimitFromStored(current?.studentSeatLimit)
    const teacherSeatLimit = teacherSeatInput.provided
      ? teacherSeatInput.value
      : managedSeatLimitFromStored(current?.teacherSeatLimit)
    const logoPath = logoPathInput.provided
      ? logoPathInput.value
      : (typeof current?.logoPath === 'string' && current.logoPath.trim() ? current.logoPath.trim() : null)
    const primaryColor = data.primaryColor !== undefined
      ? normalizeSchoolBrandColor(data.primaryColor, DEFAULT_SCHOOL_PRIMARY_COLOR, 'Primary color')
      : storedSchoolBrandColor(current?.primaryColor, DEFAULT_SCHOOL_PRIMARY_COLOR)
    const accentColor = data.accentColor !== undefined
      ? normalizeSchoolBrandColor(data.accentColor, DEFAULT_SCHOOL_ACCENT_COLOR, 'Accent color')
      : storedSchoolBrandColor(current?.accentColor, DEFAULT_SCHOOL_ACCENT_COLOR)
    const loginPreference = data.loginPreference !== undefined
      ? normalizeSchoolLoginPreference(data.loginPreference)
      : normalizeSchoolLoginPreference(current?.loginPreference || 'both')
    const usage = currentSnap.exists
      ? await getManagedSchoolSeatUsage(schoolId)
      : { student: 0, teacher: 0 }

    assertManagedSeatLimitCanCoverUsage('student', studentSeatLimit, usage.student)
    assertManagedSeatLimitCanCoverUsage('teacher', teacherSeatLimit, usage.teacher)

    const result = await db.runTransaction(async transaction => {
      const schoolSnap = await transaction.get(schoolRef)
      const existing = schoolSnap.exists ? (schoolSnap.data() || {}) : null

      if (existing?.deleteInProgress === true) {
        throw new HttpsError(
          'failed-precondition',
          'This school is being permanently deleted and can no longer be edited or reactivated.'
        )
      }

      const payload = {
        schoolId,
        name,
        status,
        schemaVersion: SCHOOL_SCHEMA_VERSION,
        seatSchemaVersion: SCHOOL_SEAT_SCHEMA_VERSION,
        brandingSchemaVersion: SCHOOL_BRANDING_SCHEMA_VERSION,
        logoPath,
        primaryColor,
        accentColor,
        loginPreference,
        studentSeatLimit,
        teacherSeatLimit,
        createdAt: existing?.createdAt || FieldValue.serverTimestamp(),
        createdBy: existing?.createdBy || admin.uid,
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: admin.uid
      }

      transaction.set(schoolRef, payload, { merge: true })
      return { created: !schoolSnap.exists }
    })

    return {
      ok: true,
      created: result.created,
      school: managedSchoolClientState(
        schoolId,
        {
          name,
          status,
          studentSeatLimit,
          teacherSeatLimit,
          seatSchemaVersion: SCHOOL_SEAT_SCHEMA_VERSION,
          brandingSchemaVersion: SCHOOL_BRANDING_SCHEMA_VERSION,
          logoPath,
          primaryColor,
          accentColor,
          loginPreference
        },
        usage
      )
    }
  })
  })
})
async function getSchoolCascadeCounts(schoolId) {
  const entries = await Promise.all(
    SCHOOL_CASCADE_COLLECTIONS.map(async collectionName => {
      const aggregate = await db.collection(collectionName)
        .where('schoolId', '==', schoolId)
        .count()
        .get()
      return [collectionName, Number(aggregate.data().count) || 0]
    })
  )

  return Object.fromEntries(entries)
}

async function getSchoolManagedUsers(schoolId) {
  const snap = await db.collection('users')
    .where('schoolId', '==', schoolId)
    .get()

  return snap.docs.map(docSnap => ({
    id: docSnap.id,
    ref: docSnap.ref,
    data: docSnap.data() || {}
  }))
}

function summarizeSchoolUsers(users) {
  const summary = {
    total: users.length,
    students: 0,
    teachers: 0,
    admins: 0,
    deleted: 0,
    other: 0
  }

  for (const user of users) {
    const profile = user.data || {}
    if (profile.deleted === true || profile.status === 'deleted') summary.deleted++

    if (profile.role === 'student') summary.students++
    else if (profile.role === 'teacher') summary.teachers++
    else if (profile.role === 'admin') summary.admins++
    else summary.other++
  }

  return summary
}

function collectStoragePaths(value, paths = new Set()) {
  if (Array.isArray(value)) {
    value.forEach(item => collectStoragePaths(item, paths))
    return paths
  }

  if (!value || typeof value !== 'object') return paths

  for (const [key, item] of Object.entries(value)) {
    if (
      typeof item === 'string' &&
      item.trim() &&
      !item.includes('://') &&
      (key === 'storagePath' || key.endsWith('StoragePath'))
    ) {
      paths.add(item.trim())
      continue
    }

    collectStoragePaths(item, paths)
  }

  return paths
}

async function getSchoolStoragePaths(schoolId) {
  const paths = new Set()

  for (const collectionName of SCHOOL_STORAGE_PATH_COLLECTIONS) {
    const snap = await db.collection(collectionName)
      .where('schoolId', '==', schoolId)
      .get()

    snap.docs.forEach(docSnap => collectStoragePaths(docSnap.data() || {}, paths))
  }

  return Array.from(paths)
}

async function deleteStorageForUsers(userIds) {
  const bucket = getStorage().bucket(STORAGE_BUCKET_NAME)
  let deletedObjects = 0

  for (const uid of userIds) {
    const profile=(await db.doc(`users/${uid}`).get()).data()
    const roots=[...USER_STORAGE_PREFIXES,`speaking-private/${schoolIdOf(profile)}`]
    for (const prefixRoot of roots) {
      const prefix = `${prefixRoot}/${uid}/`
      const [files] = await bucket.getFiles({ prefix })

      if (files.length === 0) continue

      await Promise.all(
        files.map(file => file.delete({ ignoreNotFound: true }))
      )
      deletedObjects += files.length
    }
  }

  return deletedObjects
}

async function deleteStorageForSchool(schoolId, userIds, storagePaths) {
  const bucket = getStorage().bucket(STORAGE_BUCKET_NAME)
  let deletedObjects = 0

  for (const storagePath of storagePaths) {
    try {
      await bucket.file(storagePath).delete({ ignoreNotFound: true })
      deletedObjects++
    } catch (error) {
      if (error?.code === 404) continue
      throw error
    }
  }

  // Branding uses a school-scoped public-read prefix. Remove every object in
  // that prefix, including stale logo variants left by a previous replacement.
  const [brandingFiles] = await bucket.getFiles({ prefix: `school-branding/${schoolId}/` })
  if (brandingFiles.length > 0) {
    await Promise.all(brandingFiles.map(file => file.delete({ ignoreNotFound: true })))
    deletedObjects += brandingFiles.length
  }

  const [speakingFiles]=await bucket.getFiles({prefix:`speaking-private/${schoolId}/`})
  for(const file of speakingFiles){await file.delete({ignoreNotFound:true});deletedObjects++}
  deletedObjects += await deleteStorageForUsers(userIds)
  return deletedObjects
}

async function deleteManagedAuthUsers(userIds) {
  let deleted = 0
  let alreadyMissing = 0
  const chunkSize = 20

  for (let start = 0; start < userIds.length; start += chunkSize) {
    const chunk = userIds.slice(start, start + chunkSize)
    const results = await Promise.all(
      chunk.map(async uid => {
        try {
          await adminAuth.deleteUser(uid)
          return 'deleted'
        } catch (error) {
          if (isAuthUserNotFound(error)) return 'missing'
          throw error
        }
      })
    )

    for (const result of results) {
      if (result === 'deleted') deleted++
      else alreadyMissing++
    }
  }

  return { deleted, alreadyMissing }
}

async function deleteDocumentRefsInBatches(refs) {
  const chunkSize = 400
  let deleted = 0

  for (let start = 0; start < refs.length; start += chunkSize) {
    const batch = db.batch()
    const chunk = refs.slice(start, start + chunkSize)
    chunk.forEach(ref => batch.delete(ref))
    await batch.commit()
    deleted += chunk.length
  }

  return deleted
}

async function deleteSchoolCollectionRecords(collectionName, schoolId) {
  const batchSize = 300
  let deleted = 0

  while (true) {
    const snap = await db.collection(collectionName)
      .where('schoolId', '==', schoolId)
      .limit(batchSize)
      .get()

    if (snap.empty) break

    const batch = db.batch()
    snap.docs.forEach(docSnap => batch.delete(docSnap.ref))
    await batch.commit()
    deleted += snap.size
  }

  return deleted
}

async function deleteMockResourceAccessForUsers(userIds) {
  let deleted = 0

  for (const uid of userIds) {
    for (const collectionName of MOCK_RESOURCE_ACCESS_SUBCOLLECTIONS) {
      const snap = await db.collection(`mockResourceAccess/${uid}/${collectionName}`).get()
      if (snap.empty) continue
      deleted += await deleteDocumentRefsInBatches(snap.docs.map(docSnap => docSnap.ref))
    }

    // A parent marker is not required by the current schema, but remove one if a
    // legacy version created it.
    const rootRef = db.doc(`mockResourceAccess/${uid}`)
    const rootSnap = await rootRef.get()
    if (rootSnap.exists) {
      await rootRef.delete()
      deleted++
    }
  }

  return deleted
}

async function getManagedSchoolDeletionState(schoolId) {
  const [schoolSnap, users, counts, storagePaths] = await Promise.all([
    db.doc(`schools/${schoolId}`).get(),
    getSchoolManagedUsers(schoolId),
    getSchoolCascadeCounts(schoolId),
    getSchoolStoragePaths(schoolId)
  ])

  if (!schoolSnap.exists) {
    throw new HttpsError('not-found', 'The selected school does not exist.')
  }

  const school = schoolSnap.data() || {}
  const allStoragePaths = new Set(storagePaths)
  if (typeof school.logoPath === 'string' && school.logoPath.trim()) {
    allStoragePaths.add(school.logoPath.trim())
  }

  const userSummary = summarizeSchoolUsers(users)
  const totalFirestoreRecords = userSummary.total + Object.values(counts)
    .reduce((sum, count) => sum + Number(count || 0), 0)

  return {
    schoolSnap,
    school,
    users,
    userSummary,
    counts,
    storagePaths: Array.from(allStoragePaths),
    totalFirestoreRecords
  }
}

exports.getManagedSchoolDeletionPreview = onCall(async request => {
  await requireAdmin(request)

  const data = request.data || {}
  const schoolId = normalizeSchoolId(data.schoolId)

  if (schoolId === DEFAULT_SCHOOL_ID) {
    throw new HttpsError(
      'failed-precondition',
      'The default Maxima school cannot be permanently deleted.'
    )
  }

  const state = await getManagedSchoolDeletionState(schoolId)

  return {
    ok: true,
    school: {
      schoolId,
      name: typeof state.school.name === 'string' ? state.school.name : schoolId,
      status: normalizeSchoolStatus(state.school.status || 'active')
    },
    users: state.userSummary,
    collections: state.counts,
    storageObjectsReferenced: state.storagePaths.length,
    totalFirestoreRecords: state.totalFirestoreRecords
  }
})

// Permanent school deletion is destructive and explicit. Deactivate remains the
// reversible option. For a permanent delete, the institution must be inactive,
// Maxima is protected, managed student/teacher Auth accounts are deleted, then
// every known school-bound record and user-scoped access record is removed.
exports.deleteManagedSchool = onCall(async request => {
  const admin = await requireAdmin(request)

  const data = request.data || {}
  const schoolId = normalizeSchoolId(data.schoolId)
  return withG1AuthorityLease({ db, FieldValue, HttpsError,
    schoolId: schoolId, actorUid: admin.uid, operation: 'deleteManagedSchool'
  }, async () => {

  if (schoolId === DEFAULT_SCHOOL_ID) {
    throw new HttpsError(
      'failed-precondition',
      'The default Maxima school cannot be permanently deleted.'
    )
  }

  if (data.confirmCascadeDelete !== true || data.confirmSchoolId !== schoolId) {
    throw new HttpsError(
      'failed-precondition',
      'Permanent school deletion requires an explicit cascade confirmation for this school.'
    )
  }

  const state = await getManagedSchoolDeletionState(schoolId)
  const schoolRef = state.schoolSnap.ref

  if (normalizeSchoolStatus(state.school.status || 'active') !== 'inactive') {
    throw new HttpsError(
      'failed-precondition',
      'Deactivate this school before permanently deleting it.'
    )
  }

  if (state.userSummary.admins > 0) {
    throw new HttpsError(
      'failed-precondition',
      'This school contains an admin account. Move or remove the admin account before deleting the school.'
    )
  }

  // Lock the school before the first destructive operation. If a later cleanup
  // step fails, retries may continue the cascade, but the school cannot be
  // reactivated after some of its Auth/data may already have been removed.
  await db.runTransaction(async transaction => {
    const latest = await transaction.get(schoolRef)
    if (!latest.exists) {
      throw new HttpsError('not-found', 'The selected school no longer exists.')
    }

    const latestData = latest.data() || {}
    if (normalizeSchoolStatus(latestData.status || 'active') !== 'inactive') {
      throw new HttpsError(
        'failed-precondition',
        'Deactivate this school before permanently deleting it.'
      )
    }

    transaction.set(schoolRef, {
      deleteInProgress: true,
      deleteStartedAt: latestData.deleteStartedAt || FieldValue.serverTimestamp(),
      deleteStartedBy: latestData.deleteStartedBy || admin.uid,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: admin.uid
    }, { merge: true })
  })

  const userIds = state.users.map(user => user.id)

  // Remove uploaded institution assets while their Firestore metadata still
  // exists, so a storage failure remains retryable and does not orphan files.
  const deletedStorageObjects = await deleteStorageForSchool(
    schoolId,
    userIds,
    state.storagePaths
  )

  // Delete Firebase Auth identities before Firestore profiles. If a later step
  // fails, the inactive school and remaining profiles make a retry safe.
  const authResult = await deleteManagedAuthUsers(userIds)

  const deletedCollections = {}
  for (const collectionName of SCHOOL_CASCADE_COLLECTIONS) {
    deletedCollections[collectionName] = await deleteSchoolCollectionRecords(
      collectionName,
      schoolId
    )
  }

  const deletedMockResourceAccess = await deleteMockResourceAccessForUsers(userIds)
  const deletedUsers = await deleteDocumentRefsInBatches(
    state.users.map(user => user.ref)
  )

  // Re-read immediately before deleting the institution record. The deletion
  // lock must still be present; saveManagedSchool refuses reactivation/edits
  // while this flag is set.
  const latestSchoolSnap = await schoolRef.get()
  if (!latestSchoolSnap.exists) {
    return {
      ok: true,
      schoolId,
      alreadyDeleted: true,
      deletedBy: admin.uid,
      deletedUsers,
      deletedAuthUsers: authResult.deleted,
      alreadyMissingAuthUsers: authResult.alreadyMissing,
      deletedMockResourceAccess,
      deletedStorageObjects,
      deletedCollections
    }
  }

  const latestSchool = latestSchoolSnap.data() || {}
  if (
    normalizeSchoolStatus(latestSchool.status || 'active') !== 'inactive' ||
    latestSchool.deleteInProgress !== true
  ) {
    throw new HttpsError(
      'failed-precondition',
      'School deletion lock changed unexpectedly. Retry the permanent delete.'
    )
  }

  await schoolRef.delete()

  return {
    ok: true,
    schoolId,
    alreadyDeleted: false,
    deletedBy: admin.uid,
    deletedUsers,
    deletedAuthUsers: authResult.deleted,
    alreadyMissingAuthUsers: authResult.alreadyMissing,
    deletedMockResourceAccess,
    deletedStorageObjects,
    deletedCollections
  }
  })
})
// Stage 18B: institution accounts are provisioned by the platform admin through
// trusted Cloud Functions. The browser never chooses a privileged role/school by
// writing directly to users/{uid}, and Firebase Auth + Firestore profile creation
// are kept together with rollback if profile creation fails.
const MANAGED_ACCOUNT_ROLES = new Set(['student', 'teacher'])
const MANAGED_USERNAME_SCHEMA_VERSION = 1
// The Firebase Web API key is a public project identifier already shipped in
// src/firebase.js. It is used here only to ask Firebase Auth to verify the
// password after a server-side school + username lookup.
const FIREBASE_WEB_API_KEY = 'AIzaSyBuy-DyA5cHqoDx4TSgGIqUJSShuvOKN4k'

function normalizeManagedAccountRole(value) {
  const role = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!MANAGED_ACCOUNT_ROLES.has(role)) {
    throw new HttpsError('invalid-argument', 'Account role must be student or teacher.')
  }
  return role
}

function normalizeManagedName(value) {
  const name = safeString(value, 120).trim()
  if (name.length < 2) {
    throw new HttpsError('invalid-argument', 'Full name must be at least 2 characters.')
  }
  return name
}

function normalizeManagedEmail(value) {
  const email = safeString(value, 320).trim().toLowerCase()
  if (!email || !email.includes('@') || email.startsWith('@') || email.endsWith('@')) {
    throw new HttpsError('invalid-argument', 'A valid email address is required.')
  }
  return email
}

function normalizeManagedUsername(value, { optional = true } = {}) {
  const username = safeString(value, 40).trim().toLowerCase()
  if (!username && optional) return ''
  if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username)) {
    throw new HttpsError(
      'invalid-argument',
      'Username must be 3-40 characters and use lowercase letters, numbers, dot, underscore or hyphen.'
    )
  }
  return username
}

function normalizeManagedPassword(value) {
  const password = typeof value === 'string' ? value : ''
  if (password.length < 8 || password.length > 128) {
    throw new HttpsError('invalid-argument', 'Password must be 8-128 characters.')
  }
  return password
}

function managedUsernameId(schoolId, username) {
  return createHash('sha256')
    .update(`${schoolId}\u001f${username}`, 'utf8')
    .digest('hex')
}

function managedUsernameRef(schoolId, username) {
  return db.doc(`managedUsernames/${managedUsernameId(schoolId, username)}`)
}

function managedUsernamePayload({ schoolId, username, uid, role, adminUid, createdAt = null }) {
  return {
    schoolId,
    username,
    uid,
    role,
    status: 'active',
    schemaVersion: MANAGED_USERNAME_SCHEMA_VERSION,
    createdAt: createdAt || FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: adminUid
  }
}

async function assertNoManagedEmailConflictForUser(email, userId) {
  const profileSnap = await db.collection('users')
    .where('email', '==', email)
    .limit(2)
    .get()

  for (const docSnap of profileSnap.docs) {
    if (docSnap.id !== userId) {
      throw new HttpsError('already-exists', 'A user profile already exists with this email address.')
    }
  }

  try {
    const authUser = await adminAuth.getUserByEmail(email)
    if (authUser && authUser.uid !== userId) {
      throw new HttpsError(
        'already-exists',
        'A Firebase Auth account already exists with this email address.'
      )
    }
  } catch (error) {
    if (error instanceof HttpsError) throw error
    if (!isAuthUserNotFound(error)) throw error
  }
}

async function verifyManagedPassword(email, password) {
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    }
  )

  let payload = {}
  try {
    payload = await response.json()
  } catch (_) {
    payload = {}
  }

  if (!response.ok) {
    const authCode = safeString(payload?.error?.message || '', 120)
    if (authCode.includes('TOO_MANY_ATTEMPTS')) {
      throw new HttpsError('resource-exhausted', 'Too many login attempts. Please try again later.')
    }
    throw new HttpsError('unauthenticated', 'School code, username or password is incorrect.')
  }

  return payload
}

// Stage 19A: null means Unlimited. Zero is a valid limit and blocks all seats.
function managedSeatLimitFromStored(value) {
  if (value === null || value === undefined || value === '') return null
  const limit = Number(value)
  return Number.isInteger(limit) && limit >= 0 ? limit : null
}

function normalizeManagedSeatLimitInput(value, label) {
  if (value === undefined) return { provided: false, value: null }
  if (value === null || value === '' || value === 'unlimited') {
    return { provided: true, value: null }
  }

  const limit = Number(value)
  if (!Number.isInteger(limit) || limit < 0 || limit > 100000) {
    throw new HttpsError('invalid-argument', `${label} must be a whole number from 0 to 100000, or Unlimited.`)
  }
  return { provided: true, value: limit }
}

function managedProfileConsumesSeat(profile) {
  return accountTypeOf(profile) === 'institution' &&
    profile?.status === 'approved' &&
    profile?.deleted !== true &&
    MANAGED_ACCOUNT_ROLES.has(profile?.role)
}

function managedSeatUsageMapFromUserDocs(docs) {
  const usageBySchool = new Map()
  for (const docSnap of docs || []) {
    const profile = docSnap.data() || {}
    if (!managedProfileConsumesSeat(profile)) continue

    const schoolId = schoolIdOf(profile)
    const current = usageBySchool.get(schoolId) || { student: 0, teacher: 0 }
    current[profile.role] += 1
    usageBySchool.set(schoolId, current)
  }
  return usageBySchool
}

async function getManagedSchoolSeatUsage(schoolId) {
  const snap = await db.collection('users')
    .where('schoolId', '==', schoolId)
    .get()

  const usage = { student: 0, teacher: 0 }
  for (const docSnap of snap.docs) {
    const profile = docSnap.data() || {}
    if (!managedProfileConsumesSeat(profile)) continue
    usage[profile.role] += 1
  }
  return usage
}

function managedSeatLimitForRole(school, role) {
  return role === 'student'
    ? managedSeatLimitFromStored(school?.studentSeatLimit)
    : managedSeatLimitFromStored(school?.teacherSeatLimit)
}

function managedSeatLabel(role) {
  return role === 'student' ? 'Student' : 'Teacher'
}

function assertManagedSeatLimitCanCoverUsage(role, limit, used) {
  if (limit !== null && used > limit) {
    throw new HttpsError(
      'failed-precondition',
      `${managedSeatLabel(role)} seat limit cannot be lower than current usage (${used}).`
    )
  }
}

async function assertManagedSeatAvailable(schoolId, school, role) {
  const limit = managedSeatLimitForRole(school, role)
  if (limit === null) return { used: null, limit: null }

  const usage = await getManagedSchoolSeatUsage(schoolId)
  const used = Number(usage[role]) || 0
  if (used >= limit) {
    throw new HttpsError(
      'resource-exhausted',
      `${managedSeatLabel(role)} seat limit reached for this school (${used}/${limit}).`
    )
  }
  return { used, limit }
}

function managedSeatLockId() {
  return randomBytes(18).toString('hex')
}

function waitForManagedSeatLock(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function acquireManagedSchoolSeatLock(schoolId, lockId) {
  const lockRef = db.doc(`schoolSeatLocks/${schoolId}`)

  for (let attempt = 0; attempt < SCHOOL_SEAT_LOCK_MAX_ATTEMPTS; attempt++) {
    const now = Date.now()
    const acquired = await db.runTransaction(async transaction => {
      const snap = await transaction.get(lockRef)
      const current = snap.exists ? (snap.data() || {}) : {}
      const expiresAtMillis = Number(current.expiresAtMillis) || 0

      if (snap.exists && current.lockId !== lockId && expiresAtMillis > now) {
        return false
      }

      transaction.set(lockRef, {
        schoolId,
        lockId,
        expiresAtMillis: now + SCHOOL_SEAT_LOCK_TTL_MS,
        updatedAt: FieldValue.serverTimestamp()
      })
      return true
    })

    if (acquired) return lockRef
    await waitForManagedSeatLock(SCHOOL_SEAT_LOCK_RETRY_MS)
  }

  throw new HttpsError(
    'aborted',
    'Seat allocation is busy for this school. Please try again in a few seconds.'
  )
}

async function releaseManagedSchoolSeatLock(lockRef, lockId) {
  if (!lockRef) return
  await db.runTransaction(async transaction => {
    const snap = await transaction.get(lockRef)
    if (snap.exists && (snap.data() || {}).lockId === lockId) {
      transaction.delete(lockRef)
    }
  }).catch(error => {
    console.error('Stage 19A seat lock release failed', { lockId, error })
  })
}

async function withManagedSchoolSeatLock(schoolId, callback) {
  const lockId = managedSeatLockId()
  const lockRef = await acquireManagedSchoolSeatLock(schoolId, lockId)
  try {
    return await callback()
  } finally {
    await releaseManagedSchoolSeatLock(lockRef, lockId)
  }
}

function normalizeManagedTargetBand(value, role) {
  if (role !== 'student' || value === '' || value === null || value === undefined) {
    return null
  }

  const band = Number(value)
  if (!Number.isFinite(band) || band < 0 || band > 9 || Math.round(band * 2) !== band * 2) {
    throw new HttpsError('invalid-argument', 'Target Band must be between 0 and 9 in 0.5 increments.')
  }
  return band
}

async function requireManagedAccountSchool(value) {
  const schoolId = normalizeSchoolId(value)
  const schoolSnap = await db.doc(`schools/${schoolId}`).get()
  if (!schoolSnap.exists) {
    throw new HttpsError('failed-precondition', 'The selected school does not exist.')
  }

  const school = schoolSnap.data() || {}
  if (school.status !== 'active') {
    throw new HttpsError('failed-precondition', 'The selected school is inactive.')
  }

  return { schoolId, school }
}

function isAuthUserNotFound(error) {
  return error?.code === 'auth/user-not-found'
}

async function authUserForManagedProfile(uid) {
  try {
    return await adminAuth.getUser(uid)
  } catch (error) {
    if (isAuthUserNotFound(error)) {
      throw new HttpsError(
        'failed-precondition',
        'This Firestore profile does not have a matching Firebase Auth account.'
      )
    }
    throw error
  }
}

async function assertNoManagedEmailConflict(email) {
  const profileSnap = await db.collection('users')
    .where('email', '==', email)
    .limit(1)
    .get()

  if (!profileSnap.empty) {
    throw new HttpsError('already-exists', 'A user profile already exists with this email address.')
  }

  try {
    const authUser = await adminAuth.getUserByEmail(email)
    if (authUser) {
      throw new HttpsError(
        'already-exists',
        'A Firebase Auth account already exists with this email address. Do not create a duplicate account.'
      )
    }
  } catch (error) {
    if (error instanceof HttpsError) throw error
    if (!isAuthUserNotFound(error)) throw error
  }
}

// P4B: Self-Study management is a platform account, not a school Teacher.
// It uses email login only, consumes no institution seat, and is isolated from
// school classes/assignments. Daily B2C content/package work will use this role.
exports.createSelfStudyManager = onCall({ invoker: 'public' }, async request => {
  const admin = await requireAdmin(request)
  const data = request.data || {}
  const name = normalizeManagedName(data.name)
  const email = normalizeManagedEmail(data.email)

  await assertNoManagedEmailConflict(email)

  const temporaryPassword = `${randomBytes(32).toString('base64url')}Aa1!`
  let authUser = null

  try {
    authUser = await adminAuth.createUser({
      email,
      password: temporaryPassword,
      displayName: name,
      emailVerified: false,
      disabled: false
    })

    const now = new Date().toISOString()
    await db.doc(`users/${authUser.uid}`).set({
      name,
      email,
      username: null,
      role: SELF_STUDY_MANAGER_ROLE,
      requestedRole: SELF_STUDY_MANAGER_ROLE,
      accountType: 'platform',
      scope: SELF_STUDY_SCOPE,
      status: 'approved',
      deleted: false,
      schoolId: PLATFORM_SCHOOL_ID,
      teacherIds: [],
      targetBand: null,
      accountSource: 'admin_created',
      createdBy: admin.uid,
      approvedBy: admin.uid,
      createdAt: now,
      approvedAt: now,
      updatedAt: now,
      updatedBy: admin.uid
    })
  } catch (error) {
    if (authUser?.uid) {
      await adminAuth.deleteUser(authUser.uid).catch(() => {})
    }

    if (error instanceof HttpsError) throw error
    if (error?.code === 'auth/email-already-exists') {
      throw new HttpsError('already-exists', 'A Firebase Auth account already exists with this email address.')
    }
    if (error?.code === 'auth/invalid-email') {
      throw new HttpsError('invalid-argument', 'A valid email address is required.')
    }
    throw error
  }

  return {
    ok: true,
    user: {
      id: authUser.uid,
      uid: authUser.uid,
      name,
      email,
      username: null,
      role: SELF_STUDY_MANAGER_ROLE,
      accountType: 'platform',
      scope: SELF_STUDY_SCOPE,
      status: 'approved',
      deleted: false,
      schoolId: PLATFORM_SCHOOL_ID
    },
    passwordSetupRequired: true
  }
})

exports.createManagedUser = onCall({ invoker: 'public' }, async request => {
  const admin = await requireAdmin(request)
  const data = request.data || {}
  const name = normalizeManagedName(data.name)
  const email = normalizeManagedEmail(data.email)
  const username = normalizeManagedUsername(data.username)
  const role = normalizeManagedAccountRole(data.role)
  const { schoolId } = await requireManagedAccountSchool(data.schoolId)
  const targetBand = normalizeManagedTargetBand(data.targetBand, role)
  return withG1AuthorityLease({ db, FieldValue, HttpsError,
    schoolId: schoolId, actorUid: admin.uid, operation: 'createManagedUser'
  }, async () => {

  await assertNoManagedEmailConflict(email)

  return withManagedSchoolSeatLock(schoolId, async () => {
    const activeSchool = await requireManagedAccountSchool(schoolId)
    await assertManagedSeatAvailable(schoolId, activeSchool.school, role)

    const temporaryPassword = `${randomBytes(32).toString('base64url')}Aa1!`
    let authUser = null

    try {
      authUser = await adminAuth.createUser({
        email,
        password: temporaryPassword,
        displayName: name,
        emailVerified: false,
        disabled: false
      })

      const now = new Date().toISOString()
      const userRef = db.doc(`users/${authUser.uid}`)
      const profilePayload = {
        name,
        email,
        username: username || null,
        role,
        requestedRole: role,
        accountType: 'institution',
        status: 'approved',
        deleted: false,
        schoolId,
        teacherIds: [],
        targetBand,
        accountSource: 'admin_created',
        createdBy: admin.uid,
        approvedBy: admin.uid,
        createdAt: now,
        approvedAt: now,
        updatedAt: now,
        updatedBy: admin.uid
      }

      if (username) {
        const usernameRef = managedUsernameRef(schoolId, username)
        await db.runTransaction(async transaction => {
          const usernameSnap = await transaction.get(usernameRef)
          if (usernameSnap.exists) {
            throw new HttpsError('already-exists', 'This username is already in use in the selected school.')
          }

          transaction.set(userRef, profilePayload)
          transaction.set(usernameRef, managedUsernamePayload({
            schoolId,
            username,
            uid: authUser.uid,
            role,
            adminUid: admin.uid
          }))
        })
      } else {
        await userRef.set(profilePayload)
      }
    } catch (error) {
      if (authUser?.uid) {
        await adminAuth.deleteUser(authUser.uid).catch(() => {})
      }

      if (error instanceof HttpsError) throw error
      if (error?.code === 'auth/email-already-exists') {
        throw new HttpsError('already-exists', 'A Firebase Auth account already exists with this email address.')
      }
      if (error?.code === 'auth/invalid-email') {
        throw new HttpsError('invalid-argument', 'A valid email address is required.')
      }
      throw error
    }

    return {
      ok: true,
      user: {
        id: authUser.uid,
        uid: authUser.uid,
        name,
        email,
        username: username || null,
        role,
        accountType: 'institution',
        status: 'approved',
        deleted: false,
        schoolId,
        targetBand
      },
      passwordSetupRequired: true
    }
  })
  })
})
// P4A: self-service B2C onboarding. Firebase Auth creates the identity on the
// client first; this callable creates the privileged Firestore profile from the
// authenticated UID/email so role, account type and school boundary are never
// trusted from browser input. Existing institution accounts cannot be converted.
exports.createIndividualProfile = onCall({ invoker: 'public' }, async request => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Please sign in again before creating your self-study profile.')
  }

  const uid = request.auth.uid
  const data = request.data || {}
  const name = normalizeManagedName(data.name)
  const targetBand = normalizeManagedTargetBand(data.targetBand, 'student')
  const authUser = await adminAuth.getUser(uid)

  if (authUser.disabled === true || !authUser.email) {
    throw new HttpsError('failed-precondition', 'This Firebase Auth account is not available for self-study signup.')
  }

  const email = normalizeManagedEmail(authUser.email)
  const tokenEmail = request.auth.token?.email
    ? normalizeManagedEmail(request.auth.token.email)
    : email

  if (tokenEmail !== email) {
    throw new HttpsError('failed-precondition', 'Authenticated email does not match Firebase Auth.')
  }

  const conflictingProfiles = await db.collection('users')
    .where('email', '==', email)
    .limit(2)
    .get()

  for (const docSnap of conflictingProfiles.docs) {
    if (docSnap.id !== uid) {
      throw new HttpsError('already-exists', 'An account profile already exists with this email address.')
    }
  }

  const userRef = db.doc(`users/${uid}`)
  const existingSnap = await userRef.get()

  if (existingSnap.exists) {
    const existing = existingSnap.data() || {}
    if (
      accountTypeOf(existing) === 'individual' &&
      existing.role === 'student' &&
      existing.status === 'approved' &&
      existing.deleted !== true
    ) {
      return {
        ok: true,
        alreadyExists: true,
        user: {
          id: uid,
          uid,
          name: existing.name || name,
          email,
          role: 'student',
          accountType: 'individual',
          schoolId: INDIVIDUAL_SCHOOL_ID,
          targetBand: existing.targetBand ?? null
        }
      }
    }

    throw new HttpsError(
      'failed-precondition',
      'This Firebase Auth identity already belongs to a different account type.'
    )
  }

  const now = new Date().toISOString()
  const profilePayload = {
    name,
    email,
    username: null,
    role: 'student',
    requestedRole: 'student',
    accountType: 'individual',
    status: 'approved',
    deleted: false,
    schoolId: INDIVIDUAL_SCHOOL_ID,
    teacherIds: [],
    targetBand,
    accountSource: 'self_signup',
    createdBy: uid,
    approvedBy: 'self_signup',
    createdAt: now,
    approvedAt: now,
    updatedAt: now,
    updatedBy: uid
  }

  await adminAuth.updateUser(uid, { displayName: name })
  await userRef.create(profilePayload)

  return {
    ok: true,
    alreadyExists: false,
    user: {
      id: uid,
      uid,
      name,
      email,
      role: 'student',
      accountType: 'individual',
      schoolId: INDIVIDUAL_SCHOOL_ID,
      targetBand
    }
  }
})

// P2B: institution users may sign in with school code + username + password.
// The username lookup remains server-only. The real Auth email is never returned
// to the browser; after password verification the browser receives only a short-
// lived Firebase custom token for the resolved UID.
exports.loginManagedUsername = onCall({ invoker: 'public' }, async request => {
  const data = request.data || {}
  const schoolId = normalizeSchoolId(data.schoolId)
  const username = normalizeManagedUsername(data.username, { optional: false })
  const password = typeof data.password === 'string' ? data.password : ''

  if (!password || password.length > 512) {
    throw new HttpsError('unauthenticated', 'School code, username or password is incorrect.')
  }

  const schoolSnap = await db.doc(`schools/${schoolId}`).get()
  if (!schoolSnap.exists || (schoolSnap.data() || {}).status !== 'active') {
    throw new HttpsError('unauthenticated', 'School code, username or password is incorrect.')
  }

  const usernameSnap = await managedUsernameRef(schoolId, username).get()
  if (!usernameSnap.exists) {
    throw new HttpsError('unauthenticated', 'School code, username or password is incorrect.')
  }

  const usernameData = usernameSnap.data() || {}
  const userId = safeString(usernameData.uid || '', 128).trim()
  if (
    !userId ||
    usernameData.schoolId !== schoolId ||
    usernameData.username !== username
  ) {
    throw new HttpsError('unauthenticated', 'School code, username or password is incorrect.')
  }

  const userSnap = await db.doc(`users/${userId}`).get()
  if (!userSnap.exists) {
    throw new HttpsError('unauthenticated', 'School code, username or password is incorrect.')
  }

  const profile = userSnap.data() || {}
  const storedUsername = safeString(profile.username || '', 40).trim().toLowerCase()
  if (
    !MANAGED_ACCOUNT_ROLES.has(profile.role) ||
    profile.status !== 'approved' ||
    profile.deleted === true ||
    accountTypeOf(profile) !== 'institution' ||
    schoolIdOf(profile) !== schoolId ||
    storedUsername !== username
  ) {
    throw new HttpsError('unauthenticated', 'School code, username or password is incorrect.')
  }

  const authUser = await authUserForManagedProfile(userId)
  if (authUser.disabled === true || !authUser.email) {
    throw new HttpsError('unauthenticated', 'School code, username or password is incorrect.')
  }

  const verified = await verifyManagedPassword(authUser.email, password)
  if (safeString(verified.localId || '', 128) !== userId) {
    throw new HttpsError('unauthenticated', 'School code, username or password is incorrect.')
  }

  const customToken = await adminAuth.createCustomToken(userId, {
    loginMethod: 'school_username',
    schoolId
  })

  return { ok: true, customToken }
})

// P2B: the platform admin may set a new password without ever reading the old
// password. Passwords remain only in Firebase Auth and are never stored in
// Firestore or returned to the client.
exports.setManagedUserPassword = onCall({ invoker: 'public' }, async request => {
  await requireAdmin(request)
  const data = request.data || {}
  const userId = assertDocumentId(data.userId, 'User ID')
  const password = normalizeManagedPassword(data.password)
  const userSnap = await db.doc(`users/${userId}`).get()

  if (!userSnap.exists) {
    throw new HttpsError('not-found', 'The selected user profile was not found.')
  }

  const profile = userSnap.data() || {}
  const passwordEligible = MANAGED_ACCOUNT_ROLES.has(profile.role) || isSelfStudyManagerProfile(profile)
  if (!passwordEligible || profile.status !== 'approved' || profile.deleted === true) {
    throw new HttpsError(
      'failed-precondition',
      'Only active Student, Teacher or Self-Study Manager accounts can receive a new password.'
    )
  }

  await authUserForManagedProfile(userId)

  try {
    await adminAuth.updateUser(userId, { password })
  } catch (error) {
    if (error?.code === 'auth/invalid-password') {
      throw new HttpsError('invalid-argument', 'Password does not meet Firebase Auth requirements.')
    }
    throw error
  }

  return { ok: true, userId }
})

exports.approveManagedUser = onCall({ invoker: 'public' }, async request => {
  const admin = await requireAdmin(request)
  const data = request.data || {}
  const userId = assertDocumentId(data.userId, 'User ID')
  const role = normalizeManagedAccountRole(data.role)
  const { schoolId } = await requireManagedAccountSchool(data.schoolId)
  return withG1AuthorityLease({ db, FieldValue, HttpsError,
    schoolId: schoolId, actorUid: admin.uid, operation: 'approveManagedUser'
  }, async () => {

  return withManagedSchoolSeatLock(schoolId, async () => {
    const activeSchool = await requireManagedAccountSchool(schoolId)
    const userRef = db.doc(`users/${userId}`)
    const userSnap = await userRef.get()

    if (!userSnap.exists) {
      throw new HttpsError('not-found', 'The selected user profile was not found.')
    }

    const profile = userSnap.data() || {}
    if (profile.role === 'admin') {
      throw new HttpsError('permission-denied', 'Admin accounts cannot be changed here.')
    }
    if (profile.deleted === true || profile.status === 'deleted') {
      throw new HttpsError('failed-precondition', 'Deleted accounts cannot be approved from the pending queue.')
    }
    if (accountTypeOf(profile) === 'individual') {
      throw new HttpsError('failed-precondition', 'Self-study accounts cannot be converted into institution accounts here.')
    }
    if (!['pending', 'rejected'].includes(profile.status)) {
      throw new HttpsError('failed-precondition', 'Only pending or rejected account requests can be approved.')
    }

    const explicitExistingSchoolId = typeof profile.schoolId === 'string'
      ? profile.schoolId.trim().toLowerCase()
      : ''

    if (explicitExistingSchoolId && explicitExistingSchoolId !== schoolId) {
      throw new HttpsError(
        'failed-precondition',
        'School transfers are locked. Use a dedicated migration process instead of approval.'
      )
    }

    await assertManagedSeatAvailable(schoolId, activeSchool.school, role)

    const authUser = await authUserForManagedProfile(userId)
    const profileEmail = normalizeManagedEmail(profile.email || authUser.email || '')
    if (!authUser.email || authUser.email.toLowerCase() !== profileEmail) {
      throw new HttpsError('failed-precondition', 'Firebase Auth email does not match the user profile.')
    }

    const now = new Date().toISOString()
    const displayName = safeString(profile.name || authUser.displayName || '', 120).trim()
    const previousAuthState = {
      disabled: authUser.disabled === true,
      displayName: authUser.displayName ?? null
    }

    await adminAuth.updateUser(userId, {
      disabled: false,
      ...(displayName ? { displayName } : {})
    })

    try {
      await userRef.set({
        role,
        requestedRole: role,
        accountType: 'institution',
        status: 'approved',
        deleted: false,
        schoolId,
        teacherIds: [],
        targetBand: role === 'student' ? (profile.targetBand ?? null) : null,
        approvedAt: now,
        approvedBy: admin.uid,
        updatedAt: now,
        updatedBy: admin.uid
      }, { merge: true })
    } catch (error) {
      await adminAuth.updateUser(userId, previousAuthState).catch(rollbackError => {
        console.error('Stage 19A approveManagedUser Auth rollback failed', {
          userId,
          rollbackError
        })
      })
      throw error
    }

    return { ok: true, userId, role, schoolId }
  })
  })
})
exports.rejectManagedUser = onCall(async request => {
  const admin = await requireAdmin(request)
  const data = request.data || {}
  const userId = assertDocumentId(data.userId, 'User ID')
  const userRef = db.doc(`users/${userId}`)
  const userSnap = await userRef.get()

  if (!userSnap.exists) {
    throw new HttpsError('not-found', 'The selected user profile was not found.')
  }

  const profile = userSnap.data() || {}
  return withG1AuthorityLease({ db, FieldValue, HttpsError,
    schoolId: schoolIdOf(profile), actorUid: admin.uid, operation: 'rejectManagedUser'
  }, async () => {
  if (profile.role === 'admin' || userId === admin.uid) {
    throw new HttpsError('permission-denied', 'Admin accounts cannot be rejected here.')
  }
  if (profile.deleted === true || profile.status === 'deleted') {
    throw new HttpsError('failed-precondition', 'This account is already deleted.')
  }

  if (!['pending', 'rejected'].includes(profile.status)) {
    throw new HttpsError(
      'failed-precondition',
      'Only pending account requests can be rejected. Use account removal for approved users.'
    )
  }

  const authUser = await authUserForManagedProfile(userId)

  // Idempotent repair path: a previous rejection may have updated Firestore but
  // failed before disabling Firebase Auth. Retrying must finish the disable.
  if (profile.status === 'rejected') {
    if (authUser.disabled !== true) {
      await adminAuth.updateUser(userId, { disabled: true })
    }
    return { ok: true, userId, alreadyRejected: true }
  }

  const now = new Date().toISOString()

  // Fail closed: Firestore authorization is removed first. If disabling Auth
  // fails, a retry remains safe because rejected profiles are allowed through
  // the idempotent repair path above and product authorization already denies
  // the account.
  await userRef.set({
    role: null,
    status: 'rejected',
    rejectedAt: now,
    rejectedBy: admin.uid,
    updatedAt: now,
    updatedBy: admin.uid
  }, { merge: true })

  await adminAuth.updateUser(userId, { disabled: true })

  return { ok: true, userId, alreadyRejected: false }
  })
})
exports.updateManagedUser = onCall({ invoker: 'public' }, async request => {
  const admin = await requireAdmin(request)
  const data = request.data || {}
  const userId = assertDocumentId(data.userId, 'User ID')
  const name = normalizeManagedName(data.name)
  const email = normalizeManagedEmail(data.email)
  const username = normalizeManagedUsername(data.username)
  const userRef = db.doc(`users/${userId}`)
  const userSnap = await userRef.get()

  if (!userSnap.exists) {
    throw new HttpsError('not-found', 'The selected user profile was not found.')
  }

  const profile = userSnap.data() || {}
  return withG1AuthorityLease({ db, FieldValue, HttpsError,
    schoolId: schoolIdOf(profile), actorUid: admin.uid, operation: 'updateManagedUser'
  }, async () => {
  if (profile.role === 'admin') {
    throw new HttpsError('permission-denied', 'Admin accounts cannot be edited here.')
  }

  const selfStudyManager = isSelfStudyManagerProfile(profile)
  if (
    (!MANAGED_ACCOUNT_ROLES.has(profile.role) && !selfStudyManager) ||
    profile.status !== 'approved' ||
    profile.deleted === true
  ) {
    throw new HttpsError(
      'failed-precondition',
      'Only active Student, Teacher, Individual or Self-Study Manager accounts can be edited here.'
    )
  }

  const schoolId = schoolIdOf(profile)
  const accountType = accountTypeOf(profile)
  if ((accountType === 'individual' || selfStudyManager) && username) {
    throw new HttpsError('failed-precondition', 'This account uses email login only and cannot have a school username.')
  }

  if (selfStudyManager) {
    const authUser = await authUserForManagedProfile(userId)
    const previousEmail = normalizeManagedEmail(authUser.email || profile.email || '')
    const storedProfileEmail = normalizeManagedEmail(profile.email || previousEmail)

    if (previousEmail !== storedProfileEmail) {
      throw new HttpsError(
        'failed-precondition',
        'Firebase Auth email does not match the user profile. Repair the account before editing it.'
      )
    }

    await assertNoManagedEmailConflictForUser(email, userId)

    const now = new Date().toISOString()
    const previousAuthState = {
      displayName: authUser.displayName ?? null,
      email: previousEmail,
      emailVerified: authUser.emailVerified === true
    }
    const emailChanged = email !== previousEmail

    await adminAuth.updateUser(userId, {
      displayName: name,
      ...(emailChanged ? { email, emailVerified: false } : {})
    })

    try {
      await userRef.set({
        name,
        email,
        username: null,
        targetBand: null,
        accountType: 'platform',
        scope: SELF_STUDY_SCOPE,
        schoolId: PLATFORM_SCHOOL_ID,
        updatedAt: now,
        updatedBy: admin.uid
      }, { merge: true })
    } catch (error) {
      await adminAuth.updateUser(userId, {
        displayName: previousAuthState.displayName,
        ...(emailChanged
          ? {
              email: previousAuthState.email,
              emailVerified: previousAuthState.emailVerified
            }
          : {})
      }).catch(rollbackError => {
        console.error('P4B updateManagedUser manager Auth rollback failed', {
          userId,
          rollbackError
        })
      })
      throw error
    }

    return {
      ok: true,
      userId,
      role: SELF_STUDY_MANAGER_ROLE,
      schoolId: PLATFORM_SCHOOL_ID,
      accountType: 'platform',
      scope: SELF_STUDY_SCOPE,
      name,
      email,
      username: null,
      targetBand: null
    }
  }

  const targetBand = normalizeManagedTargetBand(data.targetBand, profile.role)
  const previousUsername = normalizeManagedUsername(profile.username)
  const authUser = await authUserForManagedProfile(userId)
  const previousEmail = normalizeManagedEmail(authUser.email || profile.email || '')
  const storedProfileEmail = normalizeManagedEmail(profile.email || previousEmail)

  if (previousEmail !== storedProfileEmail) {
    throw new HttpsError(
      'failed-precondition',
      'Firebase Auth email does not match the user profile. Repair the account before editing it.'
    )
  }

  await assertNoManagedEmailConflictForUser(email, userId)

  const now = new Date().toISOString()
  const previousAuthState = {
    displayName: authUser.displayName ?? null,
    email: previousEmail,
    emailVerified: authUser.emailVerified === true
  }
  const emailChanged = email !== previousEmail

  await adminAuth.updateUser(userId, {
    displayName: name,
    ...(emailChanged ? { email, emailVerified: false } : {})
  })

  try {
    const oldUsernameRef = previousUsername ? managedUsernameRef(schoolId, previousUsername) : null
    const newUsernameRef = username ? managedUsernameRef(schoolId, username) : null

    await db.runTransaction(async transaction => {
      const latestUserSnap = await transaction.get(userRef)
      if (!latestUserSnap.exists) {
        throw new HttpsError('not-found', 'The selected user profile was not found.')
      }

      const latestProfile = latestUserSnap.data() || {}
      if (
        latestProfile.role !== profile.role ||
        latestProfile.status !== 'approved' ||
        latestProfile.deleted === true ||
        accountTypeOf(latestProfile) !== accountType ||
        schoolIdOf(latestProfile) !== schoolId
      ) {
        throw new HttpsError('aborted', 'This account changed while it was being edited. Refresh and try again.')
      }

      let oldUsernameSnap = null
      let newUsernameSnap = null
      if (oldUsernameRef) oldUsernameSnap = await transaction.get(oldUsernameRef)
      if (newUsernameRef && (!oldUsernameRef || newUsernameRef.path !== oldUsernameRef.path)) {
        newUsernameSnap = await transaction.get(newUsernameRef)
      } else if (newUsernameRef) {
        newUsernameSnap = oldUsernameSnap
      }

      if (newUsernameSnap?.exists && (newUsernameSnap.data() || {}).uid !== userId) {
        throw new HttpsError('already-exists', 'This username is already in use in this school.')
      }

      if (oldUsernameSnap?.exists && (oldUsernameSnap.data() || {}).uid !== userId) {
        throw new HttpsError(
          'failed-precondition',
          'The existing username mapping is inconsistent. Refresh and contact support before changing it.'
        )
      }

      transaction.set(userRef, {
        name,
        email,
        username: username || null,
        targetBand,
        updatedAt: now,
        updatedBy: admin.uid
      }, { merge: true })

      if (oldUsernameRef && (!newUsernameRef || oldUsernameRef.path !== newUsernameRef.path)) {
        if (oldUsernameSnap?.exists) transaction.delete(oldUsernameRef)
      }

      if (newUsernameRef) {
        const existingCreatedAt = newUsernameSnap?.exists
          ? (newUsernameSnap.data() || {}).createdAt || null
          : null
        transaction.set(newUsernameRef, managedUsernamePayload({
          schoolId,
          username,
          uid: userId,
          role: profile.role,
          adminUid: admin.uid,
          createdAt: existingCreatedAt
        }))
      }
    })
  } catch (error) {
    await adminAuth.updateUser(userId, {
      displayName: previousAuthState.displayName,
      ...(emailChanged
        ? {
            email: previousAuthState.email,
            emailVerified: previousAuthState.emailVerified
          }
        : {})
    }).catch(rollbackError => {
      console.error('P2B updateManagedUser Auth rollback failed', {
        userId,
        rollbackError
      })
    })
    throw error
  }

  return {
    ok: true,
    userId,
    role: profile.role,
    schoolId,
    accountType,
    name,
    email,
    username: username || null,
    targetBand
  }
  })
})
exports.deleteManagedUser = onCall(async request => {
  const admin = await requireAdmin(request)
  const data = request.data || {}
  const userId = assertDocumentId(data.userId, 'User ID')

  if (userId === admin.uid) {
    throw new HttpsError('permission-denied', 'You cannot delete your own admin account.')
  }

  const userRef = db.doc(`users/${userId}`)
  const userSnap = await userRef.get()
  if (!userSnap.exists) {
    throw new HttpsError('not-found', 'The selected user profile was not found.')
  }

  const profile = userSnap.data() || {}
  return withG1AuthorityLease({ db, FieldValue, HttpsError,
    schoolId: schoolIdOf(profile), actorUid: admin.uid, operation: 'deleteManagedUser'
  }, async () => {
  if (profile.role === 'admin') {
    throw new HttpsError('permission-denied', 'Admin accounts cannot be deleted here.')
  }

  const authUser = await authUserForManagedProfile(userId)
  const alreadyDeleted = profile.deleted === true || profile.status === 'deleted'

  // A previous attempt may have soft-deleted Firestore successfully but failed
  // before disabling Firebase Auth. Always repair that state on a retry instead
  // of returning early just because the profile is already marked deleted.
  if (alreadyDeleted) {
    if (authUser.disabled !== true) {
      await adminAuth.updateUser(userId, { disabled: true })
    }
    return { ok: true, userId, alreadyDeleted: true }
  }

  const now = new Date().toISOString()

  // Fail closed: revoke Firestore product authorization first, then disable Auth.
  // If the Auth call fails, the soft-deleted profile still blocks application
  // access and a later retry will attempt the Auth disable again above.
  await userRef.set({
    deleted: true,
    status: 'deleted',
    deletedAt: now,
    deletedBy: admin.uid,
    updatedAt: now,
    updatedBy: admin.uid
  }, { merge: true })

  await adminAuth.updateUser(userId, { disabled: true })

  return { ok: true, userId, alreadyDeleted: false }
  })
})
function assertNotBeingPermanentlyDeleted(profile) {
  if (profile.permanentDeleteInProgress === true) {
    throw new HttpsError(
      'failed-precondition',
      'Permanent deletion of this account has started, so it cannot be restored.'
    )
  }
}

// Stage 18.2 + P4B: Archived accounts can be restored by the platform admin.
// Institution student/teacher restores still require the original active school
// and seat capacity. Individual learners and platform Self-Study Managers restore
// inside their own non-school boundaries and consume no institution seat. Auth is
// enabled first; if the Firestore restore fails, Auth is disabled again.
exports.restoreManagedUser = onCall({ invoker: 'public' }, async request => {
  const admin = await requireAdmin(request)
  const data = request.data || {}
  const userId = assertDocumentId(data.userId, 'User ID')

  if (userId === admin.uid) {
    throw new HttpsError('permission-denied', 'You cannot restore your own admin account here.')
  }

  const initialSnap = await db.doc(`users/${userId}`).get()
  if (!initialSnap.exists) {
    throw new HttpsError('not-found', 'The selected user profile was not found.')
  }

  const initialProfile = initialSnap.data() || {}
  const initialRole = permanentDeleteRoleOf(initialProfile)
  const schoolId = schoolIdOf(initialProfile)
  const initialAccountType = accountTypeOf(initialProfile)
  return withG1AuthorityLease({ db, FieldValue, HttpsError,
    schoolId: schoolId, actorUid: admin.uid, operation: 'restoreManagedUser'
  }, async () => {

  if (initialAccountType === 'platform') {
    if (!isSelfStudyManagerProfile(initialProfile)) {
      throw new HttpsError('failed-precondition', 'This platform account has inconsistent Self-Study Manager metadata.')
    }

    const userRef = db.doc(`users/${userId}`)
    const userSnap = await userRef.get()
    if (!userSnap.exists) {
      throw new HttpsError('not-found', 'The selected user profile was not found.')
    }

    const profile = userSnap.data() || {}
    if (!isSelfStudyManagerProfile(profile)) {
      throw new HttpsError('aborted', 'This manager account changed while it was being restored. Refresh and try again.')
    }

    const authUser = await authUserForManagedProfile(userId)
    const isArchived = profile.deleted === true || profile.status === 'deleted'

    if (!isArchived) {
      if (profile.status !== 'approved') {
        throw new HttpsError('failed-precondition', 'This account is not an archived Self-Study Manager account.')
      }
      if (authUser.disabled === true) {
        await adminAuth.updateUser(userId, { disabled: false })
      }
      return {
        ok: true,
        userId,
        role: SELF_STUDY_MANAGER_ROLE,
        accountType: 'platform',
        scope: SELF_STUDY_SCOPE,
        schoolId: PLATFORM_SCHOOL_ID,
        alreadyRestored: true
      }
    }

    const previousAuthDisabled = authUser.disabled === true
    if (previousAuthDisabled) {
      await adminAuth.updateUser(userId, { disabled: false })
    }

    try {
      const now = new Date().toISOString()
      await userRef.set({
        role: SELF_STUDY_MANAGER_ROLE,
        requestedRole: SELF_STUDY_MANAGER_ROLE,
        accountType: 'platform',
        scope: SELF_STUDY_SCOPE,
        status: 'approved',
        deleted: false,
        schoolId: PLATFORM_SCHOOL_ID,
        username: null,
        teacherIds: [],
        targetBand: null,
        restoredAt: now,
        restoredBy: admin.uid,
        updatedAt: now,
        updatedBy: admin.uid,
        deletedAt: FieldValue.delete(),
        deletedBy: FieldValue.delete(),
        permanentDeleteInProgress: FieldValue.delete(),
        permanentDeleteStartedAt: FieldValue.delete(),
        permanentDeleteStartedBy: FieldValue.delete()
      }, { merge: true })
    } catch (error) {
      if (previousAuthDisabled) {
        await adminAuth.updateUser(userId, { disabled: true }).catch(rollbackError => {
          console.error('P4B restoreManagedUser manager Auth rollback failed', { userId, rollbackError })
        })
      }
      throw error
    }

    return {
      ok: true,
      userId,
      role: SELF_STUDY_MANAGER_ROLE,
      accountType: 'platform',
      scope: SELF_STUDY_SCOPE,
      schoolId: PLATFORM_SCHOOL_ID,
      alreadyRestored: false
    }
  }

  if (!MANAGED_ACCOUNT_ROLES.has(initialRole)) {
    throw new HttpsError(
      'failed-precondition',
      'This archived account does not have a restorable managed role.'
    )
  }

  if (initialAccountType === 'individual') {
    if (initialRole !== 'student' || schoolId !== INDIVIDUAL_SCHOOL_ID) {
      throw new HttpsError('failed-precondition', 'This self-study account has inconsistent identity metadata.')
    }

    const userRef = db.doc(`users/${userId}`)
    const userSnap = await userRef.get()
    if (!userSnap.exists) {
      throw new HttpsError('not-found', 'The selected user profile was not found.')
    }

    const profile = userSnap.data() || {}
    if (accountTypeOf(profile) !== 'individual' || permanentDeleteRoleOf(profile) !== 'student') {
      throw new HttpsError('aborted', 'This account changed while it was being restored. Refresh and try again.')
    }

    assertNotBeingPermanentlyDeleted(profile)

    const authUser = await authUserForManagedProfile(userId)
    const isArchived = profile.deleted === true || profile.status === 'deleted'

    if (!isArchived) {
      if (profile.status !== 'approved' || profile.role !== 'student') {
        throw new HttpsError('failed-precondition', 'This account is not an archived self-study account.')
      }
      if (authUser.disabled === true) {
        await adminAuth.updateUser(userId, { disabled: false })
      }
      return {
        ok: true,
        userId,
        role: 'student',
        accountType: 'individual',
        schoolId: INDIVIDUAL_SCHOOL_ID,
        alreadyRestored: true
      }
    }

    const previousAuthDisabled = authUser.disabled === true
    if (previousAuthDisabled) {
      await adminAuth.updateUser(userId, { disabled: false })
    }

    try {
      const now = new Date().toISOString()
      // The lock is read in the same transaction, so a restore can neither lift
      // a permanent deletion nor recreate a profile that is already gone.
      await db.runTransaction(async tx => {
        const latest = (await tx.get(userRef)).data()
        if (!latest || accountTypeOf(latest) !== 'individual' || permanentDeleteRoleOf(latest) !== 'student') {
          throw new HttpsError('aborted', 'This account changed while it was being restored. Refresh and try again.')
        }
        assertNotBeingPermanentlyDeleted(latest)
        tx.update(userRef, {
          role: 'student',
          requestedRole: 'student',
          accountType: 'individual',
          status: 'approved',
          deleted: false,
          schoolId: INDIVIDUAL_SCHOOL_ID,
          username: null,
          teacherIds: [],
          restoredAt: now,
          restoredBy: admin.uid,
          updatedAt: now,
          updatedBy: admin.uid,
          deletedAt: FieldValue.delete(),
          deletedBy: FieldValue.delete(),
          permanentDeleteInProgress: FieldValue.delete(),
          permanentDeleteStartedAt: FieldValue.delete(),
          permanentDeleteStartedBy: FieldValue.delete()
        })
      })
    } catch (error) {
      if (previousAuthDisabled) {
        await adminAuth.updateUser(userId, { disabled: true }).catch(rollbackError => {
          console.error('P4A restoreManagedUser individual Auth rollback failed', { userId, rollbackError })
        })
      }
      throw error
    }

    return {
      ok: true,
      userId,
      role: 'student',
      accountType: 'individual',
      schoolId: INDIVIDUAL_SCHOOL_ID,
      alreadyRestored: false
    }
  }

  return withManagedSchoolSeatLock(schoolId, async () => {
    const userRef = db.doc(`users/${userId}`)
    const userSnap = await userRef.get()
    if (!userSnap.exists) {
      throw new HttpsError('not-found', 'The selected user profile was not found.')
    }

    const profile = userSnap.data() || {}
    const role = permanentDeleteRoleOf(profile)
    if (!MANAGED_ACCOUNT_ROLES.has(role)) {
      throw new HttpsError(
        'failed-precondition',
        'This archived account does not have a restorable student or teacher role.'
      )
    }
    if (schoolIdOf(profile) !== schoolId) {
      throw new HttpsError('aborted', 'This account changed schools during restore. Refresh and try again.')
    }

    const activeSchool = await requireManagedAccountSchool(schoolId)
    const authUser = await authUserForManagedProfile(userId)
    const isArchived = profile.deleted === true || profile.status === 'deleted'

    // Idempotent repair path: an already-active profile already consumes its seat,
    // so only repair Firebase Auth here and do not reserve another seat.
    if (!isArchived) {
      if (profile.status !== 'approved' || !MANAGED_ACCOUNT_ROLES.has(profile.role)) {
        throw new HttpsError('failed-precondition', 'This account is not an archived managed account.')
      }

      if (authUser.disabled === true) {
        await adminAuth.updateUser(userId, { disabled: false })
      }

      return {
        ok: true,
        userId,
        role: profile.role,
        schoolId,
        alreadyRestored: true
      }
    }

    await assertManagedSeatAvailable(schoolId, activeSchool.school, role)

    const previousAuthDisabled = authUser.disabled === true
    if (authUser.disabled === true) {
      await adminAuth.updateUser(userId, { disabled: false })
    }

    try {
      const now = new Date().toISOString()
      await userRef.set({
        role,
        requestedRole: role,
        status: 'approved',
        deleted: false,
        restoredAt: now,
        restoredBy: admin.uid,
        updatedAt: now,
        updatedBy: admin.uid,
        deletedAt: FieldValue.delete(),
        deletedBy: FieldValue.delete(),
        permanentDeleteInProgress: FieldValue.delete(),
        permanentDeleteStartedAt: FieldValue.delete(),
        permanentDeleteStartedBy: FieldValue.delete()
      }, { merge: true })
    } catch (error) {
      if (previousAuthDisabled) {
        await adminAuth.updateUser(userId, { disabled: true }).catch(rollbackError => {
          console.error('Stage 19A restoreManagedUser Auth rollback failed', {
            userId,
            rollbackError
          })
        })
      }
      throw error
    }

    return {
      ok: true,
      userId,
      role,
      schoolId,
      alreadyRestored: false
    }
  })
  })
})
// Stage 18.2: account removal now has two distinct meanings. deleteManagedUser
// remains the reversible Archive action (soft delete + disabled Auth). Permanent
// deletion supports students plus already-archived teacher/legacy accounts. Student
// deletion removes student-owned data; teacher/account deletion removes the Auth
// identity/profile and active ownership links while preserving shared school content
// and historical academic records.
const STUDENT_PERMANENT_DELETE_COLLECTIONS = [
  { name: 'speakingAttempts', fields: ['studentId'] },
  { name: 'speakingAttemptUsage', fields: ['studentId'] },
  { name: 'speakingAttemptControls', fields: ['studentId'] },
  { name: 'studentAccess', fields: ['uid', 'studentId'] },
  { name: 'readingSubmissions', fields: ['uid', 'studentId'] },
  { name: 'listeningSubmissions', fields: ['uid', 'studentId'] },
  { name: 'vocabularySubmissions', fields: ['uid', 'studentId'] },
  { name: 'writingSubmissions', fields: ['uid', 'studentId'] },
  { name: 'mockSubmissions', fields: ['uid', 'studentId'] },
  { name: 'mockDrafts', fields: ['uid', 'studentId'] },
  { name: 'vocabularyDrafts', fields: ['uid', 'studentId'] },
  { name: 'scores', fields: ['uid', 'studentId'] },
  { name: 'submissionAttemptControls', fields: ['uid', 'studentId'] },
  { name: 'submissionAttemptHistory', fields: ['uid', 'studentId'] },
  { name: 'submissionAttemptRestarts', fields: ['uid', 'studentId'] },
  // P5A-1: remove learner AI permissions and credit audit with permanent deletion.
  { name: 'aiWritingStudentAccess', fields: ['uid', 'studentId'] },
  { name: 'aiWritingCreditOperations', fields: ['studentId'] },
  { name: 'aiWritingEvaluations', fields: ['uid', 'studentId'] },
  // P4D: permanent deletion also removes independent learning access and attempts.
  { name: 'selfStudyEntitlements', fields: ['userId'] },
  { name: 'selfStudyAttempts', fields: ['userId'] },
  { name: 'selfStudyReadingSlots', fields: ['userId'] },
  { name: 'selfStudyReadingSources', fields: ['userId'] }
]

// Canonical assignment membership lives in studentAccess, but old source/class
// documents may still contain student arrays from earlier tracker versions. Hard
// deletion removes those stale references without deleting shared content.
const STUDENT_LEGACY_REFERENCE_COLLECTIONS = [
  'speakingTasks',
  'classes',
  'readings',
  'listenings',
  'vocabularyTests',
  'writingHomeworks',
  'mockTests',
  'aiWritingSponsoredPolicies'
]

const STUDENT_LEGACY_REFERENCE_FIELDS = [
  'assignedTo',
  'studentIds',
  'assignedStudentIds',
  'assignedStudents'
]

// Teacher permanent deletion intentionally preserves shared institution content.
// Only active ownership/membership links are removed. createdBy / submission audit
// fields remain historical metadata and do not grant access by themselves.
const TEACHER_REFERENCE_CONFIG = [
  { name: 'users', scalarFields: ['teacherId'], arrayFields: ['teacherIds'] },
  { name: 'classes', scalarFields: ['teacherId'], arrayFields: ['teacherIds'] },
  { name: 'readings', scalarFields: ['teacherId'], arrayFields: ['teacherIds'] },
  { name: 'listenings', scalarFields: ['teacherId'], arrayFields: ['teacherIds'] },
  { name: 'vocabularyTests', scalarFields: ['teacherId'], arrayFields: ['teacherIds'] },
  { name: 'writingHomeworks', scalarFields: ['teacherId'], arrayFields: ['teacherIds'] },
  { name: 'mockTests', scalarFields: ['teacherId'], arrayFields: ['teacherIds'] }
]

async function getStudentOwnedRecordRefs(userId) {
  const byCollection = {}
  const allRefs = new Map()

  for (const config of STUDENT_PERMANENT_DELETE_COLLECTIONS) {
    const refs = new Map()

    for (const fieldName of config.fields) {
      const snap = await db.collection(config.name)
        .where(fieldName, '==', userId)
        .get()

      for (const docSnap of snap.docs) {
        refs.set(docSnap.ref.path, docSnap.ref)
        allRefs.set(docSnap.ref.path, docSnap.ref)
      }
    }

    byCollection[config.name] = Array.from(refs.values())
  }

  return {
    byCollection,
    allRefs: Array.from(allRefs.values())
  }
}

async function getStudentLegacyReferenceState(userId) {
  const docs = new Map()
  const counts = {}

  for (const collectionName of STUDENT_LEGACY_REFERENCE_COLLECTIONS) {
    const collectionDocs = new Map()

    for (const fieldName of STUDENT_LEGACY_REFERENCE_FIELDS) {
      const snap = await db.collection(collectionName)
        .where(fieldName, 'array-contains', userId)
        .get()

      for (const docSnap of snap.docs) {
        const key = docSnap.ref.path
        const existing = collectionDocs.get(key) || {
          ref: docSnap.ref,
          fields: new Set()
        }
        existing.fields.add(fieldName)
        collectionDocs.set(key, existing)
      }
    }

    counts[collectionName] = collectionDocs.size
    for (const [path, entry] of collectionDocs.entries()) {
      docs.set(path, entry)
    }
  }

  return {
    docs: Array.from(docs.values()),
    counts
  }
}

async function getTeacherReferenceState(userId) {
  const docs = new Map()
  const counts = {}

  for (const config of TEACHER_REFERENCE_CONFIG) {
    const collectionDocs = new Map()

    for (const fieldName of config.scalarFields || []) {
      const snap = await db.collection(config.name)
        .where(fieldName, '==', userId)
        .get()

      for (const docSnap of snap.docs) {
        const key = docSnap.ref.path
        const existing = collectionDocs.get(key) || {
          ref: docSnap.ref,
          scalarFields: new Set(),
          arrayFields: new Set()
        }
        existing.scalarFields.add(fieldName)
        collectionDocs.set(key, existing)
      }
    }

    for (const fieldName of config.arrayFields || []) {
      const snap = await db.collection(config.name)
        .where(fieldName, 'array-contains', userId)
        .get()

      for (const docSnap of snap.docs) {
        const key = docSnap.ref.path
        const existing = collectionDocs.get(key) || {
          ref: docSnap.ref,
          scalarFields: new Set(),
          arrayFields: new Set()
        }
        existing.arrayFields.add(fieldName)
        collectionDocs.set(key, existing)
      }
    }

    counts[config.name] = collectionDocs.size
    for (const [path, entry] of collectionDocs.entries()) {
      docs.set(path, entry)
    }
  }

  return {
    docs: Array.from(docs.values()),
    counts
  }
}

async function getUserStorageObjectCount(userId) {
  const bucket = getStorage().bucket(STORAGE_BUCKET_NAME)
  let count = 0

  const profile=(await db.doc(`users/${userId}`).get()).data()
  for (const prefixRoot of [...USER_STORAGE_PREFIXES,`speaking-private/${schoolIdOf(profile)}`]) {
    const [files] = await bucket.getFiles({ prefix: `${prefixRoot}/${userId}/` })
    count += files.length
  }

  return count
}

async function unlinkStudentLegacyReferences(entries, userId, adminUid) {
  const chunkSize = 300
  let updatedDocuments = 0

  for (let start = 0; start < entries.length; start += chunkSize) {
    const batch = db.batch()
    const chunk = entries.slice(start, start + chunkSize)

    for (const entry of chunk) {
      const update = {
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: adminUid
      }

      for (const fieldName of entry.fields) {
        update[fieldName] = FieldValue.arrayRemove(userId)
      }

      batch.update(entry.ref, update)
    }

    await batch.commit()
    updatedDocuments += chunk.length
  }

  return updatedDocuments
}

async function unlinkTeacherReferences(entries, userId, adminUid) {
  const chunkSize = 300
  let updatedDocuments = 0

  for (let start = 0; start < entries.length; start += chunkSize) {
    const batch = db.batch()
    const chunk = entries.slice(start, start + chunkSize)

    for (const entry of chunk) {
      const update = {
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: adminUid
      }

      for (const fieldName of entry.scalarFields) {
        update[fieldName] = ''
      }
      for (const fieldName of entry.arrayFields) {
        update[fieldName] = FieldValue.arrayRemove(userId)
      }

      batch.update(entry.ref, update)
    }

    await batch.commit()
    updatedDocuments += chunk.length
  }

  return updatedDocuments
}

function permanentDeleteRoleOf(profile) {
  const role = safeString(profile?.role || profile?.requestedRole || '', 40).trim().toLowerCase()
  return role || 'account'
}

async function getManagedUserPermanentDeletionState(userId) {
  const userRef = db.doc(`users/${userId}`)
  const userSnap = await userRef.get()

  if (!userSnap.exists) {
    throw new HttpsError('not-found', 'The selected user profile was not found.')
  }

  const profile = userSnap.data() || {}
  const managedRole = permanentDeleteRoleOf(profile)
  if (managedRole === 'admin') {
    throw new HttpsError('permission-denied', 'Admin accounts cannot be permanently deleted here.')
  }

  const isArchived = profile.deleted === true || profile.status === 'deleted'
  const profileUsername = normalizeManagedUsername(profile.username)
  const usernameMappingRef = profileUsername
    ? managedUsernameRef(schoolIdOf(profile), profileUsername)
    : null
  const usernameMappingSnap = usernameMappingRef
    ? await usernameMappingRef.get()
    : null
  const usernameMappingDocuments = usernameMappingSnap?.exists &&
    (usernameMappingSnap.data() || {}).uid === userId
    ? 1
    : 0

  if (managedRole !== 'student' && !isArchived) {
    throw new HttpsError(
      'failed-precondition',
      'Archive teacher or legacy accounts before permanently deleting them.'
    )
  }

  const shouldDeleteStudentData = managedRole === 'student' || managedRole === 'account'
  const shouldUnlinkTeacherRefs = managedRole === 'teacher' || managedRole === 'account'
  const shouldDeleteUserStorage = managedRole === 'student'

  const [records, legacyReferences, teacherReferences, storageObjectCount] = await Promise.all([
    shouldDeleteStudentData
      ? getStudentOwnedRecordRefs(userId)
      : Promise.resolve({ byCollection: {}, allRefs: [] }),
    shouldDeleteStudentData
      ? getStudentLegacyReferenceState(userId)
      : Promise.resolve({ docs: [], counts: {} }),
    shouldUnlinkTeacherRefs
      ? getTeacherReferenceState(userId)
      : Promise.resolve({ docs: [], counts: {} }),
    shouldDeleteUserStorage
      ? getUserStorageObjectCount(userId)
      : Promise.resolve(0)
  ])

  const recordCounts = Object.fromEntries(
    Object.entries(records.byCollection).map(([collectionName, refs]) => [
      collectionName,
      refs.length
    ])
  )

  const linkedRecordCount = Object.values(recordCounts)
    .reduce((sum, count) => sum + Number(count || 0), 0)

  const legacyReferenceCount = Object.values(legacyReferences.counts)
    .reduce((sum, count) => sum + Number(count || 0), 0)

  const teacherReferenceCount = Object.values(teacherReferences.counts)
    .reduce((sum, count) => sum + Number(count || 0), 0)

  return {
    userRef,
    userSnap,
    profile,
    managedRole,
    isArchived,
    records,
    legacyReferences,
    teacherReferences,
    storageObjectCount,
    recordCounts,
    linkedRecordCount,
    legacyReferenceCount,
    teacherReferenceCount,
    shouldDeleteUserStorage,
    usernameMappingRef,
    usernameMappingDocuments
  }
}

exports.getManagedUserDeletionPreview = onCall({ invoker: 'public' }, async request => {
  const admin = await requireAdmin(request)
  const data = request.data || {}
  const userId = assertDocumentId(data.userId, 'User ID')

  if (userId === admin.uid) {
    throw new HttpsError('permission-denied', 'You cannot permanently delete your own admin account.')
  }

  const state = await getManagedUserPermanentDeletionState(userId)
  const profile = state.profile

  return {
    ok: true,
    deletionMode: state.managedRole === 'student' ? 'student_full' : 'identity_preserve_history',
    user: {
      id: userId,
      uid: userId,
      name: safeString(profile.name || profile.fullName || '', 120).trim(),
      email: safeString(profile.email || '', 320).trim().toLowerCase(),
      role: state.managedRole,
      status: profile.status || '',
      deleted: profile.deleted === true,
      schoolId: schoolIdOf(profile)
    },
    collections: state.recordCounts,
    legacyReferences: state.legacyReferences.counts,
    teacherReferences: state.teacherReferences.counts,
    linkedFirestoreRecords: state.linkedRecordCount,
    legacyReferenceDocuments: state.legacyReferenceCount,
    teacherReferenceDocuments: state.teacherReferenceCount,
    storageObjects: state.storageObjectCount,
    usernameMappingDocuments: state.usernameMappingDocuments,
    firestoreProfileDocuments: 1,
    totalFirestoreDocumentsToDelete: state.linkedRecordCount + state.usernameMappingDocuments + 1,
    preservesSharedSchoolContent: state.managedRole !== 'student',
    preservesHistoricalAcademicRecords: state.managedRole !== 'student'
  }
})

// Self-study learners have no class, teacher or index membership, so removing one
// needs no school-wide cleanup. This path never edits school documents or files:
// an account that still has any school link is refused. Every other account stays
// behind the G1 quarantine in permanentlyDeleteManagedUser.
const SELF_STUDY_RECORD_COLLECTIONS = new Set([
  'selfStudyEntitlements', 'selfStudyAttempts', 'selfStudyReadingSlots', 'selfStudyReadingSources'
])

function isSelfStudyLearnerProfile(profile) {
  return profile?.role === 'student' && profile.accountType === 'individual' &&
    profile.schoolId === INDIVIDUAL_SCHOOL_ID
}

// Written only by selfStudySpeaking.
const selfStudyRecordings = uid => ({ prefix: `speaking-private/${INDIVIDUAL_SCHOOL_ID}/${uid}/` })
const countSelfStudyRecordings = async uid =>
  (await getStorage().bucket(STORAGE_BUCKET_NAME).getFiles(selfStudyRecordings(uid)))[0].length

async function assertNoSchoolLinks(state) {
  const { profile, userRef } = state
  const uid = userRef.id
  const access = db.doc(`mockResourceAccess/${uid}`)
  let linked = Boolean(profile.teacherId) ||
    (Array.isArray(profile.teacherIds) && profile.teacherIds.length > 0) ||
    state.legacyReferenceCount > 0 ||
    // School files. The learner's own Speaking recordings are not a school link.
    state.storageObjectCount > await countSelfStudyRecordings(uid) ||
    Object.entries(state.recordCounts)
      .some(([name, count]) => count > 0 && !SELF_STUDY_RECORD_COLLECTIONS.has(name))
  if (!linked) {
    const [root, ...found] = await Promise.all([
      access.get(),
      ...MOCK_RESOURCE_ACCESS_SUBCOLLECTIONS.map(name => access.collection(name).limit(1).get()),
      ...['messages', 'materials'].map(name =>
        db.collection(name).where('recipientIds', 'array-contains', uid).limit(1).get())
    ])
    linked = root.exists || found.some(snap => !snap.empty)
  }
  if (linked) {
    throw new HttpsError(
      'failed-precondition',
      'This self-study account is still linked to school records. Archive it instead.'
    )
  }
}

async function permanentlyDeleteSelfStudyLearner({ admin, userId, data, initialState }) {
  await assertNoSchoolLinks(initialState)
  const { userRef } = initialState
  const confirmedEmail = safeString(data.confirmEmail || '', 320).trim().toLowerCase()

  // Lock first, list second. Exam starts and grants read this profile inside
  // their own transactions, so each one either commits before the lock and is
  // listed below, or sees the lock and is refused.
  await db.runTransaction(async tx => {
    const [actorSnap, userSnap] = await tx.getAll(db.doc(`users/${admin.uid}`), userRef)
    const actor = actorSnap.data()
    if (actor?.role !== 'admin' || actor.status !== 'approved' || actor.deleted === true ||
        actor.archived === true || actor.permanentDeleteInProgress === true) {
      throw new HttpsError('permission-denied', 'Your admin permission has changed.')
    }
    const profile = userSnap.data()
    if (!isSelfStudyLearnerProfile(profile)) {
      throw new HttpsError('aborted', 'This account changed. Refresh and try again.')
    }
    const email = safeString(profile.email || '', 320).trim().toLowerCase()
    if (data.confirmPermanentDelete !== true || !email || confirmedEmail !== email) {
      throw new HttpsError(
        'failed-precondition',
        'Permanent account deletion requires explicit confirmation with the account email address.'
      )
    }
    tx.update(userRef, {
      deleted: true,
      status: 'deleted',
      permanentDeleteInProgress: true,
      permanentDeleteStartedAt: profile.permanentDeleteStartedAt || FieldValue.serverTimestamp(),
      permanentDeleteStartedBy: profile.permanentDeleteStartedBy || admin.uid,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: admin.uid
    })
  })

  const state = await getManagedUserPermanentDeletionState(userId)
  await assertNoSchoolLinks(state)

  let deletedAuthUser = true
  try {
    await adminAuth.deleteUser(userId)
  } catch (error) {
    if (!isAuthUserNotFound(error)) throw error
    deletedAuthUser = false
  }

  // Recordings first: if this stops half-way, the records still show what is left.
  // An upload that was running is refused by the lock and removes its own file.
  const deletedStorageObjects = await countSelfStudyRecordings(userId)
  await getStorage().bucket(STORAGE_BUCKET_NAME).deleteFiles(selfStudyRecordings(userId))

  // Only the four self-study collections. School files and records are never
  // touched: an account that has any was refused above.
  const deletedCollectionRecords = {}
  for (const collectionName of SELF_STUDY_RECORD_COLLECTIONS) {
    const refs = state.records.byCollection[collectionName]
    deletedCollectionRecords[collectionName] = await deleteDocumentRefsInBatches(refs)
  }
  if (state.usernameMappingDocuments > 0 && state.usernameMappingRef) {
    await state.usernameMappingRef.delete()
  }

  // The profile goes last, so an interrupted deletion stays visible and can be
  // repeated. Nothing may lift the lock; if it is gone anyway, keep the profile.
  await db.runTransaction(async tx => {
    const profile = (await tx.get(userRef)).data()
    if (!isSelfStudyLearnerProfile(profile) || profile.permanentDeleteInProgress !== true) {
      throw new HttpsError('aborted', 'This account changed during deletion. Refresh and try again.')
    }
    tx.delete(userRef)
  })

  return {
    ok: true,
    userId,
    role: 'student',
    deletionMode: 'student_full',
    schoolId: INDIVIDUAL_SCHOOL_ID,
    deletedAuthUser,
    authUserAlreadyMissing: !deletedAuthUser,
    deletedStorageObjects,
    deletedMockResourceAccess: 0,
    updatedLegacyReferenceDocuments: 0,
    updatedTeacherReferenceDocuments: 0,
    deletedCollectionRecords,
    deletedUserProfile: true,
    preservedSharedSchoolContent: false,
    preservedHistoricalAcademicRecords: false
  }
}

exports.permanentlyDeleteManagedUser = onCall({ invoker: 'public' }, async request => {
  const admin = await requireAdmin(request)
  const data = request.data || {}
  const userId = assertDocumentId(data.userId, 'User ID')

  if (userId === admin.uid) {
    throw new HttpsError('permission-denied', 'You cannot permanently delete your own admin account.')
  }

  const state = await getManagedUserPermanentDeletionState(userId)
  const profile = state.profile
  if (isSelfStudyLearnerProfile(profile)) {
    return permanentlyDeleteSelfStudyLearner({ admin, userId, data, initialState: state })
  }
  return withG1AuthorityLease({ db, FieldValue, HttpsError,
    schoolId: schoolIdOf(profile), actorUid: admin.uid, operation: 'permanentlyDeleteManagedUser'
  }, async () => {
  const profileEmail = safeString(profile.email || '', 320).trim().toLowerCase()
  const confirmedEmail = safeString(data.confirmEmail || '', 320).trim().toLowerCase()

  if (
    data.confirmPermanentDelete !== true ||
    !profileEmail ||
    confirmedEmail !== profileEmail
  ) {
    throw new HttpsError(
      'failed-precondition',
      'Permanent account deletion requires explicit confirmation with the account email address.'
    )
  }

  // Fail closed before the first destructive operation. This also makes retries
  // safe if Auth or Firestore cleanup is interrupted halfway through.
  await state.userRef.set({
    deleted: true,
    status: 'deleted',
    permanentDeleteInProgress: true,
    permanentDeleteStartedAt: profile.permanentDeleteStartedAt || FieldValue.serverTimestamp(),
    permanentDeleteStartedBy: profile.permanentDeleteStartedBy || admin.uid,
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: admin.uid
  }, { merge: true })

  let authDeleted = false
  let authAlreadyMissing = false
  try {
    await adminAuth.deleteUser(userId)
    authDeleted = true
  } catch (error) {
    if (isAuthUserNotFound(error)) {
      authAlreadyMissing = true
    } else {
      throw error
    }
  }

  const deletedStorageObjects = state.shouldDeleteUserStorage
    ? await deleteStorageForUsers([userId])
    : 0
  const deletedMockResourceAccess = await deleteMockResourceAccessForUsers([userId])
  const updatedLegacyReferenceDocuments = await unlinkStudentLegacyReferences(
    state.legacyReferences.docs,
    userId,
    admin.uid
  )
  const updatedTeacherReferenceDocuments = await unlinkTeacherReferences(
    state.teacherReferences.docs,
    userId,
    admin.uid
  )

  const deletedCollectionRecords = {}
  for (const [collectionName, refs] of Object.entries(state.records.byCollection)) {
    deletedCollectionRecords[collectionName] = await deleteDocumentRefsInBatches(refs)
  }

  if (state.usernameMappingDocuments > 0 && state.usernameMappingRef) {
    await state.usernameMappingRef.delete()
  }

  // The profile is deleted last so an interrupted operation remains visible and
  // retryable to the platform admin until linked cleanup has completed.
  await state.userRef.delete()

  return {
    ok: true,
    userId,
    role: state.managedRole,
    deletionMode: state.managedRole === 'student' ? 'student_full' : 'identity_preserve_history',
    schoolId: schoolIdOf(profile),
    deletedAuthUser: authDeleted,
    authUserAlreadyMissing: authAlreadyMissing,
    deletedStorageObjects,
    deletedMockResourceAccess,
    updatedLegacyReferenceDocuments,
    updatedTeacherReferenceDocuments,
    deletedCollectionRecords,
    deletedUserProfile: true,
    preservedSharedSchoolContent: state.managedRole !== 'student',
    preservedHistoricalAcademicRecords: state.managedRole !== 'student'
  }
  })
})
// Stage 18C: class membership may still be authored through the existing client
// class workflow, but privileged student-profile teacherIds links are server-only.
// This callable never changes a student's schoolId; it validates that the teacher
// and every student already belong to the requested school before adding links.
exports.syncManagedClassStudentLinks = onCall(async request => {
  const admin = await requireAdmin(request)
  const data = request.data || {}
  const schoolId = normalizeSchoolId(data.schoolId)
  const teacherId = assertDocumentId(data.teacherId, 'Teacher ID')
  const studentIds = assertStudentUidList(data.studentIds || [])
  return withG1AuthorityLease({ db, FieldValue, HttpsError,
    schoolId: schoolId, actorUid: admin.uid, operation: 'syncManagedClassStudentLinks'
  }, async () => {

  const schoolSnap = await db.doc(`schools/${schoolId}`).get()
  if (!schoolSnap.exists) {
    throw new HttpsError('failed-precondition', 'The selected school does not exist.')
  }

  const teacherRef = db.doc(`users/${teacherId}`)
  const teacherSnap = await teacherRef.get()
  if (!teacherSnap.exists) {
    throw new HttpsError('not-found', 'The selected teacher profile was not found.')
  }

  const teacherProfile = teacherSnap.data() || {}
  if (
    teacherProfile.role !== 'teacher' ||
    teacherProfile.status !== 'approved' ||
    teacherProfile.deleted === true
  ) {
    throw new HttpsError('failed-precondition', 'The selected teacher account is not active.')
  }
  if (schoolIdOf(teacherProfile) !== schoolId) {
    throw new HttpsError('failed-precondition', 'The selected teacher belongs to a different school.')
  }

  if (studentIds.length === 0) {
    return { ok: true, schoolId, teacherId, updatedStudents: 0 }
  }

  const studentRefs = studentIds.map(uid => db.doc(`users/${uid}`))
  const studentSnaps = await db.getAll(...studentRefs)

  studentSnaps.forEach((studentSnap, index) => {
    if (!studentSnap.exists) {
      throw new HttpsError('not-found', `Student profile ${studentIds[index]} was not found.`)
    }

    const studentProfile = studentSnap.data() || {}
    if (
      studentProfile.role !== 'student' ||
      studentProfile.status !== 'approved' ||
      studentProfile.deleted === true
    ) {
      throw new HttpsError('failed-precondition', 'Every selected student must be an active student account.')
    }
    if (schoolIdOf(studentProfile) !== schoolId) {
      throw new HttpsError('failed-precondition', 'A selected student belongs to a different school.')
    }
  })

  const batch = db.batch()
  const now = new Date().toISOString()
  studentRefs.forEach(studentRef => {
    batch.set(studentRef, {
      teacherIds: FieldValue.arrayUnion(teacherId),
      updatedAt: now,
      updatedBy: admin.uid
    }, { merge: true })
  })
  await batch.commit()

  return {
    ok: true,
    schoolId,
    teacherId,
    updatedStudents: studentRefs.length
  }
  })
})
function assertStudentUidList(value) {
  if (!Array.isArray(value)) {
    throw new HttpsError('invalid-argument', 'Student IDs must be an array.')
  }
  if (value.length > 250) {
    throw new HttpsError('invalid-argument', 'Too many students were selected at once.')
  }

  return uniqueStrings(value).map(uid => assertDocumentId(uid, 'Student ID'))
}

// P1A: school-scoped class foundation. This layer is intentionally additive in
// P1A: existing class documents are not migrated and current client class writes
// remain untouched until P1B. The callables below establish the server-authoritative
// create/update/archive/delete boundary and a read-only audit used to plan the
// legacy schoolId backfill safely.
function normalizeManagedClassName(value) {
  const name = safeString(value, 120).trim()
  if (name.length < 1) {
    throw new HttpsError('invalid-argument', 'Class name is required.')
  }
  return name
}

function normalizeManagedClassDescription(value) {
  return safeString(value, 1000).trim()
}

function normalizeManagedClassColor(value) {
  const color = safeString(value, 30).trim().toLowerCase()
  return MANAGED_CLASS_COLORS.has(color) ? color : 'purple'
}

function storedSchoolIdOf(data) {
  return typeof data?.schoolId === 'string' && data.schoolId.trim()
    ? data.schoolId.trim().toLowerCase()
    : ''
}

function managedClassTeacherId(data) {
  const direct = safeString(data?.teacherId, 1500).trim()
  if (direct) return direct
  const teacherIds = uniqueStrings(data?.teacherIds)
  return teacherIds[0] || ''
}

function isManagedSystemClass(data) {
  const normalizedName = safeString(data?.name, 120).trim().toLowerCase()
  return normalizedName === 'all' || data?.system === true || data?.isSystem === true
}

function managerCanManageClass(manager, classData) {
  if (manager.profile.role === 'admin') return true
  if (manager.profile.role !== 'teacher') return false

  const classTeacherId = managedClassTeacherId(classData)
  // P0-B2A: only the current class teacher, never a historic creator/list,
  // can mutate managed class membership. Admin access stays separate above.
  return schoolIdOf(classData) === schoolIdOf(manager.profile)
    && classTeacherId === manager.uid
}

async function requireManagedClassSchoolActive(value) {
  const schoolId = normalizeSchoolId(value)
  const schoolSnap = await db.doc(`schools/${schoolId}`).get()
  if (!schoolSnap.exists) {
    throw new HttpsError('failed-precondition', 'The selected class school does not exist.')
  }

  const school = schoolSnap.data() || {}
  if (school.status !== 'active') {
    throw new HttpsError('failed-precondition', 'The selected class school is inactive.')
  }

  return { schoolId, school }
}

async function requireManagedClassTeacher(teacherId, schoolId) {
  const uid = assertDocumentId(teacherId, 'Teacher ID')
  const snap = await db.doc(`users/${uid}`).get()
  if (!snap.exists) {
    throw new HttpsError('not-found', 'The selected teacher profile was not found.')
  }

  const profile = snap.data() || {}
  if (
    profile.role !== 'teacher' ||
    profile.status !== 'approved' ||
    profile.deleted === true
  ) {
    throw new HttpsError('failed-precondition', 'The selected teacher account is not active.')
  }

  if (schoolIdOf(profile) !== schoolId) {
    throw new HttpsError('failed-precondition', 'The selected teacher belongs to a different school.')
  }

  return { uid, profile }
}

async function requireManagedClassStudents(studentIds, schoolId) {
  if (studentIds.length === 0) return []

  const refs = studentIds.map(uid => db.doc(`users/${uid}`))
  const snaps = await db.getAll(...refs)
  const students = []

  for (let index = 0; index < snaps.length; index++) {
    const snap = snaps[index]
    const uid = studentIds[index]

    if (!snap.exists) {
      throw new HttpsError('not-found', `Student profile ${uid} was not found.`)
    }

    const profile = snap.data() || {}
    if (
      profile.role !== 'student' ||
      profile.status !== 'approved' ||
      profile.deleted === true ||
      accountTypeOf(profile) !== 'institution'
    ) {
      throw new HttpsError('failed-precondition', 'Every selected student must be an active student account.')
    }

    if (schoolIdOf(profile) !== schoolId) {
      throw new HttpsError('failed-precondition', 'A selected student belongs to a different school.')
    }

    students.push({ uid, ref: snap.ref, profile })
  }

  return students
}

function managedClassAuditItem(docSnap, userMap, schoolIds) {
  const data = docSnap.data() || {}
  const storedSchoolId = storedSchoolIdOf(data)
  const effectiveSchoolId = storedSchoolId || DEFAULT_SCHOOL_ID
  const teacherId = managedClassTeacherId(data)
  const teacherProfile = teacherId ? userMap.get(teacherId) || null : null
  const teacherSchoolId = teacherProfile ? schoolIdOf(teacherProfile) : ''
  const studentIds = uniqueStrings(data.studentIds)

  let missingStudentRefs = 0
  let inactiveStudentRefs = 0
  let crossSchoolStudentRefs = 0
  const observedStudentSchools = new Set()

  for (const studentId of studentIds) {
    const profile = userMap.get(studentId)
    if (!profile) {
      missingStudentRefs++
      continue
    }

    const studentSchoolId = schoolIdOf(profile)
    observedStudentSchools.add(studentSchoolId)

    if (
      profile.role !== 'student' ||
      profile.status !== 'approved' ||
      profile.deleted === true
    ) {
      inactiveStudentRefs++
    }

    if (studentSchoolId !== effectiveSchoolId) {
      crossSchoolStudentRefs++
    }
  }

  const teacherMissing = Boolean(teacherId) && !teacherProfile
  const teacherInactive = Boolean(teacherProfile) && (
    teacherProfile.role !== 'teacher' ||
    teacherProfile.status !== 'approved' ||
    teacherProfile.deleted === true
  )
  const teacherSchoolMismatch = Boolean(teacherProfile) && teacherSchoolId !== effectiveSchoolId
  const schoolRecordMissing = !schoolIds.has(effectiveSchoolId)

  let inferredSchoolId = storedSchoolId
  let inferenceSource = storedSchoolId ? 'stored' : ''

  if (!storedSchoolId && teacherProfile && teacherSchoolId) {
    inferredSchoolId = teacherSchoolId
    inferenceSource = 'teacher'
  } else if (!storedSchoolId && observedStudentSchools.size === 1) {
    inferredSchoolId = Array.from(observedStudentSchools)[0]
    inferenceSource = 'students'
  } else if (!storedSchoolId && observedStudentSchools.size === 0) {
    inferredSchoolId = DEFAULT_SCHOOL_ID
    inferenceSource = 'legacy-default'
  }

  const inferredSchoolExists = Boolean(inferredSchoolId) && schoolIds.has(inferredSchoolId)
  const teacherCompatibleWithInference = !teacherProfile || !inferredSchoolId || teacherSchoolId === inferredSchoolId
  const studentsCompatibleWithInference = !inferredSchoolId || Array.from(observedStudentSchools).every(
    schoolId => schoolId === inferredSchoolId
  )

  const safeAutoBackfill = !storedSchoolId && Boolean(inferredSchoolId) && inferredSchoolExists &&
    teacherCompatibleWithInference && studentsCompatibleWithInference

  const needsManualReview =
    schoolRecordMissing ||
    teacherMissing ||
    teacherInactive ||
    teacherSchoolMismatch ||
    missingStudentRefs > 0 ||
    inactiveStudentRefs > 0 ||
    crossSchoolStudentRefs > 0 ||
    (!storedSchoolId && !safeAutoBackfill)

  return {
    classId: docSnap.id,
    name: safeString(data.name, 120),
    archived: data.archived === true,
    system: isManagedSystemClass(data),
    storedSchoolId: storedSchoolId || null,
    effectiveSchoolId,
    missingSchoolId: !storedSchoolId,
    schoolRecordMissing,
    teacherId: teacherId || null,
    teacherMissing,
    teacherInactive,
    teacherSchoolId: teacherSchoolId || null,
    teacherSchoolMismatch,
    studentCount: studentIds.length,
    missingStudentRefs,
    inactiveStudentRefs,
    crossSchoolStudentRefs,
    observedStudentSchools: Array.from(observedStudentSchools).sort(),
    inferredSchoolId: inferredSchoolId || null,
    inferenceSource: inferenceSource || null,
    safeAutoBackfill,
    needsManualReview
  }
}

exports.getManagedClassAudit = onCall({ invoker: 'public' }, async request => {
  await requireAdmin(request)

  const [classSnap, userSnap, schoolSnap] = await Promise.all([
    db.collection('classes').get(),
    db.collection('users').get(),
    db.collection('schools').get()
  ])

  const userMap = new Map(
    userSnap.docs.map(docSnap => [docSnap.id, docSnap.data() || {}])
  )
  const schoolIds = new Set(schoolSnap.docs.map(docSnap => docSnap.id))
  const classes = classSnap.docs
    .map(docSnap => managedClassAuditItem(docSnap, userMap, schoolIds))
    .sort((a, b) => a.name.localeCompare(b.name) || a.classId.localeCompare(b.classId))

  const summary = classes.reduce((acc, item) => {
    acc.total++
    if (item.archived) acc.archived++
    if (item.system) acc.system++
    if (item.missingSchoolId) acc.missingSchoolId++
    if (item.schoolRecordMissing) acc.schoolRecordMissing++
    if (item.teacherMissing) acc.teacherMissing++
    if (item.teacherInactive) acc.teacherInactive++
    if (item.teacherSchoolMismatch) acc.teacherSchoolMismatch++
    acc.missingStudentRefs += item.missingStudentRefs
    acc.inactiveStudentRefs += item.inactiveStudentRefs
    acc.crossSchoolStudentRefs += item.crossSchoolStudentRefs
    if (item.safeAutoBackfill) acc.safeAutoBackfill++
    if (item.needsManualReview) acc.needsManualReview++
    return acc
  }, {
    total: 0,
    archived: 0,
    system: 0,
    missingSchoolId: 0,
    schoolRecordMissing: 0,
    teacherMissing: 0,
    teacherInactive: 0,
    teacherSchoolMismatch: 0,
    missingStudentRefs: 0,
    inactiveStudentRefs: 0,
    crossSchoolStudentRefs: 0,
    safeAutoBackfill: 0,
    needsManualReview: 0
  })

  return {
    ok: true,
    schemaVersion: MANAGED_CLASS_SCHEMA_VERSION,
    defaultSchoolId: DEFAULT_SCHOOL_ID,
    summary,
    classes
  }
})

const { mutateManagedClassSecure } = require('./lib/p0bManagedClassSecureWriter')
const { requireCurrentTeacherAcademicStudent } = require('./lib/p0bCurrentAcademicAccess')

// Step804: keep the three legacy names exported so targeted deployments never
// accidentally remove them, but make any *future deployment* of these exports
// reject every mutation. Production's older revisions remain unsafe until the
// separately authorized freeze/drain/retirement cutover completes.
// A stale browser must fail closed even after the V2 gate is eventually opened.
function retiredManagedClassEndpoint() {
  return onCall({ invoker: 'public' }, async () => {
    throw new HttpsError('failed-precondition',
      'This class management endpoint has been retired. Please reload the application.')
  })
}
exports.saveManagedClass = retiredManagedClassEndpoint()
exports.setManagedClassArchived = retiredManagedClassEndpoint()
exports.deleteManagedClass = retiredManagedClassEndpoint()

// V2 endpoints preserve the existing client request/response contract and use
// the Step786 transaction-authorized, default-deny maintenance gate.
exports.saveManagedClassV2 = onCall({ invoker: 'public' }, async request => {
  const manager = await requireAssignmentManager(request)
  const data = request.data || {}
  const classId = data.classId ? assertDocumentId(data.classId, 'Class ID') : ''
  const name = normalizeManagedClassName(data.name)
  const description = normalizeManagedClassDescription(data.description)
  const color = normalizeManagedClassColor(data.color)
  const studentIds = assertStudentUidList(data.studentIds || [])

  const classRef = classId
    ? db.doc(`classes/${classId}`)
    : db.collection('classes').doc()
  const existingSnap = classId ? await classRef.get() : null

  if (classId && !existingSnap.exists) {
    throw new HttpsError('not-found', 'The selected class no longer exists.')
  }

  const existing = existingSnap?.exists ? (existingSnap.data() || {}) : null

  // R99-R3: reject stale edit forms before the secure transaction.
  // The existing writer also checks Firestore updateTime inside its transaction.
  if (existing) {
    if (typeof data.baseUpdatedAt !== 'string' ||
        !data.baseUpdatedAt ||
        typeof existing.updatedAt !== 'string' ||
        data.baseUpdatedAt !== existing.updatedAt) {
      throw new HttpsError('aborted',
        'This class changed after you opened it. Reload the class before saving.')
    }
  }

  if (existing && !managerCanManageClass(manager, existing)) {
    throw new HttpsError('permission-denied', 'You cannot manage this class.')
  }

  let schoolId = ''
  if (existing) {
    schoolId = schoolIdOf(existing)
    if (data.schoolId !== undefined && normalizeSchoolId(data.schoolId) !== schoolId) {
      throw new HttpsError('failed-precondition', 'A class cannot be moved to another school. Create a new class instead.')
    }
  } else if (manager.profile.role === 'admin') {
    schoolId = normalizeSchoolId(data.schoolId)
  } else {
    schoolId = schoolIdOf(manager.profile)
    if (data.schoolId !== undefined && normalizeSchoolId(data.schoolId) !== schoolId) {
      throw new HttpsError('permission-denied', 'Teachers can only create classes in their own school.')
    }
  }

  await requireManagedClassSchoolActive(schoolId)

  let teacherId = ''
  if (existing) {
    const existingTeacherId = managedClassTeacherId(existing)
    if (existingTeacherId) {
      teacherId = existingTeacherId
      if (data.teacherId !== undefined && assertDocumentId(data.teacherId, 'Teacher ID') !== teacherId) {
        throw new HttpsError('failed-precondition', 'The class teacher is locked after creation. Create a new class for a different teacher.')
      }
    } else if (manager.profile.role === 'teacher') {
      teacherId = manager.uid
    } else if (data.teacherId) {
      teacherId = assertDocumentId(data.teacherId, 'Teacher ID')
    }
  } else if (manager.profile.role === 'teacher') {
    teacherId = manager.uid
  } else {
    teacherId = assertDocumentId(data.teacherId, 'Teacher ID')
  }

  if (!teacherId && !(existing && isManagedSystemClass(existing))) {
    throw new HttpsError('invalid-argument', 'A teacher is required for this class.')
  }

  if (manager.profile.role === 'teacher' && teacherId !== manager.uid) {
    throw new HttpsError('permission-denied', 'Teachers can only manage their own class assignment.')
  }

  if (teacherId) {
    await requireManagedClassTeacher(teacherId, schoolId)
  }
  const students = await requireManagedClassStudents(studentIds, schoolId)

  const now = new Date().toISOString()
  const payload = {
    name,
    description,
    color,
    studentIds,
    teacherId,
    teacherIds: teacherId ? [teacherId] : [],
    schoolId,
    classSchemaVersion: MANAGED_CLASS_SCHEMA_VERSION,
    createdBy: existing?.createdBy || manager.uid,
    createdAt: existing?.createdAt || now,
    updatedBy: manager.uid,
    updatedAt: now,
    archived: existing?.archived === true
  }

  // Step786: ALL class changes (including teacherless system classes) use
  // one transaction that checks live actor, school, roster, class version and
  // server-owned maintenance gate. Existing revision in-flight writes remain a
  // separate cutover concern and are NOT made safe by this new gate alone.
  const mutation = await mutateManagedClassSecure({
    db, FieldValue, HttpsError, classRef, teacherId, schoolId,
    operation: existing ? 'edit' : 'create', payload,
    expectedClassUpdateTime: existingSnap?.exists ? existingSnap.updateTime : null,
    actorUid: manager.uid, now
  })

  return {
    ok: true,
    created: !existing,
    class: {
      classId: classRef.id,
      ...mutation.class
    }
  }
})

exports.setManagedClassArchivedV2 = onCall({ invoker: 'public' }, async request => {
  const manager = await requireAssignmentManager(request)
  const data = request.data || {}
  const classId = assertDocumentId(data.classId, 'Class ID')
  const archived = data.archived === true
  const classRef = db.doc(`classes/${classId}`)
  const classSnap = await classRef.get()

  if (!classSnap.exists) {
    throw new HttpsError('not-found', 'The selected class no longer exists.')
  }

  const classData = classSnap.data() || {}
  if (!managerCanManageClass(manager, classData)) {
    throw new HttpsError('permission-denied', 'You cannot manage this class.')
  }
  if (isManagedSystemClass(classData)) {
    throw new HttpsError('failed-precondition', 'The ALL/system class cannot be archived.')
  }

  const teacherId = managedClassTeacherId(classData)
  const update = { archived, updatedBy: manager.uid, updatedAt: new Date().toISOString() }
  await mutateManagedClassSecure({
    db, FieldValue, HttpsError, classRef, teacherId, schoolId: schoolIdOf(classData),
    operation: 'archive', payload: update, expectedClassUpdateTime: classSnap.updateTime,
    actorUid: manager.uid, now: update.updatedAt
  })

  return { ok: true, classId, archived }
})

exports.deleteManagedClassV2 = onCall({ invoker: 'public' }, async request => {
  const manager = await requireAssignmentManager(request)
  const data = request.data || {}
  const classId = assertDocumentId(data.classId, 'Class ID')
  const classRef = db.doc(`classes/${classId}`)
  const classSnap = await classRef.get()

  if (!classSnap.exists) {
    return { ok: true, classId, alreadyDeleted: true }
  }

  const classData = classSnap.data() || {}
  if (!managerCanManageClass(manager, classData)) {
    throw new HttpsError('permission-denied', 'You cannot manage this class.')
  }
  if (isManagedSystemClass(classData)) {
    throw new HttpsError('failed-precondition', 'The ALL/system class cannot be permanently deleted.')
  }

  const teacherId = managedClassTeacherId(classData)
  await mutateManagedClassSecure({
    db, FieldValue, HttpsError, classRef, teacherId, schoolId: schoolIdOf(classData),
    operation: 'delete', expectedClassUpdateTime: classSnap.updateTime,
    actorUid: manager.uid
  })

  return {
    ok: true,
    classId,
    alreadyDeleted: false,
    preservedStudents: true,
    preservedAssignments: true,
    preservedSubmissions: true
  }
})

function normalizeManagedAssignmentSnapshotItems(value) {
  if (!Array.isArray(value)) {
    throw new HttpsError('invalid-argument', 'Content items must be an array.')
  }
  if (value.length > 400) {
    throw new HttpsError('invalid-argument', 'Too many content items were requested at once.')
  }

  const items = []
  const seen = new Set()

  for (const rawItem of value) {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      throw new HttpsError('invalid-argument', 'Each content item must be an object.')
    }

    const config = accessContentConfigFor(rawItem.contentType)
    const contentId = assertDocumentId(rawItem.contentId, 'Content ID')
    const key = `${config.contentType}:${contentId}`

    if (seen.has(key)) continue
    seen.add(key)
    items.push({
      key,
      contentType: config.contentType,
      sourceCollection: config.sourceCollection,
      contentId
    })
  }

  return items
}

function managerCanManageSource(manager, source) {
  if (manager.profile.role === 'admin') return true
  return schoolIdOf(source) === schoolIdOf(manager.profile)
    && teacherIdsOf(source).includes(manager.uid)
}

async function loadAssignableStudents(studentIds, schoolId) {
  if (studentIds.length === 0) return []

  const refs = studentIds.map(uid => db.doc(`users/${uid}`))
  const snaps = await db.getAll(...refs)
  const students = []

  for (let index = 0; index < snaps.length; index++) {
    const snap = snaps[index]
    const uid = studentIds[index]
    if (!snap.exists) {
      throw new HttpsError('failed-precondition', `Student ${uid} no longer exists.`)
    }

    const profile = snap.data() || {}
    if (
      profile.role !== 'student' ||
      profile.status !== 'approved' ||
      profile.deleted === true ||
      accountTypeOf(profile) !== 'institution' ||
      schoolIdOf(profile) !== schoolId
    ) {
      throw new HttpsError(
        'failed-precondition',
        `Student ${uid} is not an active student in this school.`
      )
    }

    students.push({ uid, profile })
  }

  return students
}

async function commitAccessOperations(operations) {
  const chunkSize = 400
  for (let start = 0; start < operations.length; start += chunkSize) {
    const batch = db.batch()
    for (const operation of operations.slice(start, start + chunkSize)) {
      if (operation.type === 'delete') {
        batch.delete(operation.ref)
      } else {
        batch.set(operation.ref, operation.data, { merge: true })
      }
    }
    await batch.commit()
  }
}

async function requireActiveStudentAccess({
  student,
  contentType,
  contentId,
  sourceCollection
}) {
  const ref = db.doc(`studentAccess/${studentAccessId(student.uid, contentType, contentId)}`)
  const snap = await ref.get()

  if (!snap.exists) {
    throw new HttpsError('permission-denied', 'This homework is not assigned to you.')
  }

  const access = snap.data() || {}
  if (
    access.uid !== student.uid ||
    access.contentType !== contentType ||
    access.contentId !== contentId ||
    access.sourceCollection !== sourceCollection ||
    access.status !== 'active' ||
    schoolIdOf(access) !== schoolIdOf(student.profile)
  ) {
    throw new HttpsError('permission-denied', 'This homework is no longer available.')
  }

  return access
}

async function requireAvailableStudentSource({
  source,
  student,
  contentType,
  contentId,
  sourceCollection
}) {
  if (!source) throw new HttpsError('not-found', 'Homework was not found.')

  const access = await requireActiveStudentAccess({
    student,
    contentType,
    contentId,
    sourceCollection
  })

  // A still-active status never overrides the independent Admin hide lock.
  if (source.archived === true || access.adminHidden === true ||
      access.accessType !== 'assignment') {
    throw new HttpsError('permission-denied', 'This homework is no longer available.')
  }

  if (
    schoolIdOf(source) !== schoolIdOf(student.profile) ||
    schoolIdOf(source) !== schoolIdOf(access)
  ) {
    throw new HttpsError('permission-denied', 'This homework belongs to another school.')
  }

  return access
}

async function getSource(collectionName, id) {
  const safeId = assertDocumentId(id)
  const snap = await db.doc(`${collectionName}/${safeId}`).get()
  if (!snap.exists) throw new HttpsError('not-found', 'Homework was not found.')
  return { ...snap.data(), id: snap.id }
}

async function writeProjection(config, id, source) {
  const publicRef = db.doc(`${config.publicCollection}/${id}`)
  const projected = config.sanitizer({ id, ...source })
  delete projected.id
  await publicRef.set({
    ...projected,
    sourceId: id,
    projectionUpdatedAt: new Date().toISOString()
  })
}

async function mirrorWrite(event, config) {
  const after = event.data?.after
  const id = event.params?.id
  if (!id) return

  if (!after?.exists) {
    await Promise.all([
      db.doc(`${config.publicCollection}/${id}`).delete().catch(() => {}),
      cleanupStudentAccessForDeletedContent({
        contentType: config.contentType,
        sourceCollection: config.sourceCollection,
        contentId: id
      })
    ])
    return
  }

  await writeProjection(config, id, after.data() || {})
}

exports.mirrorReadingForStudents = onDocumentWritten({ document: 'readings/{id}', region: 'europe-west1' }, event =>
  mirrorWrite(event, OBJECTIVE_CONFIG.reading)
)

exports.mirrorListeningForStudents = onDocumentWritten({ document: 'listenings/{id}', region: 'europe-west1' }, event =>
  mirrorWrite(event, OBJECTIVE_CONFIG.listening)
)

exports.mirrorVocabularyForStudents = onDocumentWritten({ document: 'vocabularyTests/{id}', region: 'europe-west1' }, event =>
  mirrorWrite(event, OBJECTIVE_CONFIG.vocabulary)
)

// Stage 16G-I3: keep these deployed trigger names during the transition, but
// retire legacy assignment-array syncing. They now clean canonical access only
// when the source content is physically deleted.
exports.syncWritingStudentAccess = onDocumentWritten({ document: 'writingHomeworks/{id}', region: 'europe-west1' }, event =>
  cleanupStudentAccessOnSourceDelete(event, 'writing', 'writingHomeworks')
)

exports.syncMockStudentAccess = onDocumentWritten({ document: 'mockTests/{id}', region: 'europe-west1' }, event =>
  cleanupStudentAccessOnSourceDelete(event, 'mock', 'mockTests')
)

// Stage 16G-B2: canonical assignment reader for staff edit screens. This keeps
// assignment UI state sourced from studentAccess instead of stale legacy arrays.
async function readContentStudentAccess(request) {
  const manager = await requireAssignmentManager(request)
  const data = request.data || {}
  const config = accessContentConfigFor(data.contentType)
  const contentId = assertDocumentId(data.contentId, 'Content ID')
  const source = await getSource(config.sourceCollection, contentId)

  if (!managerCanManageSource(manager, source)) {
    throw new HttpsError('permission-denied', 'You cannot view assignments for this content.')
  }

  const sourceSchoolId = schoolIdOf(source)
  const currentSnap = await db.collection('studentAccess')
    .where('contentId', '==', contentId)
    .get()

  const studentIds = []
  for (const docSnap of currentSnap.docs) {
    const access = docSnap.data() || {}
    if (
      access.contentType === config.contentType &&
      access.sourceCollection === config.sourceCollection &&
      schoolIdOf(access) === sourceSchoolId &&
      access.accessType === 'assignment' &&
      typeof access.uid === 'string' &&
      access.uid
    ) {
      studentIds.push(access.uid)
    }
  }

  return {
    ok: true,
    contentType: config.contentType,
    contentId,
    studentIds: uniqueStrings(studentIds)
  }
}
exports.getContentStudentAccess = onCall(readContentStudentAccess)

// Stage 16G-I4A: one server-authorized canonical assignment snapshot for the
// TeacherDashboard. Teachers only receive assignment membership for source
// content they are allowed to manage; admins receive the requested content
// they can manage. Inactive/admin-hidden membership is intentionally included
// because this snapshot represents assignment membership, not student access.
async function readManagedAssignmentSnapshot(request) {
  const manager = await requireAssignmentManager(request)
  const data = request.data || {}
  const items = normalizeManagedAssignmentSnapshotItems(data.items)

  if (items.length === 0) {
    return { ok: true, assignments: [] }
  }

  const sourceRefs = items.map(item =>
    db.doc(`${item.sourceCollection}/${item.contentId}`)
  )
  const sourceSnaps = await db.getAll(...sourceRefs, {
    fieldMask: ['schoolId', 'teacherIds', 'teacherId', 'createdBy']
  })
  const allowedByKey = new Map()

  for (let index = 0; index < items.length; index++) {
    const item = items[index]
    const sourceSnap = sourceSnaps[index]
    if (!sourceSnap?.exists) continue

    const source = sourceSnap.data() || {}
    if (!managerCanManageSource(manager, source)) continue

    allowedByKey.set(item.key, {
      contentType: item.contentType,
      contentId: item.contentId,
      sourceCollection: item.sourceCollection,
      schoolId: schoolIdOf(source),
      studentIds: []
    })
  }

  if (allowedByKey.size > 0) {
    const contentIds = uniqueStrings(
      Array.from(allowedByKey.values()).map(item => item.contentId)
    )
    // Read only assignment metadata, with bounded parallelism for large libraries.
    for (let start = 0; start < contentIds.length; start += 120) {
      const queries = []
      for (let i = start; i < Math.min(start + 120, contentIds.length); i += 30) {
        queries.push(db.collection('studentAccess')
          .where('contentId', 'in', contentIds.slice(i, i + 30))
          .select('contentId', 'contentType', 'accessType', 'sourceCollection', 'schoolId', 'uid')
          .get())
      }
      const snapshots = await Promise.all(queries)
      for (const docSnap of snapshots.flatMap(snapshot => snapshot.docs)) {
        const access = docSnap.data() || {}
        if (
          access.accessType !== 'assignment' ||
          typeof access.contentType !== 'string' ||
          typeof access.contentId !== 'string' ||
          typeof access.uid !== 'string' ||
          !access.uid
        ) {
          continue
        }

        const key = `${access.contentType}:${access.contentId}`
        const target = allowedByKey.get(key)
        if (!target) continue

        if (
          access.sourceCollection !== target.sourceCollection ||
          schoolIdOf(access) !== target.schoolId
        ) {
          continue
        }

        target.studentIds.push(access.uid)
      }
    }
  }

  return {
    ok: true,
    assignments: Array.from(allowedByKey.values()).map(item => ({
      contentType: item.contentType,
      contentId: item.contentId,
      studentIds: uniqueStrings(item.studentIds)
    }))
  }
}
exports.getManagedContentStudentAccessSnapshot = onCall(readManagedAssignmentSnapshot)

// P8-C: replace whole-roster writes with scoped optimistic transactions.
// Legacy browsers that still POST {studentIds} now fail CLOSED rather than
// silently removing assignments saved by another staff member.
const { createP8CAssignmentService } = require('./lib/p8cAssignmentService')
const p8cAssignmentService = createP8CAssignmentService({
  db, FieldValue, HttpsError, requireAssignmentManager, managerCanManageSource,
  schoolIdOf, accountTypeOf, studentAccessPayload, studentAccessId
})
// Share an instance across the real library read, editor load and save.
// Keep the original read callables and untagged scoped writes for older clients.
// Never interpret a mutation payload as a successful read.
exports.setContentStudentAccess = onCall(request => {
  const data = request.data
  if (data?.operation === 'snapshot' &&
      Object.keys(data).every(key => ['operation', 'items'].includes(key))) {
    return readManagedAssignmentSnapshot(request)
  }
  if (data?.operation === 'read' &&
      Object.keys(data).every(key => ['operation', 'contentType', 'contentId'].includes(key))) {
    return readContentStudentAccess(request)
  }
  return p8cAssignmentService.write(request)
})

// Stage 16G-I4C: canonical archive/restore writer. Archive state remains source
// metadata, while assignment availability is updated directly in studentAccess.
exports.setContentArchivedState = onCall(async request => {
  const manager = await requireAssignmentManager(request)
  const data = request.data || {}
  const config = accessContentConfigFor(data.contentType)
  const contentId = assertDocumentId(data.contentId, 'Content ID')

  if (typeof data.archived !== 'boolean') {
    throw new HttpsError('invalid-argument', 'Archived state must be true or false.')
  }

  const archived = data.archived
  const source = await getSource(config.sourceCollection, contentId)

  if (!managerCanManageSource(manager, source)) {
    throw new HttpsError('permission-denied', 'You cannot archive or restore this content.')
  }

  const sourceSchoolId = schoolIdOf(source)
  const currentSnap = await db.collection('studentAccess')
    .where('contentId', '==', contentId)
    .get()

  const operations = []

  for (const docSnap of currentSnap.docs) {
    const access = docSnap.data() || {}
    if (
      access.contentType === config.contentType &&
      access.sourceCollection === config.sourceCollection &&
      schoolIdOf(access) === sourceSchoolId &&
      access.accessType === 'assignment' &&
      typeof access.uid === 'string' &&
      access.uid
    ) {
      const shouldStayInactive = archived || access.adminHidden === true

      operations.push({
        type: 'set',
        ref: docSnap.ref,
        data: {
          status: shouldStayInactive ? 'inactive' : 'active',
          updatedAt: FieldValue.serverTimestamp()
        }
      })
    }
  }

  const sourceRef = db.doc(`${config.sourceCollection}/${contentId}`)
  const sourceUpdate = {
    archived,
    updatedBy: manager.uid,
    updatedAt: FieldValue.serverTimestamp()
  }

  // Safe ordering: archive access first, then the source. Restore the source
  // first, then access. This avoids a window where students gain availability
  // before the source itself is restored.
  if (archived) {
    await commitAccessOperations(operations)
    await sourceRef.set(sourceUpdate, { merge: true })
  } else {
    await sourceRef.set(sourceUpdate, { merge: true })
    await commitAccessOperations(operations)
  }

  return {
    ok: true,
    contentType: config.contentType,
    contentId,
    archived,
    affectedAssignments: operations.length
  }
})

// Stage 16G-I4C: admin-only canonical assignment visibility. Submission/result
// archiving remains in AdminDashboard for now; this callable controls only
// studentAccess availability and no longer writes legacy source markers.
exports.setStudentAssignmentVisibility = onCall(async request => {
  const admin = await requireAdmin(request)
  const data = request.data || {}
  const studentId = assertDocumentId(data.studentId, 'Student ID')
  const scope = typeof data.scope === 'string' ? data.scope.trim() : ''

  if (scope !== 'homework' && scope !== 'mock') {
    throw new HttpsError('invalid-argument', 'Visibility scope must be homework or mock.')
  }
  if (typeof data.hidden !== 'boolean') {
    throw new HttpsError('invalid-argument', 'Hidden state must be true or false.')
  }

  const hidden = data.hidden
  const studentSnap = await db.doc(`users/${studentId}`).get()
  if (!studentSnap.exists) {
    throw new HttpsError('not-found', 'Student profile was not found.')
  }

  const studentProfile = studentSnap.data() || {}
  if (studentProfile.role !== 'student') {
    throw new HttpsError('failed-precondition', 'The selected profile is not a student.')
  }

  const studentSchoolId = schoolIdOf(studentProfile)
  const allowedTypes = scope === 'mock'
    ? new Set(['mock'])
    : new Set(['reading', 'listening', 'writing', 'vocabulary'])

  const accessSnap = await db.collection('studentAccess')
    .where('uid', '==', studentId)
    .get()

  const candidates = accessSnap.docs
    .map(docSnap => ({ docSnap, access: docSnap.data() || {} }))
    .filter(({ access }) =>
      (access.accessType === 'assignment' || access.accessType === 'unassigned_archive') &&
      allowedTypes.has(access.contentType) &&
      schoolIdOf(access) === studentSchoolId &&
      typeof access.contentId === 'string' &&
      access.contentId &&
      typeof access.sourceCollection === 'string' &&
      access.sourceCollection
    )

  const sourceRefs = candidates.map(({ access }) =>
    db.doc(`${access.sourceCollection}/${access.contentId}`)
  )
  const sourceSnaps = sourceRefs.length > 0
    ? await db.getAll(...sourceRefs)
    : []

  const studentIsActive =
    studentProfile.status === 'approved' && studentProfile.deleted !== true
  const now = FieldValue.serverTimestamp()
  const accessOperations = []

  for (let index = 0; index < candidates.length; index++) {
    const { docSnap, access } = candidates[index]
    const sourceSnap = sourceSnaps[index]
    const sourceExists = Boolean(sourceSnap?.exists)
    const source = sourceExists ? (sourceSnap.data() || {}) : {}
    const sourceArchived = !sourceExists || source.archived === true
    const status = access.accessType === 'unassigned_archive' || hidden || !studentIsActive || sourceArchived
      ? 'inactive'
      : 'active'

    accessOperations.push({
      type: 'set',
      ref: docSnap.ref,
      data: {
        status,
        adminHidden: hidden,
        visibilityUpdatedAt: now,
        visibilityUpdatedBy: admin.uid,
        ...(hidden
          ? { adminHiddenAt: now, adminHiddenBy: admin.uid }
          : { adminRestoredAt: now, adminRestoredBy: admin.uid }),
        updatedAt: now
      }
    })
  }

  await commitAccessOperations(accessOperations)

  return {
    ok: true,
    studentId,
    scope,
    hidden,
    affectedAssignments: accessOperations.length,
    legacyBridgeUpdated: 0
  }
})

function mockLinkedIds(mock, type) {
  if (type === 'reading') {
    return Array.isArray(mock?.readingIds)
      ? mock.readingIds.filter(Boolean)
      : mock?.readingId ? [mock.readingId] : []
  }

  if (type === 'listening') {
    return Array.isArray(mock?.listeningIds)
      ? mock.listeningIds.filter(Boolean)
      : mock?.listeningId ? [mock.listeningId] : []
  }

  return []
}

function assertMockResourceEnabled(mock, type, sourceId) {
  const enabled = getMockEnabledSections(mock)
  if (!enabled[type]) {
    throw new HttpsError('permission-denied', `The ${type} section is not enabled in this mock.`)
  }

  if (!mockLinkedIds(mock, type).includes(sourceId)) {
    throw new HttpsError('permission-denied', 'This resource is not linked to the assigned mock.')
  }
}

async function requireAssignedMock(mockTestId, student) {
  const mock = await getSource('mockTests', mockTestId)
  await requireAvailableStudentSource({
    source: mock,
    student,
    contentType: 'mock',
    contentId: mockTestId,
    sourceCollection: 'mockTests'
  })
  return mock
}

// STEP1000C7P: resolve a dedicated IAM-only Cloud Storage vault.
// Absent or unsafe configuration must fail closed. These new functions are
// NOT DEPLOYABLE until the bucket, scoped identities and access checks exist.
function resolveProtectedListeningBucket() {
  const name = String(process.env.MAXIMA_PRIVATE_MEDIA_BUCKET || '').trim()
  if (!/^maxima-tracker-private-listening-[a-z0-9-]{6,}$/.test(name) ||
      name === STORAGE_BUCKET_NAME || name.includes('storage-backups')) {
    throw new HttpsError('failed-precondition','Private Listening media vault is not configured.')
  }
  return getStorage().bucket(name)
}

// Step1000B (STAGED): confirm a NEW Listening upload is token-free before
// storing its path in a source document. Never finalize historical objects.
const { createFinalizePrivateListeningUpload } = require('./lib/p0bFinalizePrivateListeningUpload')
const finalizePrivateListeningUpload = createFinalizePrivateListeningUpload({
  bucket:getStorage().bucket(STORAGE_BUCKET_NAME),
  getVaultBucket:resolveProtectedListeningBucket, HttpsError,
  requireAssignmentManager, schoolIdOf
})
exports.finalizePrivateListeningUpload = onCall({ invoker:'public', region:'us-central1',
  serviceAccount:'maxima-media-finalizer@maxima-tracker.iam.gserviceaccount.com' },
  request => finalizePrivateListeningUpload(request))

// Step998 (STAGED): chunks are fetched only after fresh Listening/Mock authorization.
// No Firebase download-token or bearer URL is exposed by this endpoint.
const { createPrivateListeningMediaService } = require('./lib/p0bPrivateListeningMedia')
const getPrivateListeningMediaChunk = createPrivateListeningMediaService({
  db, bucket:getStorage().bucket(STORAGE_BUCKET_NAME),
  getVaultBucket:resolveProtectedListeningBucket, HttpsError,
  requireStudent, requireAssignmentManager, requireAvailableStudentSource,
  requireAssignedMock, assertMockResourceEnabled, schoolIdOf,
  managerCanManageSource
})
exports.getPrivateListeningMediaChunk = onCall({ invoker:'public', region:'us-central1', memory:'512MiB',
  serviceAccount:'maxima-media-reader@maxima-tracker.iam.gserviceaccount.com' },
  request => getPrivateListeningMediaChunk(request))

// STEP1000C7T: central Listening authoring boundary. Matching Firestore
// rules deny direct Listening writes after coordinated client migration.
const { createSaveListeningSecure } = require('./lib/p0bListeningSecureWrite')
const savePrivateListeningContent = createSaveListeningSecure({
  db, HttpsError, requireAssignmentManager, managerCanManageSource, schoolIdOf,
  bucket:getStorage().bucket(STORAGE_BUCKET_NAME),
  getVaultBucket:resolveProtectedListeningBucket
})
exports.savePrivateListeningContent = onCall({ invoker:'public', region:'us-central1',
  timeoutSeconds:120, memory:'512MiB',
  serviceAccount:'maxima-media-finalizer@maxima-tracker.iam.gserviceaccount.com' },
  request=>savePrivateListeningContent(request))

// STEP1000C7V: Duplicate only if all source media is already in the
// IAM-isolated private vault. This never copies legacy bearer URLs.
const { createDuplicatePrivateListeningSecure } = require('./lib/p0bDuplicatePrivateListening')
const duplicatePrivateListeningContent = createDuplicatePrivateListeningSecure({
  db, HttpsError, requireAssignmentManager, managerCanManageSource, schoolIdOf,
  bucket:getStorage().bucket(STORAGE_BUCKET_NAME),
  getVaultBucket:resolveProtectedListeningBucket
})
exports.duplicatePrivateListeningContent = onCall({ invoker:'public', region:'us-central1',
  timeoutSeconds:120, memory:'512MiB',
  serviceAccount:'maxima-media-finalizer@maxima-tracker.iam.gserviceaccount.com' },
  request=>duplicatePrivateListeningContent(request))

exports.ensureMockObjectiveResource = onCall(async request => {
  const student = await requireStudent(request)
  const data = request.data || {}
  const type = data.type

  if (!['reading', 'listening'].includes(type)) {
    throw new HttpsError('invalid-argument', 'Only Reading and Listening mock resources are supported.')
  }

  const config = OBJECTIVE_CONFIG[type]
  const mockTestId = assertDocumentId(data.mockTestId, 'Mock test ID')
  const sourceId = assertDocumentId(data.sourceId, 'Source ID')

  const mock = await requireAssignedMock(mockTestId, student)
  assertMockResourceEnabled(mock, type, sourceId)

  const source = await getSource(config.sourceCollection, sourceId)
  if (schoolIdOf(source) !== schoolIdOf(mock)) {
    throw new HttpsError('permission-denied', 'The linked resource belongs to another school.')
  }

  await writeProjection(config, sourceId, source)

  await db.doc(`mockResourceAccess/${student.uid}/${config.sourceCollection}/${sourceId}`).set({
    uid: student.uid,
    mockTestId,
    sourceCollection: config.sourceCollection,
    sourceId,
    schemaVersion: 2,
    updatedAt: FieldValue.serverTimestamp()
  })

  return { ok: true }
})

function submittedAtMillis(data) {
  const value = data?.submittedAt
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  if (value instanceof Date) return value.getTime()
  if (typeof value?.toMillis === 'function') return value.toMillis()
  if (typeof value?.toDate === 'function') return value.toDate().getTime()
  return 0
}

function hasMeaningfulValue(value) {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (typeof value === 'number' || typeof value === 'boolean') return true
  if (Array.isArray(value)) return value.some(hasMeaningfulValue)
  if (typeof value === 'object') return Object.values(value).some(hasMeaningfulValue)
  return false
}

function submissionHasMeaningfulAnswers(config, data) {
  if (config.contentType === 'reading' || config.contentType === 'listening' || config.contentType === 'vocabulary') {
    return hasMeaningfulValue(data?.answers)
  }
  if (config.contentType === 'writing') {
    return hasMeaningfulValue(data?.task1Answer) || hasMeaningfulValue(data?.task2Answer)
  }
  if (config.contentType === 'mock') {
    return hasMeaningfulValue(data?.listeningAnswers) ||
      hasMeaningfulValue(data?.readingAnswers) ||
      hasMeaningfulValue(data?.writingAnswers)
  }
  return false
}

function submissionMatchesContent(config, data, contentId) {
  return config.parentFields.some(field => data?.[field] === contentId)
}

function recordFromSubmissionSnap(config, snap, deterministic = false) {
  const data = snap.data() || {}
  return {
    id: snap.id,
    ref: snap.ref,
    data,
    deterministic,
    meaningful: submissionHasMeaningfulAnswers(config, data),
    submittedAtMillis: submittedAtMillis(data),
    updateTime: snap.updateTime || null,
    ...data
  }
}

function chooseLegacyCurrentSubmission(records) {
  if (records.length === 0) return null

  return [...records].sort((a, b) => {
    const attemptDifference = attemptNumberOf(b.data) - attemptNumberOf(a.data)
    if (attemptDifference !== 0) return attemptDifference
    if (a.meaningful !== b.meaningful) return a.meaningful ? -1 : 1
    if (a.submittedAtMillis !== b.submittedAtMillis) {
      return b.submittedAtMillis - a.submittedAtMillis
    }
    if ((a.data?.autoSubmitted === true) !== (b.data?.autoSubmitted === true)) {
      return a.data?.autoSubmitted === true ? 1 : -1
    }
    return a.id.localeCompare(b.id)
  })[0]
}

async function findCurrentSubmissionRecord(config, uid, contentId) {
  const deterministicId = `${uid}_${contentId}`
  const deterministic = await db.doc(`${config.submissionCollection}/${deterministicId}`).get()
  if (deterministic.exists) {
    return recordFromSubmissionSnap(config, deterministic, true)
  }

  const [uidSnap, studentIdSnap] = await Promise.all([
    db.collection(config.submissionCollection).where('uid', '==', uid).get(),
    db.collection(config.submissionCollection).where('studentId', '==', uid).get()
  ])

  const byId = new Map()
  for (const docSnap of [...uidSnap.docs, ...studentIdSnap.docs]) {
    if (byId.has(docSnap.id)) continue
    const data = docSnap.data() || {}
    if (!submissionMatchesContent(config, data, contentId)) continue
    byId.set(docSnap.id, recordFromSubmissionSnap(config, docSnap, false))
  }

  return chooseLegacyCurrentSubmission(Array.from(byId.values()))
}

async function findExistingSubmission(config, student, assignmentId) {
  const submissionConfig = submissionContentConfigFor(config.contentType)
  return findCurrentSubmissionRecord(submissionConfig, student.uid, assignmentId)
}

async function findCurrentMockScoreRecord(uid, mockTestId) {
  const deterministic = await db.doc(`scores/${uid}_${mockTestId}`).get()
  if (deterministic.exists) {
    return {
      id: deterministic.id,
      ref: deterministic.ref,
      data: deterministic.data() || {},
      updateTime: deterministic.updateTime || null
    }
  }

  const [uidSnap, studentIdSnap] = await Promise.all([
    db.collection('scores').where('uid', '==', uid).get(),
    db.collection('scores').where('studentId', '==', uid).get()
  ])

  const records = new Map()
  for (const docSnap of [...uidSnap.docs, ...studentIdSnap.docs]) {
    if (records.has(docSnap.id)) continue
    const data = docSnap.data() || {}
    if (data.mockTestId !== mockTestId && data.mockId !== mockTestId) continue
    records.set(docSnap.id, {
      id: docSnap.id,
      ref: docSnap.ref,
      data,
      submittedAtMillis: submittedAtMillis({ submittedAt: data.createdAt || data.date }),
      updateTime: docSnap.updateTime || null
    })
  }

  return Array.from(records.values()).sort((a, b) => {
    if (a.submittedAtMillis !== b.submittedAtMillis) {
      return b.submittedAtMillis - a.submittedAtMillis
    }
    return a.id.localeCompare(b.id)
  })[0] || null
}

function attemptResumePayload(config, submission) {
  const data = submission?.data || submission || {}

  if (config.contentType === 'reading') {
    return {
      answers: data.answers || {},
      flaggedQuestions: Array.isArray(data.flaggedQuestions) ? data.flaggedQuestions : [],
      studentNote: typeof data.studentNote === 'string' ? data.studentNote : '',
      highlights: Array.isArray(data.highlights) ? data.highlights : []
    }
  }

  if (config.contentType === 'listening') {
    return {
      answers: data.answers || {},
      flaggedQuestions: Array.isArray(data.flaggedQuestions) ? data.flaggedQuestions : [],
      studentNote: typeof data.studentNote === 'string' ? data.studentNote : ''
    }
  }

  if (config.contentType === 'vocabulary') {
    return {
      answers: data.answers || {},
      matchingViewVersion: data.matchingViewVersion === 1 ? 1 : 0
    }
  }

  if (config.contentType === 'writing') {
    return {
      task1Answer: typeof data.task1Answer === 'string' ? data.task1Answer : '',
      task2Answer: typeof data.task2Answer === 'string' ? data.task2Answer : ''
    }
  }

  if (config.contentType === 'mock') {
    return {
      listeningAnswers: data.listeningAnswers || {},
      readingAnswers: data.readingAnswers || {},
      writingAnswers: data.writingAnswers || { task1: '', task2: '' },
      timing: data.timing || {},
      sectionTimeLimits: data.sectionTimeLimits || {},
      tabSwitchCount: Number.isFinite(Number(data.tabSwitchCount)) ? Number(data.tabSwitchCount) : 0
    }
  }

  return {}
}

async function requireManagedStudentAssignment(manager, config, source, studentId, contentId) {
  const sourceSchoolId = schoolIdOf(source)
  const [student] = await loadAssignableStudents([studentId], sourceSchoolId)
  const accessRef = db.doc(`studentAccess/${studentAccessId(studentId, config.contentType, contentId)}`)
  const accessSnap = await accessRef.get()

  if (!accessSnap.exists) {
    throw new HttpsError('failed-precondition', 'This homework is not currently assigned to the selected student.')
  }

  const access = accessSnap.data() || {}
  if (
    access.accessType !== 'assignment' ||
    access.uid !== studentId ||
    access.contentType !== config.contentType ||
    access.contentId !== contentId ||
    access.sourceCollection !== config.sourceCollection ||
    access.status !== 'active' ||
    schoolIdOf(access) !== sourceSchoolId ||
    access.adminHidden === true
  ) {
    throw new HttpsError('failed-precondition', 'Restore or reassign this homework before reopening an attempt.')
  }

  return { uid: studentId, profile: student.profile, accessRef, access }
}

function attemptControlClientState(control, current) {
  if (!control || control.status !== 'open') {
    return {
      open: false,
      currentAttemptNumber: current ? attemptNumberOf(current.data) : 0
    }
  }

  return {
    open: true,
    mode: control.mode,
    baseAttemptNumber: Number(control.baseAttemptNumber) || 1,
    nextAttemptNumber: Number(control.nextAttemptNumber) || 2,
    baseSubmissionId: control.baseSubmissionId || '',
    baseSubmittedAt: control.baseSubmittedAt || '',
    currentAttemptNumber: current ? attemptNumberOf(current.data) : Number(control.baseAttemptNumber) || 1
  }
}

function submissionAttemptSummary(config, data, extra = {}) {
  const review = data?.review && typeof data.review === 'object' ? data.review : null
  const result = data?.result && typeof data.result === 'object' ? data.result : null

  return {
    attemptNumber: attemptNumberOf(data),
    submittedAt: data?.submittedAt || '',
    autoSubmitted: data?.autoSubmitted === true,
    finishedLate: data?.finishedLate === true,
    reopenMode: typeof data?.reopenMode === 'string' ? data.reopenMode : '',
    result: result ? toPlain(result) : null,
    reviewed: data?.reviewed === true,
    reviewOverall: review?.overall ?? null,
    task1Band: review?.task1Band ?? null,
    task2Band: review?.task2Band ?? null,
    writingMode: data?.writingMode || data?.contentType || '',
    ...(config.contentType === 'writing' ? {
      aiReviewChoice: data?.aiReviewChoice === 'ai' ? 'ai' : 'teacher'
    } : {}),
    task1WordCount: Number.isFinite(Number(data?.task1WordCount)) ? Number(data.task1WordCount) : 0,
    task2WordCount: Number.isFinite(Number(data?.task2WordCount)) ? Number(data.task2WordCount) : 0,
    status: typeof data?.status === 'string' ? data.status : '',
    contentType: config.contentType,
    excludedFromStats: data?.excludedFromStats === true,
    ...extra
  }
}

exports.getManagedSubmissionAttemptState = onCall({ maxInstances: 20 }, async request => {
  const manager = await requireAssignmentManager(request)
  const data = request.data || {}
  const config = submissionContentConfigFor(data.contentType)
  const contentId = assertDocumentId(data.contentId, 'Content ID')
  const studentId = assertDocumentId(data.studentId, 'Student ID')
  const source = await getSource(config.sourceCollection, contentId)

  // The active class teacher can review this student's historical results even
  // when another teacher originally authored the source. Membership below is
  // the authoritative student permission, not historical source ownership.

  const studentSnap = await db.doc(`users/${studentId}`).get()
  if (!studentSnap.exists || schoolIdOf(studentSnap.data() || {}) !== schoolIdOf(source)) {
    throw new HttpsError('not-found', 'The selected student was not found in this school.')
  }
  await requireCurrentTeacherAcademicStudent({
    db, HttpsError, manager, studentId, schoolId: schoolIdOf(source)
  })

  const [current, controlSnap, accessSnap] = await Promise.all([
    findCurrentSubmissionRecord(config, studentId, contentId),
    db.doc(`${ATTEMPT_CONTROL_COLLECTION}/${attemptControlId(studentId, config.contentType, contentId)}`).get(),
    db.doc(`studentAccess/${studentId}_${config.contentType}_${contentId}`).get()
  ])

  return {
    ok: true,
    contentType: config.contentType,
    contentId,
    studentId,
    hasSubmission: Boolean(current),
    attemptGeneration: attemptGeneration(accessSnap.data()?.attemptGeneration),
    currentSubmissionId: current?.id || '',
    excludedFromStats: current?.data?.excludedFromStats === true,
    ...attemptControlClientState(controlSnap.exists ? (controlSnap.data() || {}) : null, current)
  }
})


// Stage 16L closure: staff-facing immutable attempt history summaries. Historical
// answer snapshots remain server-side; this reader exposes only score/review/status
// metadata so prior attempts can be audited without leaking answer keys.
exports.getManagedSubmissionAttemptHistory = onCall(async request => {
  const manager = await requireAssignmentManager(request)
  const data = request.data || {}
  const config = submissionContentConfigFor(data.contentType)
  const contentId = assertDocumentId(data.contentId, 'Content ID')
  const studentId = assertDocumentId(data.studentId, 'Student ID')
  const source = await getSource(config.sourceCollection, contentId)

  // The active class teacher can review this student's historical results even
  // when another teacher originally authored the source. Membership below is
  // the authoritative student permission, not historical source ownership.

  const studentSnap = await db.doc(`users/${studentId}`).get()
  if (!studentSnap.exists || schoolIdOf(studentSnap.data() || {}) !== schoolIdOf(source)) {
    throw new HttpsError('not-found', 'The selected student was not found in this school.')
  }
  await requireCurrentTeacherAcademicStudent({
    db, HttpsError, manager, studentId, schoolId: schoolIdOf(source)
  })

  const [current, historySnap] = await Promise.all([
    findCurrentSubmissionRecord(config, studentId, contentId),
    db.collection(ATTEMPT_HISTORY_COLLECTION)
      .where('studentId', '==', studentId)
      .get()
  ])

  const sourceSchoolId = schoolIdOf(source)
  const byAttemptNumber = new Map()

  for (const docSnap of historySnap.docs) {
    const history = docSnap.data() || {}
    if (
      history.contentType !== config.contentType ||
      history.contentId !== contentId ||
      history.sourceCollection !== config.sourceCollection ||
      history.submissionCollection !== config.submissionCollection ||
      schoolIdOf(history) !== sourceSchoolId
    ) {
      continue
    }

    const snapshot = history.submissionSnapshot && typeof history.submissionSnapshot === 'object'
      ? history.submissionSnapshot
      : {}
    const attemptNumber = Number(history.attemptNumber) || attemptNumberOf(snapshot)

    byAttemptNumber.set(attemptNumber, submissionAttemptSummary(config, snapshot, {
      attemptNumber,
      submissionId: history.sourceSubmissionId || '',
      isCurrent: false,
      archivedAt: toPlain(history.archivedAt || null),
      archivedReason: history.archivedReason || '',
      archivedByRole: history.archivedByRole || ''
    }))
  }

  if (current) {
    const attemptNumber = attemptNumberOf(current.data)
    const historicalCopy = byAttemptNumber.get(attemptNumber)

    byAttemptNumber.set(attemptNumber, submissionAttemptSummary(config, current.data, {
      attemptNumber,
      submissionId: current.id,
      isCurrent: true,
      archivedAt: historicalCopy?.archivedAt || null,
      archivedReason: historicalCopy?.archivedReason || '',
      archivedByRole: historicalCopy?.archivedByRole || ''
    }))
  }

  const attempts = Array.from(byAttemptNumber.values())
    .sort((a, b) => Number(b.attemptNumber) - Number(a.attemptNumber))

  return {
    ok: true,
    contentType: config.contentType,
    contentId,
    studentId,
    currentSubmissionId: current?.id || '',
    currentAttemptNumber: current ? attemptNumberOf(current.data) : 0,
    attempts
  }
})

// Q1A (candidate, do NOT deploy alone): result exclusion is separate from archive
// and permanent deletion. This changes the CURRENT submitted attempt only.
// Earlier attempts remain immutable; new retakes start with their own status.
// Q1A safety fix: a Mock submission has one current score. Older attempts
// are archived separately; never moderate every score with the same Mock ID.
async function matchingCurrentMockScoreForStats(studentId, mockTestId, schoolId, currentSubmission) {
  const currentData = currentSubmission?.data || {}
  const currentAttemptNumber = attemptNumberOf(currentData)
  const currentSubmittedAt = typeof currentData.submittedAt === 'string'
    ? currentData.submittedAt : ''

  const belongsToCurrentAttempt = (snap, requireExactTimestamp) => {
    const score = snap.data() || {}
    if ((score.uid !== studentId && score.studentId !== studentId) ||
      (score.mockTestId !== mockTestId && score.mockId !== mockTestId) ||
      schoolIdOf(score) !== schoolId ||
      attemptNumberOf(score) !== currentAttemptNumber) return false

    const scoreCreatedAt = typeof score.createdAt === 'string' ? score.createdAt : ''
    if (requireExactTimestamp) {
      return Boolean(currentSubmittedAt && scoreCreatedAt &&
        currentSubmittedAt === scoreCreatedAt)
    }
    // The canonical score ID already identifies the current Mock. If both
    // timestamps exist they must agree; reject mismatched reused score data.
    return !(currentSubmittedAt && scoreCreatedAt && currentSubmittedAt !== scoreCreatedAt)
  }

  const canonical = await db.doc(`scores/${studentId}_${mockTestId}`).get()
  if (canonical.exists) {
    if (!belongsToCurrentAttempt(canonical, false)) {
      throw new HttpsError('failed-precondition',
        'The current Mock score does not match this attempt. Review the result before changing statistics.')
    }
    return canonical
  }

  // Legacy IDs are not deterministic. Only accept one uniquely timestamped
  // score for this exact attempt; ambiguous historical records must not change.
  const [uidSnap, studentSnap] = await Promise.all([
    db.collection('scores').where('uid', '==', studentId).get(),
    db.collection('scores').where('studentId', '==', studentId).get()
  ])
  const candidates = new Map()
  for (const snap of [...uidSnap.docs, ...studentSnap.docs]) {
    const score = snap.data() || {}
    if ((score.uid !== studentId && score.studentId !== studentId) ||
      (score.mockTestId !== mockTestId && score.mockId !== mockTestId) ||
      schoolIdOf(score) !== schoolId) continue
    candidates.set(snap.id, snap)
  }
  if (!candidates.size) return null

  const matches = [...candidates.values()].filter(snap => belongsToCurrentAttempt(snap, true))
  if (matches.length !== 1) {
    throw new HttpsError('failed-precondition',
      'Legacy Mock score records cannot be matched safely to this attempt. Review them before changing statistics.')
  }
  return matches[0]
}

exports.setManagedSubmissionStatsExclusion = onCall(async request => {
  const manager = await requireAssignmentManager(request)
  const data = request.data || {}
  const config = submissionContentConfigFor(data.contentType)
  const contentId = assertDocumentId(data.contentId, 'Content ID')
  const studentId = assertDocumentId(data.studentId, 'Student ID')
  const excluded = data.excluded
  if (typeof excluded !== 'boolean') {
    throw new HttpsError('invalid-argument', 'excluded must be true or false.')
  }
  const reason = typeof data.reason === 'string' ? data.reason.trim() : ''
  if (excluded && (reason.length < 5 || reason.length > 400)) {
    throw new HttpsError('invalid-argument', 'Provide an exclusion reason of 5-400 characters.')
  }
  if (!excluded && reason.length > 400) {
    throw new HttpsError('invalid-argument', 'Reason is too long.')
  }

  const source = await getSource(config.sourceCollection, contentId)
  // Source ownership never grants student result moderation. Current class
  // membership below grants access even after a teacher transfer.
  const schoolId = schoolIdOf(source)
  const studentSnap = await db.doc(`users/${studentId}`).get()
  const studentProfile = studentSnap.exists ? (studentSnap.data() || {}) : {}
  if (studentProfile.role !== 'student' || schoolIdOf(studentProfile) !== schoolId) {
    throw new HttpsError('permission-denied', 'This is not a learner in the content school.')
  }
  await requireCurrentTeacherAcademicStudent({ db, HttpsError, manager, studentId, schoolId })

  const current = await findCurrentSubmissionRecord(config, studentId, contentId)
  if (!current) {
    throw new HttpsError('not-found', 'This learner has no submitted result for this content.')
  }
  const mockScore = config.contentType === 'mock'
    ? await matchingCurrentMockScoreForStats(studentId, contentId, schoolId, current)
    : null
  const auditRef = db.collection('resultModerationAudit').doc()

  const result = await db.runTransaction(async tx => {
    const submissionSnap = await tx.get(current.ref)
    const scoreSnap = mockScore ? await tx.get(mockScore.ref) : null
    const freshSourceSnap = await tx.get(db.doc(`${config.sourceCollection}/${contentId}`))
    if (!freshSourceSnap.exists || schoolIdOf(freshSourceSnap.data() || {}) !== schoolId) {
      throw new HttpsError('permission-denied', 'Content authorization changed during moderation.')
    }
    await requireCurrentTeacherAcademicStudent({ db, HttpsError, manager, studentId, schoolId, tx })
    if (!submissionSnap.exists) {
      throw new HttpsError('aborted', 'The result changed. Refresh and try again.')
    }
    const submission = submissionSnap.data() || {}
    if (
      (submission.uid !== studentId && submission.studentId !== studentId) ||
      !submissionMatchesContent(config, submission, contentId) ||
      schoolIdOf(submission) !== schoolId ||
      attemptNumberOf(submission) !== attemptNumberOf(current.data) ||
      submittedAtMillis(submission) !== submittedAtMillis(current.data)
    ) {
      throw new HttpsError('aborted', 'The selected attempt changed. Refresh and try again.')
    }

    if (mockScore) {
      if (!scoreSnap.exists) {
        throw new HttpsError('aborted', 'The linked Mock score changed. Refresh and try again.')
      }
      const score = scoreSnap.data() || {}
      if (
        (score.uid !== studentId && score.studentId !== studentId) ||
        (score.mockTestId !== contentId && score.mockId !== contentId) ||
        schoolIdOf(score) !== schoolId ||
        attemptNumberOf(score) !== attemptNumberOf(submission) ||
        (typeof score.createdAt === 'string' &&
          typeof submission.submittedAt === 'string' &&
          score.createdAt !== submission.submittedAt)
      ) {
        throw new HttpsError('aborted', 'The linked Mock score no longer matches this attempt.')
      }
      // Legacy IDs require the exact timestamp already checked above.
      if (mockScore.id !== `${studentId}_${contentId}` &&
        (typeof score.createdAt !== 'string' ||
          typeof submission.submittedAt !== 'string' ||
          score.createdAt !== submission.submittedAt)) {
        throw new HttpsError('aborted', 'The legacy Mock score cannot be matched safely.')
      }
    }

    const previous = submission.excludedFromStats === true
    const scoreAlreadyMatched = !scoreSnap || (scoreSnap.data()?.excludedFromStats === true) === excluded
    if (previous === excluded && scoreAlreadyMatched) {
      return { ok: true, changed: false, excludedFromStats: excluded }
    }

    const patch = {
      excludedFromStats: excluded,
      statsExcludedAt: excluded ? FieldValue.serverTimestamp() : FieldValue.delete(),
      statsExcludedBy: excluded ? manager.uid : FieldValue.delete(),
      statsChangedAt: FieldValue.serverTimestamp(),
      statsChangedBy: manager.uid
    }
    if (previous !== excluded) tx.update(current.ref, patch)
    if (mockScore && !scoreAlreadyMatched) tx.update(mockScore.ref, patch)
    tx.create(auditRef, {
      schemaVersion: 1,
      action: excluded ? 'exclude_from_stats' : 'restore_to_stats',
      uid: studentId,
      schoolId,
      contentType: config.contentType,
      contentId,
      submissionId: submissionSnap.id,
      attemptNumber: attemptNumberOf(submission),
      performedBy: manager.uid,
      performedByRole: manager.profile.role,
      reason: excluded ? reason : (reason || 'Restored to statistics'),
      createdAt: FieldValue.serverTimestamp()
    })
    return { ok: true, changed: true, excludedFromStats: excluded }
  })

  return {
    ...result,
    contentType: config.contentType,
    contentId,
    studentId
  }
})

// Q1B candidate: permanently delete one learner's complete result history for
// one piece of content, without deleting the content or its assignment.
// Always preview first; the fingerprint protects against stale confirmation.
const RESULT_DELETE_MAX_RECORDS = 180

function resultDeleteFingerprint({ config, studentId, contentId, records }) {
  const rows = records.map(({ snap }) => {
    const version = snap.updateTime
    return `${snap.ref.path}|${version?.seconds || 0}:${version?.nanoseconds || 0}`
  }).sort()
  return createHash('sha256')
    .update([config.contentType, studentId, contentId, ...rows].join('\n'), 'utf8')
    .digest('hex')
}

async function collectManagedResultDeletion({ config, studentId, contentId, schoolId }) {
  const refs = new Map()
  const counts = { submissions: 0, attemptHistory: 0, attemptControls: 0, attemptRestarts: 0, mockScores: 0, mockDrafts: 0, vocabularyDrafts: 0, aiEvaluations: 0 }

  const include = (snap, category) => {
    if (!snap?.exists || refs.has(snap.ref.path)) return
    refs.set(snap.ref.path, { snap, category })
    counts[category] += 1
  }
  const assertSameSchool = data => {
    if (schoolIdOf(data) !== schoolId) {
      throw new HttpsError('failed-precondition', 'A linked record has a different school. Deletion stopped for review.')
    }
  }
  const belongs = data => {
    // A conflicting uid/studentId pair must never result in cross-account deletion.
    if (data?.uid && data.uid !== studentId) return false
    if (data?.studentId && data.studentId !== studentId) return false
    return data?.uid === studentId || data?.studentId === studentId
  }
  const getByStudent = async collectionName => {
    const source = db.collection(collectionName)
    return Promise.all([
      source.where('uid', '==', studentId).get(),
      source.where('studentId', '==', studentId).get()
    ]).then(snaps => {
      const unique = new Map()
      snaps.flatMap(snap => snap.docs).forEach(snap => unique.set(snap.ref.path, snap))
      return [...unique.values()]
    })
  }

  const canonicalSubmissionRef = db.doc(`${config.submissionCollection}/${studentId}_${contentId}`)
  const controlRef = db.doc(`${ATTEMPT_CONTROL_COLLECTION}/${attemptControlId(studentId, config.contentType, contentId)}`)
  const draftRef = config.contentType === 'vocabulary'
    ? db.doc(`vocabularyDrafts/${studentId}_${contentId}`)
    : config.contentType === 'mock'
      ? db.doc('mockDrafts/' + attemptControlId(studentId, 'mock', contentId)) : null
  const canonicalScoreRef = config.contentType === 'mock'
    ? db.doc(`scores/${studentId}_${contentId}`)
    : null

  const [submissions, histories, currentSnap, controlSnap, draftSnap, scores, canonicalScoreSnap, aiEvaluations, restarts, drafts] = await Promise.all([
    getByStudent(config.submissionCollection),
    getByStudent(ATTEMPT_HISTORY_COLLECTION),
    canonicalSubmissionRef.get(),
    controlRef.get(),
    draftRef ? draftRef.get() : Promise.resolve(null),
    canonicalScoreRef ? getByStudent('scores') : Promise.resolve([]),
    canonicalScoreRef ? canonicalScoreRef.get() : Promise.resolve(null),
    ['writing', 'mock'].includes(config.contentType)
      ? getByStudent('aiWritingEvaluations') : Promise.resolve([]),
    getByStudent('submissionAttemptRestarts'),
    config.contentType === 'vocabulary' ? getByStudent('vocabularyDrafts') : Promise.resolve([])
  ])

  const allSubmissions = new Map(submissions.map(snap => [snap.ref.path, snap]))
  if (currentSnap.exists) allSubmissions.set(currentSnap.ref.path, currentSnap)
  for (const snap of allSubmissions.values()) {
    const data = snap.data() || {}
    if (!submissionMatchesContent(config, data, contentId)) {
      if (snap.ref.path === canonicalSubmissionRef.path) {
        throw new HttpsError('failed-precondition', 'The canonical submission has conflicting content. Deletion stopped.')
      }
      continue
    }
    if (!belongs(data)) {
      throw new HttpsError('failed-precondition', 'A matching submission has conflicting student ownership.')
    }
    assertSameSchool(data)
    include(snap, 'submissions')
  }

  for (const snap of histories) {
    const data = snap.data() || {}
    if (data.contentId !== contentId || data.contentType !== config.contentType) continue
    if (data.sourceCollection !== config.sourceCollection ||
        data.submissionCollection !== config.submissionCollection || !belongs(data)) {
      throw new HttpsError('failed-precondition', 'Attempt history is inconsistent; deletion stopped for review.')
    }
    assertSameSchool(data)
    include(snap, 'attemptHistory')
  }

  for (const snap of restarts) {
    const data = snap.data() || {}
    if (data.contentId !== contentId || data.contentType !== config.contentType) continue
    if (!belongs(data) || data.sourceCollection !== config.sourceCollection || data.submissionCollection !== config.submissionCollection) {
      throw new HttpsError('failed-precondition', 'Restart history is inconsistent; deletion stopped for review.')
    }
    assertSameSchool(data)
    include(snap, 'attemptRestarts')
  }

  // P5A-2B: an audited permanent result deletion must also erase all AI
  // evaluations for every attempt of this precise student/content pair.
  for (const snap of aiEvaluations) {
    const data = snap.data() || {}
    if (data.contentId !== contentId || data.contentType !== config.contentType) continue
    if (!belongs(data) || data.context !== (config.contentType === 'mock' ? 'mock' : 'homework')) {
      throw new HttpsError('failed-precondition', 'AI evaluation ownership is inconsistent; deletion stopped.')
    }
    assertSameSchool(data)
    include(snap, 'aiEvaluations')
  }

  if (controlSnap.exists) {
    const data = controlSnap.data() || {}
    if (!belongs(data) || data.contentId !== contentId || data.contentType !== config.contentType ||
        data.sourceCollection !== config.sourceCollection || data.submissionCollection !== config.submissionCollection) {
      throw new HttpsError('failed-precondition', 'Attempt control is inconsistent; deletion stopped for review.')
    }
    assertSameSchool(data)
    include(controlSnap, 'attemptControls')
  }

  const allDrafts = new Map(drafts.map(snap => [snap.ref.path, snap]))
  if (draftSnap?.exists) allDrafts.set(draftSnap.ref.path, draftSnap)
  for (const snap of allDrafts.values()) {
    const data = snap.data() || {}
    if (config.contentType === 'mock') {
      if (data.contentId !== contentId || data.uid !== studentId || data.studentId !== studentId) {
        throw new HttpsError('failed-precondition', 'Mock draft has inconsistent ownership.')
      }
      assertSameSchool(data)
      include(snap, 'mockDrafts')
      continue
    }
    if (data.vocabularyTestId !== contentId) continue
    if (data.uid !== studentId || data.studentId !== studentId) {
      throw new HttpsError('failed-precondition', 'Vocabulary draft has inconsistent ownership. Deletion stopped.')
    }
    assertSameSchool(data)
    include(snap, 'vocabularyDrafts')
  }

  if (canonicalScoreRef) {
    const allScores = new Map(scores.map(snap => [snap.ref.path, snap]))
    if (canonicalScoreSnap.exists) allScores.set(canonicalScoreSnap.ref.path, canonicalScoreSnap)
    for (const snap of allScores.values()) {
      const data = snap.data() || {}
      if (data.mockTestId !== contentId && data.mockId !== contentId) {
        if (snap.ref.path === canonicalScoreRef.path) {
          throw new HttpsError('failed-precondition', 'The canonical Mock score belongs to different content.')
        }
        continue
      }
      if (!belongs(data)) {
        throw new HttpsError('failed-precondition', 'The linked Mock score belongs to another student.')
      }
      assertSameSchool(data)
      include(snap, 'mockScores')
    }
  }

  // P5A-2B: deterministic AI report sentinels prevent a new AI job from
  // appearing after the deletion preview but before the atomic delete.
  const aiSentinelRefs = []
  if (config.contentType === 'writing' || config.contentType === 'mock') {
    const attemptNumbers = new Set()
    for (const snap of allSubmissions.values()) {
      const item = snap.data() || {}
      if (submissionMatchesContent(config, item, contentId) && belongs(item)) {
        attemptNumbers.add(attemptNumberOf(item))
      }
    }
    for (const snap of histories) {
      const item = snap.data() || {}
      if (item.contentType === config.contentType && item.contentId === contentId && belongs(item)) {
        attemptNumbers.add(attemptNumberOf(item))
      }
    }
    if (attemptNumbers.size > RESULT_DELETE_MAX_RECORDS) {
      throw new HttpsError('resource-exhausted', 'Too many Writing attempts for atomic AI result deletion.')
    }
    for (const attemptNumber of attemptNumbers) {
      const jobId = createHash('sha256').update([
        'ai-writing-v1', studentId,
        config.contentType === 'mock' ? 'mock' : 'homework',
        contentId, attemptNumber
      ].join('\0'), 'utf8').digest('hex')
      aiSentinelRefs.push(db.doc(`aiWritingEvaluations/${jobId}`))
    }
  }

  const records = [...refs.values()].sort((a, b) => a.snap.ref.path.localeCompare(b.snap.ref.path))
  if (records.length > RESULT_DELETE_MAX_RECORDS) {
    throw new HttpsError('resource-exhausted',
      'Too many linked records for one atomic deletion. Contact an administrator for a supervised cleanup.')
  }
  return {
    records,
    counts,
    totalRecords: records.length,
    previewToken: resultDeleteFingerprint({ config, studentId, contentId, records }),
    canonicalSubmissionRef,
    controlRef,
    draftRef,
    canonicalScoreRef,
    aiSentinelRefs
  }
}

async function managedResultDeletionContext(request) {
  // Irreversible student result erasure is ADMIN-ONLY. Source authorship
  // is historical and must not give transferred teachers a delete capability.
  const manager = await requireAdmin(request)
  const data = request.data || {}
  const config = submissionContentConfigFor(data.contentType)
  const contentId = assertDocumentId(data.contentId, 'Content ID')
  const studentId = assertDocumentId(data.studentId, 'Student ID')
  const source = await getSource(config.sourceCollection, contentId)
  if (!managerCanManageSource(manager, source)) {
    throw new HttpsError('permission-denied', 'You cannot permanently delete this result.')
  }
  const schoolId = schoolIdOf(source)
  const studentSnap = await db.doc(`users/${studentId}`).get()
  if (!studentSnap.exists || studentSnap.data()?.role !== 'student' ||
      schoolIdOf(studentSnap.data() || {}) !== schoolId) {
    throw new HttpsError('permission-denied', 'This learner is not in the content school.')
  }
  return { manager, config, contentId, studentId, schoolId, source }
}

exports.previewManagedSubmissionPermanentDelete = onCall(async request => {
  const ctx = await managedResultDeletionContext(request)
  const deletion = await collectManagedResultDeletion(ctx)
  return {
    ok: true,
    contentType: ctx.config.contentType,
    contentId: ctx.contentId,
    studentId: ctx.studentId,
    counts: deletion.counts,
    totalRecords: deletion.totalRecords,
    previewToken: deletion.previewToken
  }
})

exports.permanentlyDeleteManagedSubmissionResult = onCall(async request => {
  const ctx = await managedResultDeletionContext(request)
  const data = request.data || {}
  if (data.confirmPermanentDelete !== true || data.confirmationPhrase !== 'DELETE RESULTS') {
    throw new HttpsError('invalid-argument', 'Type DELETE RESULTS to confirm permanent deletion.')
  }
  if (typeof data.previewToken !== 'string' || !/^[a-f0-9]{64}$/.test(data.previewToken)) {
    throw new HttpsError('invalid-argument', 'A valid deletion preview is required.')
  }
  const deletion = await collectManagedResultDeletion(ctx)
  if (deletion.totalRecords === 0) {
    throw new HttpsError('not-found', 'No remaining result records were found for this student and content.')
  }
  if (data.previewToken !== deletion.previewToken) {
    throw new HttpsError('failed-precondition', 'Results changed since preview. Cancel and review the deletion again.')
  }

  const auditRef = db.collection('resultModerationAudit').doc()
  const sourceRef = db.doc(`${ctx.config.sourceCollection}/${ctx.contentId}`)
  const studentRef = db.doc(`users/${ctx.studentId}`)
  const managerRef = db.doc(`users/${ctx.manager.uid}`)
  const selectedRefs = deletion.records.map(item => item.snap.ref)
  const sentinelRefs = [deletion.canonicalSubmissionRef, deletion.controlRef,
    deletion.draftRef, deletion.canonicalScoreRef, ...deletion.aiSentinelRefs].filter(Boolean)
  const readRefs = new Map([sourceRef, studentRef, managerRef, ...selectedRefs, ...sentinelRefs]
    .map(ref => [ref.path, ref]))

  await db.runTransaction(async tx => {
    // Read every relevant document before writing. A changed version aborts the
    // operation so it cannot partially remove another user's latest submission.
    const snaps = await tx.getAll(...readRefs.values())
    const byPath = new Map(snaps.map(snap => [snap.ref.path, snap]))
    const source = byPath.get(sourceRef.path)
    const student = byPath.get(studentRef.path)
    const manager = byPath.get(managerRef.path)
    if (!source?.exists || !student?.exists || !manager?.exists ||
        student.data()?.role !== 'student' || schoolIdOf(student.data() || {}) !== ctx.schoolId ||
        manager.data()?.status !== 'approved' || manager.data()?.deleted === true ||
        manager.data()?.role !== 'admin' ||
        !managerCanManageSource({ uid: ctx.manager.uid, profile: manager.data() }, source.data())) {
      throw new HttpsError('permission-denied', 'The result deletion authorization changed.')
    }

    for (const sentinelRef of sentinelRefs) {
      const snap = byPath.get(sentinelRef.path)
      if (snap?.exists && !deletion.records.some(item => item.snap.ref.path === sentinelRef.path)) {
        throw new HttpsError('aborted', 'A new linked result appeared. Preview the deletion again.')
      }
    }
    for (const { snap } of deletion.records) {
      const fresh = byPath.get(snap.ref.path)
      if (!fresh?.exists || !fresh.updateTime.isEqual(snap.updateTime)) {
        throw new HttpsError('aborted', 'A result changed. Preview the deletion again.')
      }
    }

    for (const { snap } of deletion.records) tx.delete(snap.ref)
    tx.create(auditRef, {
      schemaVersion: 2,
      action: 'permanently_delete_results',
      schoolId: ctx.schoolId,
      contentType: ctx.config.contentType,
      contentId: ctx.contentId,
      // Keep only identifiers and record counts in the protected audit, never answers.
      studentId: ctx.studentId,
      performedBy: ctx.manager.uid,
      performedByRole: manager.data().role,
      counts: deletion.counts,
      deletedDocuments: deletion.totalRecords,
      createdAt: FieldValue.serverTimestamp()
    })
  })

  return {
    ok: true,
    contentType: ctx.config.contentType,
    contentId: ctx.contentId,
    studentId: ctx.studentId,
    deletedDocuments: deletion.totalRecords,
    counts: deletion.counts
  }
})

// Q1B-B candidate: audited, preview-first server cascades for the two remaining
// legacy deletion paths. No browser-side multi-document deletion is permitted.
// Caps deliberately fail closed rather than partially deleting large cohorts.
const LEGACY_RESULT_CASCADE_LIMIT = 160

function legacyCascadeFingerprint(identity, records, guardRecords = []) {
  const parts = [...records, ...guardRecords].map(({ snap }) =>
    `${snap.ref.path}:${snap.updateTime?.seconds || 0}:${snap.updateTime?.nanoseconds || 0}`
  ).sort()
  return createHash('sha256').update([identity, ...parts].join('\n'), 'utf8').digest('hex')
}

async function legacyCascadeFind(collectionName, field, value, group = false) {
  const ref = group ? db.collectionGroup(collectionName) : db.collection(collectionName)
  const snap = await ref.where(field, '==', value).limit(LEGACY_RESULT_CASCADE_LIMIT + 1).get()
  if (snap.size > LEGACY_RESULT_CASCADE_LIMIT) {
    throw new HttpsError('resource-exhausted',
      'This deletion includes too many linked records for one safe transaction. Contact an administrator for a supervised cleanup.')
  }
  return snap.docs
}

async function legacyCascadeFindMulti(collectionName, fields, value, group = false) {
  const results = await Promise.all(fields.map(field =>
    legacyCascadeFind(collectionName, field, value, group)
  ))
  const found = new Map()
  for (const snap of results.flat()) found.set(snap.ref.path, snap)
  return [...found.values()]
}

function legacyCascadeCheckRecordSchool(snap, schoolId, label) {
  if (schoolIdOf(snap.data() || {}) !== schoolId) {
    throw new HttpsError('failed-precondition', `${label} has a conflicting institution. Deletion stopped.`)
  }
}

function legacyCascadeCheckOwnership(data, expectedStudentId = '') {
  const owners = ['uid', 'studentId', 'userId']
    .map(field => typeof data[field] === 'string' ? data[field].trim() : '')
    .filter(Boolean)
  if (owners.length === 0 || new Set(owners).size !== 1 ||
      (expectedStudentId && owners[0] !== expectedStudentId)) {
    throw new HttpsError('failed-precondition',
      'A linked record has ambiguous or conflicting student ownership. Deletion stopped.')
  }
  return owners[0]
}

function isLegacyMockScore(data) {
  return data.source === 'mock_test' || data.source === 'mock' ||
    Boolean(data.mockTestId) || Boolean(data.mockId)
}

function newLegacyCascadeCollector() {
  const found = new Map()
  const guards = new Map()
  const counts = {}
  const include = (snap, category) => {
    if (!snap?.exists || found.has(snap.ref.path)) return
    if (found.size >= LEGACY_RESULT_CASCADE_LIMIT) {
      throw new HttpsError('resource-exhausted',
        'Too many linked records for one safe transaction. No records have been deleted.')
    }
    found.set(snap.ref.path, { snap, category })
    counts[category] = (counts[category] || 0) + 1
  }
  const guard = snap => {
    if (snap?.exists) guards.set(snap.ref.path, { snap })
  }
  return { found, guards, counts, include, guard }
}

async function collectLegacyStudentResultPurge({ studentId, schoolId, scope }) {
  const c = newLegacyCascadeCollector()
  const types = scope === 'mock' ? ['mock'] : ['reading', 'listening', 'vocabulary', 'writing']
  for (const type of types) {
    const config = SUBMISSION_CONTENT_CONFIG[type]
    for (const snap of await legacyCascadeFindMulti(config.submissionCollection,
      ['uid', 'studentId', 'userId'], studentId)) {
      legacyCascadeCheckRecordSchool(snap, schoolId, 'Student submission')
      legacyCascadeCheckOwnership(snap.data() || {}, studentId)
      c.include(snap, 'submissions')
    }
  }
  for (const collectionName of [ATTEMPT_HISTORY_COLLECTION, ATTEMPT_CONTROL_COLLECTION, 'submissionAttemptRestarts']) {
    for (const snap of await legacyCascadeFindMulti(collectionName, ['uid', 'studentId', 'userId'], studentId)) {
      const data = snap.data() || {}
      if (!types.includes(data.contentType)) continue
      const config = SUBMISSION_CONTENT_CONFIG[data.contentType]
      if (!config || data.sourceCollection !== config.sourceCollection ||
          data.submissionCollection !== config.submissionCollection) {
        throw new HttpsError('failed-precondition', 'A saved attempt has inconsistent content metadata.')
      }
      legacyCascadeCheckRecordSchool(snap, schoolId, 'Attempt history/control')
      legacyCascadeCheckOwnership(data, studentId)
      c.include(snap, collectionName === ATTEMPT_HISTORY_COLLECTION ? 'attemptHistory' : collectionName === ATTEMPT_CONTROL_COLLECTION ? 'attemptControls' : 'attemptRestarts')
    }
  }
  if (scope === 'mock') {
    for (const snap of await legacyCascadeFind('mockDrafts', 'uid', studentId)) {
      legacyCascadeCheckRecordSchool(snap, schoolId, 'Mock draft')
      legacyCascadeCheckOwnership(snap.data(), studentId)
      c.include(snap, 'mockDrafts')
    }
    // Resource grants are only used to open linked Mock sections. When all
    // results in this student's Mock scope are purged, discard these grants.
    for (const group of ['readings', 'listenings']) {
      for (const snap of await legacyCascadeFind(`mockResourceAccess/${studentId}/${group}`, 'uid', studentId)) {
        const parts = snap.ref.path.split('/')
        const data = snap.data() || {}
        if (parts.length !== 4 || parts[0] !== 'mockResourceAccess' ||
            parts[1] !== studentId || parts[2] !== group ||
            data.uid !== studentId || data.sourceCollection !== group ||
            data.sourceId !== parts[3]) {
          throw new HttpsError('failed-precondition', 'Mock resource access has conflicting ownership.')
        }
        c.include(snap, 'mockResourceAccess')
      }
    }
    for (const snap of await legacyCascadeFindMulti('scores', ['uid', 'studentId', 'userId'], studentId)) {
      const data = snap.data() || {}
      if (!isLegacyMockScore(data)) continue // Never erase manual scores.
      legacyCascadeCheckRecordSchool(snap, schoolId, 'Mock score')
      legacyCascadeCheckOwnership(data, studentId)
      c.include(snap, 'mockScores')
    }
  } else {
    for (const snap of await legacyCascadeFindMulti('vocabularyDrafts', ['uid', 'studentId', 'userId'], studentId)) {
      legacyCascadeCheckRecordSchool(snap, schoolId, 'Vocabulary draft')
      legacyCascadeCheckOwnership(snap.data() || {}, studentId)
      c.include(snap, 'vocabularyDrafts')
    }
  }

  // Deleting all a student's historical results while an assignment is still
  // active can race a new submission. Require Hide first and watch its version.
  const assignmentSnaps = await legacyCascadeFind('studentAccess', 'uid', studentId)
  for (const snap of assignmentSnaps) {
    const data = snap.data() || {}
    if (!types.includes(data.contentType) || data.accessType !== 'assignment') continue
    legacyCascadeCheckRecordSchool(snap, schoolId, 'Student assignment')
    legacyCascadeCheckOwnership(data, studentId)
    c.guard(snap)
  }
  const activeAssignments = [...c.guards.values()].filter(({ snap }) =>
    snap.data()?.status === 'active'
  ).length
  return {
    ...c,
    activeAssignments,
    ready: activeAssignments === 0,
    blockingReason: activeAssignments > 0
      ? `Hide this student's ${scope === 'mock' ? 'mock' : 'homework'} results/assignments first, then preview again.`
      : '',
    totalRecords: c.found.size,
    previewToken: legacyCascadeFingerprint(`student:${schoolId}:${studentId}:${scope}`,
      [...c.found.values()], [...c.guards.values()])
  }
}

function mockReferencesLegacySource(mock, type, contentId) {
  if (type === 'reading') return mock.readingId === contentId ||
    (Array.isArray(mock.readingIds) && mock.readingIds.includes(contentId))
  if (type === 'listening') return mock.listeningId === contentId ||
    (Array.isArray(mock.listeningIds) && mock.listeningIds.includes(contentId))
  if (type === 'writing') return mock.writingId === contentId
  return false
}

async function legacyMockReferenceGuards(type, contentId) {
  if (!['reading', 'listening', 'writing'].includes(type)) return []
  const fields = type === 'reading' ? ['readingId'] : type === 'listening' ? ['listeningId'] : ['writingId']
  const refs = await legacyCascadeFindMulti('mockTests', fields, contentId)
  if (type === 'reading' || type === 'listening') {
    const arraySnaps = await db.collection('mockTests')
      .where(`${type}Ids`, 'array-contains', contentId)
      .limit(LEGACY_RESULT_CASCADE_LIMIT + 1).get()
    if (arraySnaps.size > LEGACY_RESULT_CASCADE_LIMIT) {
      throw new HttpsError('resource-exhausted', 'Too many Mock Test references for a safe deletion.')
    }
    refs.push(...arraySnaps.docs)
  }
  return [...new Map(refs.filter(s => mockReferencesLegacySource(s.data() || {}, type, contentId))
    .map(s => [s.ref.path, s])).values()]
}

async function collectLegacyContentPurge({ manager, config, contentId, sourceSnap }) {
  const schoolId = schoolIdOf(sourceSnap.data() || {})
  const c = newLegacyCascadeCollector()
  c.include(sourceSnap, 'content')
  const isArchived = sourceSnap.data()?.archived === true
  if (['reading', 'listening', 'vocabulary'].includes(config.contentType)) {
    const projectionCollection = OBJECTIVE_CONFIG[config.contentType].publicCollection
    const projection = await db.doc(`${projectionCollection}/${contentId}`).get()
    if (projection.exists) {
      legacyCascadeCheckRecordSchool(projection, schoolId, 'Student projection')
      c.include(projection, 'studentProjections')
    }
  }

  const submissionSnaps = await legacyCascadeFindMulti(config.submissionCollection,
    config.parentFields, contentId)
  for (const snap of submissionSnaps) {
    const data = snap.data() || {}
    if (!submissionMatchesContent(config, data, contentId)) continue
    legacyCascadeCheckRecordSchool(snap, schoolId, 'Student submission')
    legacyCascadeCheckOwnership(data)
    c.include(snap, 'submissions')
  }

  for (const collectionName of [ATTEMPT_HISTORY_COLLECTION, ATTEMPT_CONTROL_COLLECTION, 'submissionAttemptRestarts']) {
    const docs = await legacyCascadeFind(collectionName, 'contentId', contentId)
    for (const snap of docs) {
      const data = snap.data() || {}
      if (data.contentType !== config.contentType) continue
      if (data.sourceCollection !== config.sourceCollection ||
          data.submissionCollection !== config.submissionCollection) {
        throw new HttpsError('failed-precondition', 'A saved attempt has inconsistent source metadata.')
      }
      legacyCascadeCheckRecordSchool(snap, schoolId, 'Attempt history/control')
      legacyCascadeCheckOwnership(data)
      c.include(snap, collectionName === ATTEMPT_HISTORY_COLLECTION ? 'attemptHistory' : collectionName === ATTEMPT_CONTROL_COLLECTION ? 'attemptControls' : 'attemptRestarts')
    }
  }

  if (config.contentType === 'reading' || config.contentType === 'listening') {
    // Old grants remain in subcollections even after a Mock is archived or
    // removed. Delete grants that point to a source being permanently erased.
    const group = config.sourceCollection
    for (const snap of await legacyCascadeFind(group, 'sourceId', contentId, true)) {
      const parts = snap.ref.path.split('/')
      if (parts.length !== 4 || parts[0] !== 'mockResourceAccess' || parts[2] !== group) continue
      const data = snap.data() || {}
      if (data.uid !== parts[1] || data.sourceId !== contentId || data.sourceCollection !== group) {
        throw new HttpsError('failed-precondition', 'A linked Mock resource access is inconsistent.')
      }
      c.include(snap, 'mockResourceAccess')
    }
  }
  if (config.contentType === 'mock') {
    for (const snap of await legacyCascadeFindMulti('scores', ['mockTestId', 'mockId'], contentId)) {
      legacyCascadeCheckRecordSchool(snap, schoolId, 'Mock score')
      legacyCascadeCheckOwnership(snap.data() || {})
      c.include(snap, 'mockScores')
    }
    for (const group of ['readings', 'listenings']) {
      for (const snap of await legacyCascadeFind(group, 'mockTestId', contentId, true)) {
        const parts = snap.ref.path.split('/')
        if (parts.length !== 4 || parts[0] !== 'mockResourceAccess' || parts[2] !== group) continue
        const data = snap.data() || {}
        if (data.uid !== parts[1] || data.sourceId !== parts[3] ||
            data.sourceCollection !== group || data.mockTestId !== contentId) {
          throw new HttpsError('failed-precondition', 'Mock resource access ownership is inconsistent.')
        }
        c.include(snap, 'mockResourceAccess')
      }
    }
  }
  if (config.contentType === 'vocabulary') {
    for (const snap of await legacyCascadeFind('vocabularyDrafts', 'vocabularyTestId', contentId)) {
      legacyCascadeCheckRecordSchool(snap, schoolId, 'Vocabulary draft')
      legacyCascadeCheckOwnership(snap.data() || {})
      c.include(snap, 'vocabularyDrafts')
    }
  }
  if (config.contentType === 'mock') {
    for (const snap of await legacyCascadeFind('mockDrafts', 'contentId', contentId)) {
      legacyCascadeCheckRecordSchool(snap, schoolId, 'Mock draft')
      legacyCascadeCheckOwnership(snap.data())
      c.include(snap, 'mockDrafts')
    }
  }
  for (const snap of await legacyCascadeFind('studentAccess', 'contentId', contentId)) {
    const data = snap.data() || {}
    if (data.contentType !== config.contentType || data.sourceCollection !== config.sourceCollection ||
        data.accessType !== 'assignment') continue
    legacyCascadeCheckRecordSchool(snap, schoolId, 'Student assignment')
    legacyCascadeCheckOwnership(data)
    c.include(snap, 'studentAccess')
  }
  const refs = await legacyMockReferenceGuards(config.contentType, contentId)
  for (const ref of refs) c.guard(ref)
  const blockingReason = !isArchived
    ? 'Archive this content first, then preview its permanent deletion again.'
    : refs.length ? 'This content is used by another Mock Test. Unlink it from every Mock Test first.' : ''
  return {
    ...c,
    ready: !blockingReason,
    blockingReason,
    totalRecords: c.found.size,
    previewToken: legacyCascadeFingerprint(`content:${schoolId}:${config.contentType}:${contentId}`,
      [...c.found.values()], [...c.guards.values()])
  }
}

function legacyCascadePreviewPayload(data, identity, collectionResult) {
  return {
    ok: true,
    ...identity,
    counts: collectionResult.counts,
    totalRecords: collectionResult.totalRecords,
    ready: collectionResult.ready,
    blockingReason: collectionResult.blockingReason,
    previewToken: collectionResult.previewToken
  }
}

async function legacyCascadeExecute({ request, kind, context, collected, confirmPhrase }) {
  const data = request.data || {}
  if (data.confirmPermanentDelete !== true || data.confirmationPhrase !== confirmPhrase ||
      typeof data.previewToken !== 'string' || !/^[a-f0-9]{64}$/.test(data.previewToken)) {
    throw new HttpsError('invalid-argument', `Type ${confirmPhrase} and use a fresh deletion preview.`)
  }
  if (!collected.ready || !collected.totalRecords) {
    throw new HttpsError('failed-precondition', collected.blockingReason || 'No deletable records were found.')
  }
  if (collected.previewToken !== data.previewToken) {
    throw new HttpsError('failed-precondition', 'Linked records changed since preview. Cancel and preview again.')
  }

  const managerRef = db.doc(`users/${context.manager.uid}`)
  const studentRef = kind === 'student' ? db.doc(`users/${context.studentId}`) : null
  const sourceRef = kind === 'content'
    ? db.doc(`${context.config.sourceCollection}/${context.contentId}`) : null
  const readRefs = new Map([managerRef, studentRef, sourceRef,
    ...[...collected.found.values(), ...collected.guards.values()].map(item => item.snap.ref)]
    .filter(Boolean).map(ref => [ref.path, ref]))
  const auditRef = db.collection('resultModerationAudit').doc()

  await db.runTransaction(async tx => {
    const fresh = await tx.getAll(...readRefs.values())
    const byPath = new Map(fresh.map(snap => [snap.ref.path, snap]))
    const manager = byPath.get(managerRef.path)
    if (!manager?.exists || manager.data()?.role !== context.manager.profile.role ||
        manager.data()?.status !== 'approved' || manager.data()?.deleted === true) {
      throw new HttpsError('permission-denied', 'Your staff authorization changed during deletion.')
    }
    if (kind === 'student') {
      if (manager.data()?.role !== 'admin') {
        throw new HttpsError('permission-denied', 'Admin role required for bulk deletion.')
      }
      const student = byPath.get(studentRef.path)
      if (!student?.exists || student.data()?.role !== 'student' ||
          schoolIdOf(student.data() || {}) !== context.schoolId) {
        throw new HttpsError('permission-denied', 'The selected student no longer belongs to this institution.')
      }
      for (const { snap } of collected.guards.values()) {
        const now = byPath.get(snap.ref.path)
        if (!now?.exists || now.data()?.status === 'active') {
          throw new HttpsError('aborted', 'Assignment visibility changed. Hide assignments and preview again.')
        }
      }
    } else {
      const source = byPath.get(sourceRef.path)
      if (manager.data()?.role !== 'admin' || !source?.exists ||
          source.data()?.archived !== true ||
          !managerCanManageSource({ uid: context.manager.uid, profile: manager.data() }, source.data())) {
        throw new HttpsError('permission-denied', 'Content deletion authorization or archive status changed.')
      }
      if (collected.guards.size > 0) {
        throw new HttpsError('failed-precondition', 'A linked Mock Test must be unlinked first.')
      }
    }
    for (const { snap } of [...collected.found.values(), ...collected.guards.values()]) {
      const now = byPath.get(snap.ref.path)
      if (!now?.exists || !now.updateTime.isEqual(snap.updateTime)) {
        throw new HttpsError('aborted', 'Linked records changed since preview. Preview deletion again.')
      }
    }
    for (const { snap } of collected.found.values()) tx.delete(snap.ref)
    tx.create(auditRef, {
      schemaVersion: 3,
      action: kind === 'student' ? 'bulk_permanent_delete_student_results' : 'permanently_delete_content_cascade',
      schoolId: context.schoolId,
      studentId: context.studentId || null,
      scope: context.scope || null,
      contentType: context.config?.contentType || null,
      contentId: context.contentId || null,
      performedBy: context.manager.uid,
      performedByRole: manager.data().role,
      deletedDocuments: collected.totalRecords,
      counts: collected.counts,
      createdAt: FieldValue.serverTimestamp()
    })
  })

  return { ok: true, deletedDocuments: collected.totalRecords, counts: collected.counts }
}

async function legacyStudentPurgeContext(request) {
  const manager = await requireAdmin(request)
  const data = request.data || {}
  const studentId = assertDocumentId(data.studentId, 'Student ID')
  const scope = typeof data.scope === 'string' ? data.scope.trim() : ''
  if (!['mock', 'homework'].includes(scope)) {
    throw new HttpsError('invalid-argument', 'Scope must be mock or homework.')
  }
  const studentSnap = await db.doc(`users/${studentId}`).get()
  if (!studentSnap.exists || studentSnap.data()?.role !== 'student') {
    throw new HttpsError('not-found', 'The selected student was not found.')
  }
  const schoolId = schoolIdOf(studentSnap.data() || {})
  if (schoolId === INDIVIDUAL_SCHOOL_ID || schoolId === PLATFORM_SCHOOL_ID) {
    throw new HttpsError('permission-denied', 'This tool is for institution learners only.')
  }
  return { manager, studentId, scope, schoolId }
}

async function legacyContentPurgeContext(request) {
  // Archiving content is reversible; cascading deletion of *all* linked
  // student history is irreversible, and therefore requires an active admin.
  const manager = await requireAdmin(request)
  const data = request.data || {}
  const config = submissionContentConfigFor(data.contentType)
  const contentId = assertDocumentId(data.contentId, 'Content ID')
  const sourceSnap = await db.doc(`${config.sourceCollection}/${contentId}`).get()
  if (!sourceSnap.exists || !managerCanManageSource(manager, sourceSnap.data() || {})) {
    throw new HttpsError('permission-denied', 'You cannot permanently remove this content.')
  }
  return { manager, config, contentId, sourceSnap, schoolId: schoolIdOf(sourceSnap.data() || {}) }
}

exports.previewLegacyStudentResultPurge = onCall(async request => {
  const ctx = await legacyStudentPurgeContext(request)
  const result = await collectLegacyStudentResultPurge(ctx)
  return legacyCascadePreviewPayload(request.data, { studentId: ctx.studentId, scope: ctx.scope }, result)
})

exports.purgeLegacyStudentResults = onCall(async request => {
  const ctx = await legacyStudentPurgeContext(request)
  const result = await collectLegacyStudentResultPurge(ctx)
  return legacyCascadeExecute({ request, kind: 'student', context: ctx,
    collected: result, confirmPhrase: 'DELETE RESULTS' })
})

exports.previewLegacyContentPurge = onCall(async request => {
  const ctx = await legacyContentPurgeContext(request)
  const result = await collectLegacyContentPurge(ctx)
  return legacyCascadePreviewPayload(request.data,
    { contentType: ctx.config.contentType, contentId: ctx.contentId }, result)
})

exports.purgeLegacyContent = onCall(async request => {
  const ctx = await legacyContentPurgeContext(request)
  const result = await collectLegacyContentPurge(ctx)
  return legacyCascadeExecute({ request, kind: 'content', context: ctx,
    collected: result, confirmPhrase: 'DELETE CONTENT' })
})


const { createAttemptRestartService, attemptGeneration, vocabularyDraftId } = require('./lib/attemptRestart')
const attemptRestarts = createAttemptRestartService({ db, FieldValue, HttpsError, schoolIdOf,
  requireCurrentTeacherAcademicStudent, attemptControlId, attemptHistoryId,
  attemptHistoryPayload, schemaVersion: ATTEMPT_SCHEMA_VERSION })

exports.setSubmissionAttemptControl = onCall({ maxInstances: 20 }, async request => {
  const manager = await requireAssignmentManager(request)
  const data = request.data || {}
  const config = submissionContentConfigFor(data.contentType)
  const contentId = assertDocumentId(data.contentId, 'Content ID')
  const studentId = assertDocumentId(data.studentId, 'Student ID')
  const mode = assertAttemptMode(data.mode)
  const source = await getSource(config.sourceCollection, contentId)

  // This operation is about the current learner, not a source author's
  // historical teacherIds. Canonical membership and active assignment gate it.
  if (source.archived === true) {
    throw new HttpsError('failed-precondition', 'Restore this content before reopening an attempt.')
  }

  const { accessRef } = await requireManagedStudentAssignment(manager, config, source, studentId, contentId)
  const schoolId = schoolIdOf(source)
  await requireCurrentTeacherAcademicStudent({ db, HttpsError, manager, studentId, schoolId })

  const current = await findCurrentSubmissionRecord(config, studentId, contentId)
  // Legacy teacher pages keep their submitted-only retake contract during
  // rollout. Only the new UI can acknowledge and advance a session generation.
  if (mode === 'start_fresh' && data.expectedAttemptGeneration !== undefined) {
    if (data.expectedCurrentSubmissionId !== undefined &&
      (data.expectedCurrentSubmissionId !== (current?.id || '') ||
       Number(data.expectedCurrentAttemptNumber) !== (current ? attemptNumberOf(current.data) : 0))) {
      throw new HttpsError('aborted', 'The student submitted while these options were open. Refresh and try again.')
    }
    return attemptRestarts.startFresh({ manager, config, contentId, studentId, source, accessRef, current,
      mockScore: config.contentType === 'mock' ? await findCurrentMockScoreRecord(studentId, contentId) : null,
      expectedGeneration: data.expectedAttemptGeneration ?? '' })
  }
  if (!current) {
    throw new HttpsError('failed-precondition', 'This student has no submitted attempt to reopen.')
  }

  const controlId = attemptControlId(studentId, config.contentType, contentId)
  const controlRef = db.doc(`${ATTEMPT_CONTROL_COLLECTION}/${controlId}`)
  const mockScore = config.contentType === 'mock'
    ? await findCurrentMockScoreRecord(studentId, contentId)
    : null

  const expectedUpdateMillis = typeof current.updateTime?.toMillis === 'function'
    ? current.updateTime.toMillis()
    : null

  const result = await db.runTransaction(async transaction => {
    const freshSnap = await transaction.get(current.ref)
    if (!freshSnap.exists) {
      throw new HttpsError('aborted', 'The current submission changed. Refresh and try again.')
    }

    if (
      expectedUpdateMillis !== null &&
      typeof freshSnap.updateTime?.toMillis === 'function' &&
      freshSnap.updateTime.toMillis() !== expectedUpdateMillis
    ) {
      throw new HttpsError('aborted', 'The current submission changed. Refresh and try again.')
    }

    const freshData = freshSnap.data() || {}
    if (
      (freshData.uid || freshData.studentId) !== studentId ||
      !submissionMatchesContent(config, freshData, contentId)
    ) {
      throw new HttpsError('failed-precondition', 'The selected submission no longer matches this student and content.')
    }

    const baseAttemptNumber = attemptNumberOf(freshData)
    const nextAttemptNumber = baseAttemptNumber + 1
    const historyRef = db.doc(`${ATTEMPT_HISTORY_COLLECTION}/${attemptHistoryId(controlId, baseAttemptNumber)}`)

    const [controlSnap, historySnap, scoreSnap] = await Promise.all([
      transaction.get(controlRef),
      transaction.get(historyRef),
      mockScore?.ref ? transaction.get(mockScore.ref) : Promise.resolve(null)
    ])
    const [freshSource, freshAssignment] = await Promise.all([
      transaction.get(db.doc(`${config.sourceCollection}/${contentId}`)),
      transaction.get(accessRef)
    ])
    const latestSource = freshSource.exists ? (freshSource.data() || {}) : {}
    const latestAccess = freshAssignment.exists ? (freshAssignment.data() || {}) : {}
    if (!freshSource.exists || schoolIdOf(latestSource) !== schoolId ||
        latestSource.archived === true ||
        latestAccess.uid !== studentId || latestAccess.contentType !== config.contentType ||
        latestAccess.contentId !== contentId || latestAccess.accessType !== 'assignment' ||
        latestAccess.sourceCollection !== config.sourceCollection ||
        schoolIdOf(latestAccess) !== schoolId || latestAccess.status !== 'active' ||
        latestAccess.adminHidden === true) {
      throw new HttpsError('permission-denied', 'Assignment or source authorization changed during reopen.')
    }
    await requireCurrentTeacherAcademicStudent({
      db, HttpsError, manager, studentId, schoolId, tx: transaction
    })

    if (controlSnap.exists) {
      const existingControl = controlSnap.data() || {}
      if (
        existingControl.status === 'open' &&
        existingControl.baseSubmissionId === freshSnap.id &&
        Number(existingControl.baseAttemptNumber) === baseAttemptNumber
      ) {
        transaction.set(controlRef, {
          mode,
          updatedBy: manager.uid,
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true })

        return {
          ok: true,
          alreadyOpen: true,
          mode,
          baseAttemptNumber,
          nextAttemptNumber,
          currentSubmissionId: freshSnap.id
        }
      }

      if (existingControl.status === 'open') {
        throw new HttpsError('failed-precondition', 'A different reopen request is already active for this student and content.')
      }
    }

    if (!historySnap.exists) {
      const historyData = {
        schemaVersion: ATTEMPT_SCHEMA_VERSION,
        uid: studentId,
        studentId,
        schoolId: schoolIdOf(source),
        contentType: config.contentType,
        contentId,
        sourceCollection: config.sourceCollection,
        submissionCollection: config.submissionCollection,
        attemptNumber: baseAttemptNumber,
        sourceSubmissionId: freshSnap.id,
        submittedAt: freshData.submittedAt || '',
        archivedReason: 'reopened_for_new_attempt',
        archivedBy: manager.uid,
        archivedByRole: manager.profile.role,
        archivedAt: FieldValue.serverTimestamp(),
        submissionSnapshot: toPlain(freshData)
      }

      if (scoreSnap?.exists) {
        historyData.sourceScoreId = scoreSnap.id
        historyData.scoreSnapshot = toPlain(scoreSnap.data() || {})
      }

      transaction.create(historyRef, historyData)
    }

    transaction.set(controlRef, {
      schemaVersion: ATTEMPT_SCHEMA_VERSION,
      uid: studentId,
      studentId,
      schoolId: schoolIdOf(source),
      contentType: config.contentType,
      contentId,
      sourceCollection: config.sourceCollection,
      submissionCollection: config.submissionCollection,
      status: 'open',
      mode,
      baseAttemptNumber,
      nextAttemptNumber,
      baseSubmissionId: freshSnap.id,
      baseSubmittedAt: freshData.submittedAt || '',
      baseSubmissionUpdateTime: toPlain(freshSnap.updateTime),
      openedBy: manager.uid,
      openedByRole: manager.profile.role,
      openedAt: FieldValue.serverTimestamp(),
      updatedBy: manager.uid,
      updatedAt: FieldValue.serverTimestamp()
    })

    return {
      ok: true,
      alreadyOpen: false,
      mode,
      baseAttemptNumber,
      nextAttemptNumber,
      currentSubmissionId: freshSnap.id
    }
  })

  return result
})

const { createMockDraft, checkMockSubmissionDraft } = require('./lib/mockDraft')
exports.mockDraft = onCall(createMockDraft({
  db, requireStudent, requireStudentAttemptSource, config: submissionContentConfigFor('mock'),
  assertDocumentId, attemptControlId, assertCurrent: attemptRestarts.assertCurrent,
  findCurrentSubmissionRecord, HttpsError
}))

exports.getStudentSubmissionAttemptState = onCall(async request => {
  const student = await requireStudent(request)
  const data = request.data || {}
  const config = submissionContentConfigFor(data.contentType)
  const contentId = assertDocumentId(data.contentId, 'Content ID')
  // Q2C-2: The attempt-state resume payload can include own old answers.
  // Enforce the same archived/admin-hidden/studentAccess policy as Q2B review.
  const source = await requireStudentAttemptSource(student, config, contentId)

  const controlRef = db.doc(`${ATTEMPT_CONTROL_COLLECTION}/${attemptControlId(student.uid, config.contentType, contentId)}`)
  const [controlSnap, current] = await Promise.all([
    controlRef.get(),
    findCurrentSubmissionRecord(config, student.uid, contentId)
  ])

  const control = controlSnap.exists ? (controlSnap.data() || {}) : null
  const state = attemptControlClientState(control, current)

  if (!state.open) {
    return {
      ok: true,
      contentType: config.contentType,
      contentId,
      currentSubmissionId: current?.id || '',
      ...state,
      resume: {}
    }
  }

  if (
    control.uid !== student.uid ||
    control.contentType !== config.contentType ||
    control.contentId !== contentId ||
    schoolIdOf(control) !== schoolIdOf(source)
  ) {
    throw new HttpsError('permission-denied', 'This reopen request is not valid for your account.')
  }

  if (!current || current.id !== control.baseSubmissionId) {
    throw new HttpsError('failed-precondition', 'Your reopen request is out of date. Ask your teacher to reopen the attempt again.')
  }

  return {
    ok: true,
    contentType: config.contentType,
    contentId,
    currentSubmissionId: current?.id || '',
    ...state,
    resume: control.mode === 'reopen_answers'
      ? attemptResumePayload(config, current)
      : {}
  }
})

async function createImmutableSubmission(config, student, assignmentId, data) {
  const ref = db.doc(`${config.submissionCollection}/${student.uid}_${assignmentId}`)

  await db.runTransaction(async transaction => {
    await attemptRestarts.assertCurrent({ transaction, uid: student.uid, config, contentId: assignmentId,
      generation: data.attemptGeneration, schoolId: student.schoolId })
    const snap = await transaction.get(ref)
    if (snap.exists) {
      throw new HttpsError('already-exists', 'You already submitted this homework.')
    }
    transaction.create(ref, data)
  })

  return ref.id
}

async function getOpenSubmissionAttemptControl(config, uid, contentId, current = null) {
  const controlRef = db.doc(
    `${ATTEMPT_CONTROL_COLLECTION}/${attemptControlId(uid, config.contentType, contentId)}`
  )
  const controlSnap = await controlRef.get()
  if (!controlSnap.exists) return null

  const control = controlSnap.data() || {}
  if (
    control.status !== 'open' ||
    control.uid !== uid ||
    control.contentType !== config.contentType ||
    control.contentId !== contentId ||
    control.sourceCollection !== config.sourceCollection ||
    control.submissionCollection !== config.submissionCollection
  ) {
    return null
  }

  if (current && control.baseSubmissionId !== current.id) return null

  return { ref: controlRef, data: control }
}

function attemptHistoryPayload({
  config,
  student,
  contentId,
  source,
  managerUid = '',
  managerRole = '',
  currentSnap,
  currentData,
  attemptNumber,
  scoreSnap = null
}) {
  const historyData = {
    schemaVersion: ATTEMPT_SCHEMA_VERSION,
    uid: student.uid,
    studentId: student.uid,
    schoolId: schoolIdOf(source),
    contentType: config.contentType,
    contentId,
    sourceCollection: config.sourceCollection,
    submissionCollection: config.submissionCollection,
    attemptNumber,
    sourceSubmissionId: currentSnap.id,
    submittedAt: currentData.submittedAt || '',
    archivedReason: 'reopened_for_new_attempt',
    archivedBy: managerUid,
    archivedByRole: managerRole,
    archivedAt: FieldValue.serverTimestamp(),
    submissionSnapshot: toPlain(currentData)
  }

  if (scoreSnap?.exists) {
    historyData.sourceScoreId = scoreSnap.id
    historyData.scoreSnapshot = toPlain(scoreSnap.data() || {})
  }

  return historyData
}

async function replaceCurrentSubmissionForOpenAttempt({
  config,
  student,
  contentId,
  source,
  current,
  submissionData,
  scoreRecord = null,
  scoreData = null,
  draftRevision
}) {
  const controlId = attemptControlId(student.uid, config.contentType, contentId)
  const controlRef = db.doc(`${ATTEMPT_CONTROL_COLLECTION}/${controlId}`)

  return db.runTransaction(async transaction => {
    await attemptRestarts.assertCurrent({ transaction, uid: student.uid, config, contentId,
      generation: submissionData.attemptGeneration, schoolId: student.schoolId })
    const [currentSnap, controlSnap] = await Promise.all([
      transaction.get(current.ref),
      transaction.get(controlRef)
    ])

    if (!currentSnap.exists || !controlSnap.exists) {
      return { reopened: false }
    }

    const currentData = currentSnap.data() || {}
    const control = controlSnap.data() || {}

    if (
      control.status !== 'open' ||
      control.uid !== student.uid ||
      control.contentType !== config.contentType ||
      control.contentId !== contentId ||
      control.sourceCollection !== config.sourceCollection ||
      control.submissionCollection !== config.submissionCollection ||
      control.baseSubmissionId !== currentSnap.id ||
      (currentData.uid || currentData.studentId) !== student.uid ||
      !submissionMatchesContent(config, currentData, contentId)
    ) {
      return { reopened: false }
    }

    const baseAttemptNumber = attemptNumberOf(currentData)
    const controlBaseAttemptNumber = Number(control.baseAttemptNumber) || 1
    const nextAttemptNumber = Number(control.nextAttemptNumber) || (baseAttemptNumber + 1)

    if (
      controlBaseAttemptNumber !== baseAttemptNumber ||
      nextAttemptNumber !== baseAttemptNumber + 1
    ) {
      throw new HttpsError(
        'failed-precondition',
        'This reopen request is out of date. Ask your teacher to reopen the attempt again.'
      )
    }

    if (config.contentType === 'mock') {
      await checkMockSubmissionDraft(transaction, db.doc('mockDrafts/' + controlId), draftRevision,
        nextAttemptNumber, submissionData.attemptGeneration, HttpsError)
    }
    const historyRef = db.doc(
      `${ATTEMPT_HISTORY_COLLECTION}/${attemptHistoryId(controlId, baseAttemptNumber)}`
    )

    const historySnap = await transaction.get(historyRef)
    const scoreRef = scoreData
      ? (scoreRecord?.ref || db.doc(`scores/${student.uid}_${contentId}`))
      : null
    const scoreSnap = scoreRef ? await transaction.get(scoreRef) : null

    const latestHistoryPayload = attemptHistoryPayload({
      config,
      student,
      contentId,
      source,
      managerUid: control.openedBy || '',
      managerRole: control.openedByRole || '',
      currentSnap,
      currentData,
      attemptNumber: baseAttemptNumber,
      scoreSnap
    })

    // Stage 16L-3A: a teacher may review the current attempt after reopening it
    // but before the student resubmits. Refresh the archived snapshot at the
    // replacement boundary so history preserves the final state of that prior
    // attempt (including any late review/score changes). After the control is
    // consumed this history document is no longer rewritten.
    if (historySnap.exists) {
      transaction.set(historyRef, latestHistoryPayload)
    } else {
      transaction.create(historyRef, latestHistoryPayload)
    }

    const nextSubmission = {
      ...submissionData,
      attemptNumber: nextAttemptNumber,
      attemptSchemaVersion: ATTEMPT_SCHEMA_VERSION,
      previousAttemptNumber: baseAttemptNumber,
      reopenMode: control.mode,
      reopenedBy: control.openedBy || '',
      reopenedAt: control.openedAt || null
    }

    transaction.set(current.ref, nextSubmission)
    if (config.contentType === 'mock') transaction.delete(db.doc('mockDrafts/' + controlId))

    if (scoreRef && scoreData) {
      transaction.set(scoreRef, {
        ...scoreData,
        attemptNumber: nextAttemptNumber,
        attemptSchemaVersion: ATTEMPT_SCHEMA_VERSION,
        previousAttemptNumber: baseAttemptNumber,
        reopenMode: control.mode
      })
    }

    transaction.set(controlRef, {
      status: 'consumed',
      consumedBy: student.uid,
      consumedAt: FieldValue.serverTimestamp(),
      completedAttemptNumber: nextAttemptNumber,
      latestSubmissionId: currentSnap.id,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true })

    return {
      reopened: true,
      mode: control.mode,
      attemptNumber: nextAttemptNumber,
      submissionId: currentSnap.id
    }
  })
}

async function assertAttemptReviewAvailable(config, student, contentId, current) {
  const control = await getOpenSubmissionAttemptControl(config, student.uid, contentId, current)
  if (control) {
    throw new HttpsError(
      'failed-precondition',
      'This homework has been reopened. Submit the new attempt before opening the answer review.'
    )
  }
}

function baseSubmission(source, student) {
  const teacherIds = teacherIdsOf(source)
  return {
    uid: student.uid,
    studentId: student.uid,
    studentEmail: student.email || '',
    studentName: student.profile.name || student.profile.fullName || student.email || '',
    schoolId: schoolIdOf(source),
    teacherId: teacherIds[0] || '',
    teacherIds,
    submittedAt: new Date().toISOString(),
    attemptNumber: 1,
    attemptSchemaVersion: ATTEMPT_SCHEMA_VERSION,
    gradedByServer: true,
    gradingSchemaVersion: 1
  }
}

function countSubmissionWords(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return 0
  return text.split(/\s+/).filter(Boolean).length
}

function writingSubmissionBase(source, student) {
  const teacherIds = teacherIdsOf(source)
  return {
    uid: student.uid,
    studentId: student.uid,
    studentEmail: student.email || '',
    studentName: student.profile.name || student.profile.fullName || student.email || '',
    schoolId: schoolIdOf(source),
    teacherId: teacherIds[0] || '',
    teacherIds,
    submittedAt: new Date().toISOString(),
    attemptNumber: 1,
    attemptSchemaVersion: ATTEMPT_SCHEMA_VERSION
  }
}

exports.submitWritingSecure = onCall({ maxInstances: 20 }, async request => {
  const student = await requireStudent(request)
  const data = request.data || {}
  const writingId = assertDocumentId(data.writingId, 'Writing ID')
  const rawTask1Answer = typeof data.task1Answer === 'string' ? data.task1Answer : ''
  const rawTask2Answer = typeof data.task2Answer === 'string' ? data.task2Answer : ''
  const autoSubmitted = data.autoSubmitted === true
  const finishedLate = data.finishedLate === true
  // Choice is made by the student AT submission, not later. Automatic timer
  // submissions always go to the teacher and never spend an AI credit.
  if (data.aiReviewChoice !== undefined &&
      !['teacher', 'ai'].includes(data.aiReviewChoice)) {
    throw new HttpsError('invalid-argument', 'Choose Check with AI or Send to Teacher.')
  }
  const aiReviewChoice = autoSubmitted || finishedLate ? 'teacher'
    : data.aiReviewChoice === 'ai' ? 'ai' : 'teacher'

  assertJsonSize(
    { task1Answer: rawTask1Answer, task2Answer: rawTask2Answer },
    'Writing submission payload',
    180000
  )

  const config = submissionContentConfigFor('writing')
  const source = await getSource(config.sourceCollection, writingId)
  await requireAvailableStudentSource({
    source,
    student,
    contentType: config.contentType,
    contentId: writingId,
    sourceCollection: config.sourceCollection
  })

  // Fails CLOSED before the submission record is written if entitlement was
  // removed since the student opened the page. Server owns the billing route.
  const aiChoiceOptions = aiReviewChoice === 'ai'
    ? await aiWritingSubmissionChoice.getOptionsForStudent(student, writingId)
    : null
  if (aiChoiceOptions && aiChoiceOptions.canChooseAi !== true) {
    throw new HttpsError('failed-precondition',
      'AI evaluation is unavailable for this assignment. Choose Send to Teacher.')
  }
  const aiBillingMode = aiChoiceOptions?.billingMode || 'none'

  const writingMode = source.contentType || source.writingMode || 'full_writing'
  const task1Enabled = writingMode !== 'task2_only'
  const task2Enabled = writingMode !== 'task1_only'
  const task1Answer = task1Enabled ? safeString(rawTask1Answer, 50000) : ''
  const task2Answer = task2Enabled ? safeString(rawTask2Answer, 80000) : ''

  await attemptRestarts.assertCurrent({ uid: student.uid, config, contentId: writingId,
    generation: data.attemptGeneration, schoolId: student.schoolId })

  const existing = await findCurrentSubmissionRecord(config, student.uid, writingId)
  if (existing) {
    const openControl = await getOpenSubmissionAttemptControl(
      config,
      student.uid,
      writingId,
      existing
    )

    if (!openControl) {
      return {
        alreadySubmitted: true,
        attemptNumber: attemptNumberOf(existing.data),
        submission: {
          id: existing.id,
          ...toPlain(existing.data)
        }
      }
    }
  }

  const submission = {
    ...writingSubmissionBase(source, student),
    attemptGeneration: attemptGeneration(data.attemptGeneration),
    writingId,
    contentType: writingMode,
    writingMode,
    task1Enabled,
    task2Enabled,
    task1Answer,
    task2Answer,
    task1WordCount: task1Enabled ? countSubmissionWords(task1Answer) : 0,
    task2WordCount: task2Enabled ? countSubmissionWords(task2Answer) : 0,
    finishedLate,
    autoSubmitted,
    aiReviewChoice,
    aiBillingMode,
    reviewed: false,
    review: null,
    archived: false
  }

  if (existing) {
    const attemptResult = await replaceCurrentSubmissionForOpenAttempt({
      config,
      student,
      contentId: writingId,
      source,
      current: existing,
      submissionData: submission
    })

    if (!attemptResult.reopened) {
      const raced = await findCurrentSubmissionRecord(config, student.uid, writingId)
      return {
        alreadySubmitted: true,
        attemptNumber: raced ? attemptNumberOf(raced.data) : attemptNumberOf(existing.data),
        submission: raced
          ? { id: raced.id, ...toPlain(raced.data) }
          : { id: existing.id, ...toPlain(existing.data) }
      }
    }

    const stored = {
      ...submission,
      attemptNumber: attemptResult.attemptNumber,
      attemptSchemaVersion: ATTEMPT_SCHEMA_VERSION,
      previousAttemptNumber: attemptNumberOf(existing.data),
      reopenMode: attemptResult.mode
    }

    return {
      alreadySubmitted: false,
      reopenedAttempt: true,
      attemptNumber: attemptResult.attemptNumber,
      submission: {
        id: attemptResult.submissionId,
        ...toPlain(stored)
      }
    }
  }

  try {
    const submissionId = await createImmutableSubmission(config, student, writingId, submission)
    return {
      alreadySubmitted: false,
      reopenedAttempt: false,
      attemptNumber: 1,
      submission: {
        id: submissionId,
        ...toPlain(submission)
      }
    }
  } catch (error) {
    if (error instanceof HttpsError && error.code === 'already-exists') {
      const raced = await findCurrentSubmissionRecord(config, student.uid, writingId)
      if (raced) {
        return {
          alreadySubmitted: true,
          attemptNumber: attemptNumberOf(raced.data),
          submission: {
            id: raced.id,
            ...toPlain(raced.data)
          }
        }
      }
    }
    throw error
  }
})

exports.submitReadingSecure = onCall({ maxInstances: 20 }, async request => {
  const student = await requireStudent(request)
  const data = request.data || {}
  const readingId = assertDocumentId(data.readingId, 'Reading ID')
  const { answers = {}, flaggedQuestions = [], studentNote = '', highlights = [], autoSubmitted = false, finishedLate = false } = data
  assertSmallPlainObject(answers, 'Answers')
  assertJsonSize({ answers, flaggedQuestions, studentNote, highlights }, 'Reading submission payload', 600000)

  const config = OBJECTIVE_CONFIG.reading
  const source = await getSource(config.sourceCollection, readingId)
  await requireAvailableStudentSource({
    source,
    student,
    contentType: config.contentType,
    contentId: readingId,
    sourceCollection: config.sourceCollection
  })

  await attemptRestarts.assertCurrent({ uid: student.uid, config, contentId: readingId,
    generation: data.attemptGeneration, schoolId: student.schoolId })

  const existing = await findExistingSubmission(config, student, readingId)
  if (existing) {
    const openControl = await getOpenSubmissionAttemptControl(
      submissionContentConfigFor('reading'),
      student.uid,
      readingId,
      existing
    )
    if (!openControl) {
      return { alreadySubmitted: true, result: existing.result || null, reviewSource: toPlain(source) }
    }
  }

  const result = gradeReading(source, answers, { institutionalScoring: true })
  const submission = {
    ...baseSubmission(source, student),
    attemptGeneration: attemptGeneration(data.attemptGeneration),
    readingId,
    answers,
    flaggedQuestions: safeStringArray(flaggedQuestions),
    studentNote: safeString(studentNote, 5000),
    highlights: safeJsonArray(highlights, 'Highlights'),
    result,
    finishedLate: finishedLate === true,
    autoSubmitted: autoSubmitted === true,
    archived: false
  }

  if (existing) {
    const attemptResult = await replaceCurrentSubmissionForOpenAttempt({
      config: submissionContentConfigFor('reading'),
      student,
      contentId: readingId,
      source,
      current: existing,
      submissionData: submission
    })

    if (!attemptResult.reopened) {
      const raced = await findExistingSubmission(config, student, readingId)
      return { alreadySubmitted: true, result: raced?.result || existing.result || result, reviewSource: toPlain(source) }
    }

    return {
      alreadySubmitted: false,
      reopenedAttempt: true,
      attemptNumber: attemptResult.attemptNumber,
      result,
      reviewSource: toPlain(source)
    }
  }

  try {
    await createImmutableSubmission(config, student, readingId, submission)
  } catch (error) {
    if (error instanceof HttpsError && error.code === 'already-exists') {
      const raced = await findExistingSubmission(config, student, readingId)
      return { alreadySubmitted: true, result: raced?.result || result, reviewSource: toPlain(source) }
    }
    throw error
  }

  return { alreadySubmitted: false, attemptNumber: 1, result, reviewSource: toPlain(source) }
})

exports.submitListeningSecure = onCall({ maxInstances: 20 }, async request => {
  const student = await requireStudent(request)
  const data = request.data || {}
  const listeningId = assertDocumentId(data.listeningId, 'Listening ID')
  const { answers = {}, flaggedQuestions = [], studentNote = '', autoSubmitted = false, finishedLate = false } = data
  assertSmallPlainObject(answers, 'Answers')
  assertJsonSize({ answers, flaggedQuestions, studentNote }, 'Listening submission payload', 550000)

  const config = OBJECTIVE_CONFIG.listening
  const source = await getSource(config.sourceCollection, listeningId)
  await requireAvailableStudentSource({
    source,
    student,
    contentType: config.contentType,
    contentId: listeningId,
    sourceCollection: config.sourceCollection
  })

  await attemptRestarts.assertCurrent({ uid: student.uid, config, contentId: listeningId,
    generation: data.attemptGeneration, schoolId: student.schoolId })

  const existing = await findExistingSubmission(config, student, listeningId)
  if (existing) {
    const openControl = await getOpenSubmissionAttemptControl(
      submissionContentConfigFor('listening'),
      student.uid,
      listeningId,
      existing
    )
    if (!openControl) {
      return { alreadySubmitted: true, result: existing.result || null, reviewSource: toPlain(source) }
    }
  }

  const result = gradeListening(source, answers, { institutionalScoring: true })
  const submission = {
    ...baseSubmission(source, student),
    attemptGeneration: attemptGeneration(data.attemptGeneration),
    listeningId,
    answers,
    flaggedQuestions: safeStringArray(flaggedQuestions),
    studentNote: safeString(studentNote, 5000),
    result,
    finishedLate: finishedLate === true,
    autoSubmitted: autoSubmitted === true,
    archived: false
  }

  if (existing) {
    const attemptResult = await replaceCurrentSubmissionForOpenAttempt({
      config: submissionContentConfigFor('listening'),
      student,
      contentId: listeningId,
      source,
      current: existing,
      submissionData: submission
    })

    if (!attemptResult.reopened) {
      const raced = await findExistingSubmission(config, student, listeningId)
      return { alreadySubmitted: true, result: raced?.result || existing.result || result, reviewSource: toPlain(source) }
    }

    return {
      alreadySubmitted: false,
      reopenedAttempt: true,
      attemptNumber: attemptResult.attemptNumber,
      result,
      reviewSource: toPlain(source)
    }
  }

  try {
    await createImmutableSubmission(config, student, listeningId, submission)
  } catch (error) {
    if (error instanceof HttpsError && error.code === 'already-exists') {
      const raced = await findExistingSubmission(config, student, listeningId)
      return { alreadySubmitted: true, result: raced?.result || result, reviewSource: toPlain(source) }
    }
    throw error
  }

  return { alreadySubmitted: false, attemptNumber: 1, result, reviewSource: toPlain(source) }
})

async function clearCurrentVocabularyDraft(student, contentId, generation) {
  // A teacher may restart after submission but before cleanup. Never delete a
  // draft saved by that newer session.
  await db.runTransaction(async transaction => {
    await attemptRestarts.assertCurrent({ transaction, uid: student.uid,
      config: OBJECTIVE_CONFIG.vocabulary, contentId, generation, schoolId: student.schoolId })
    transaction.delete(db.doc(`vocabularyDrafts/${vocabularyDraftId(student.uid, contentId, attemptGeneration(generation))}`))
  }).catch(error => { if (error.code !== 'failed-precondition' && error.code !== 'permission-denied') throw error })
}

exports.submitVocabularySecure = onCall({ maxInstances: 20 }, async request => {
  const student = await requireStudent(request)
  const data = request.data || {}
  const vocabularyTestId = assertDocumentId(data.vocabularyTestId, 'Vocabulary test ID')
  const { answers = {}, autoSubmitted = false, finishedLate = false } = data
  assertSmallPlainObject(answers, 'Answers')
  assertJsonSize({ answers }, 'Vocabulary submission payload', 500000)

  const config = OBJECTIVE_CONFIG.vocabulary
  const source = await getSource(config.sourceCollection, vocabularyTestId)
  await requireAvailableStudentSource({
    source,
    student,
    contentType: config.contentType,
    contentId: vocabularyTestId,
    sourceCollection: config.sourceCollection
  })

  await attemptRestarts.assertCurrent({ uid: student.uid, config, contentId: vocabularyTestId,
    generation: data.attemptGeneration, schoolId: student.schoolId })

  const existing = await findExistingSubmission(config, student, vocabularyTestId)
  if (existing) {
    const openControl = await getOpenSubmissionAttemptControl(
      submissionContentConfigFor('vocabulary'),
      student.uid,
      vocabularyTestId,
      existing
    )
    if (!openControl) {
      return { alreadySubmitted: true, result: existing.result || null, reviewSource: toPlain(source) }
    }
  }

  const result = gradeVocabulary(source, answers, { institutionalScoring: true })
  const submission = {
    ...baseSubmission(source, student),
    attemptGeneration: attemptGeneration(data.attemptGeneration),
    vocabularyTestId,
    vocabularyId: vocabularyTestId,
    testId: vocabularyTestId,
    homeworkId: vocabularyTestId,
    vocabularyTitle: source.title || '',
    matchingViewVersion: 1,
    answers,
    result,
    archived: false,
    finishedLate: finishedLate === true,
    autoSubmitted: autoSubmitted === true
  }

  if (existing) {
    const attemptResult = await replaceCurrentSubmissionForOpenAttempt({
      config: submissionContentConfigFor('vocabulary'),
      student,
      contentId: vocabularyTestId,
      source,
      current: existing,
      submissionData: submission
    })

    if (!attemptResult.reopened) {
      const raced = await findExistingSubmission(config, student, vocabularyTestId)
      return { alreadySubmitted: true, result: raced?.result || existing.result || result, reviewSource: toPlain(source) }
    }

    await clearCurrentVocabularyDraft(student, vocabularyTestId, data.attemptGeneration)
    return {
      alreadySubmitted: false,
      reopenedAttempt: true,
      attemptNumber: attemptResult.attemptNumber,
      result,
      reviewSource: toPlain(source)
    }
  }

  try {
    await createImmutableSubmission(config, student, vocabularyTestId, submission)
  } catch (error) {
    if (error instanceof HttpsError && error.code === 'already-exists') {
      const raced = await findExistingSubmission(config, student, vocabularyTestId)
      return { alreadySubmitted: true, result: raced?.result || result, reviewSource: toPlain(source) }
    }
    throw error
  }

  await clearCurrentVocabularyDraft(student, vocabularyTestId, data.attemptGeneration)
  return { alreadySubmitted: false, attemptNumber: 1, result, reviewSource: toPlain(source) }
})

async function getMockSources(mock) {
  const enabled = getMockEnabledSections(mock)
  const listeningIds = enabled.listening ? mockLinkedIds(mock, 'listening') : []
  const readingIds = enabled.reading ? mockLinkedIds(mock, 'reading') : []

  const [listenings, readings, writing] = await Promise.all([
    Promise.all(listeningIds.map(id => getSource('listenings', id))),
    Promise.all(readingIds.map(id => getSource('readings', id))),
    enabled.writing && mock.writingId
      ? getSource('writingHomeworks', mock.writingId)
      : Promise.resolve(null)
  ])

  return { listenings, readings, writing }
}

async function findExistingMockSubmission(student, mockTestId) {
  return findCurrentSubmissionRecord(
    submissionContentConfigFor('mock'),
    student.uid,
    mockTestId
  )
}

function mockReviewSources(sources) {
  return {
    listenings: sources.listenings.map(toPlain),
    readings: sources.readings.map(toPlain),
    writing: sources.writing ? toPlain(sources.writing) : null
  }
}

// Step751R2: teacher Mock Writing reviews are server-validated and committed
// atomically with the corresponding score. Browser writes to mockSubmissions
// are denied for teachers by Firestore Rules.
const { createMockWritingReviewService } = require('./lib/p0bMockWritingReviewService')
const saveMockWritingReviewSecureService = createMockWritingReviewService({
  db, HttpsError, requireAssignmentManager, requireCurrentTeacherAcademicStudent,
  findCurrentSubmissionRecord, submissionContentConfigFor,
  matchingCurrentMockScoreForStats, schoolIdOf
})
exports.saveMockWritingReviewSecure = onCall(request =>
  saveMockWritingReviewSecureService(request))

// AUD-FIX2: normal Writing reviews also use server-owned actor/timestamp
// and a fresh academic membership check inside the same transaction.
const { createWritingReviewSecureService } = require('./lib/p0bWritingReviewSecureService')
const saveWritingReviewSecureService = createWritingReviewSecureService({
  db, HttpsError, requireAssignmentManager, requireCurrentTeacherAcademicStudent,
  schoolIdOf
})
exports.saveWritingReviewSecure = onCall(request =>
  saveWritingReviewSecureService(request))

// Step973: admin-only manual IELTS band recording. School and learner identity,
// band rounding and actor attribution are checked server-side in a transaction.
// Public *transport* is necessary for HTTPS callable; requireAdmin authorizes use.
const { createAdminManualScoreSecureService } = require('./lib/p0bAdminManualScoreSecureService')
const createAdminManualScoreSecureHandler = createAdminManualScoreSecureService({
  db, HttpsError, requireAdmin, schoolIdOf
})
exports.createAdminManualScoreSecure = onCall({ invoker: 'public' }, request =>
  createAdminManualScoreSecureHandler(request))

exports.submitMockSecure = onCall(async request => {
  const student = await requireStudent(request)
  const data = request.data || {}
  const mockTestId = assertDocumentId(data.mockTestId, 'Mock test ID')
  const { listeningAnswers = {}, readingAnswers = {}, writingAnswers = {}, autoSubmitted = false } = data
  assertSmallPlainObject(listeningAnswers, 'Listening answers', 250000)
  assertSmallPlainObject(readingAnswers, 'Reading answers', 250000)
  assertSmallPlainObject(writingAnswers, 'Writing answers', 200000)
  assertJsonSize({
    listeningAnswers,
    readingAnswers,
    writingAnswers,
    sectionTimeLimits: data.sectionTimeLimits || {},
    timing: data.timing || {}
  }, 'Mock submission payload', 650000)

  const mock = await requireAssignedMock(mockTestId, student)
  await attemptRestarts.assertCurrent({ uid: student.uid, config: submissionContentConfigFor('mock'),
    contentId: mockTestId, generation: data.attemptGeneration, schoolId: student.schoolId })
  const existing = await findExistingMockSubmission(student, mockTestId)
  const sources = await getMockSources(mock)

  if (existing) {
    const openControl = await getOpenSubmissionAttemptControl(
      submissionContentConfigFor('mock'),
      student.uid,
      mockTestId,
      existing
    )
    if (!openControl) {
      return {
        alreadySubmitted: true,
        result: existing.result || null,
        reviewSources: mockReviewSources(sources)
      }
    }
  }

  const result = gradeMock(mock, sources.listenings, sources.readings, sources.writing, {
    listeningAnswers,
    readingAnswers,
    writingAnswers
  })

  const speakingLink = await require('./lib/speaking/mockLink').mockSpeakingLink({
    db, mock, student, mockId:mockTestId, existing, autoSubmitted, HttpsError,
    generation: attemptGeneration(data.attemptGeneration), assertCurrent: attemptRestarts.assertCurrent
  })
  if (speakingLink) {
    result.speaking = speakingLink.result
    result.overallEstimate = null // No incomplete four-skill average.
  }
  const enabledSections = getMockEnabledSections(mock)
  const writingMode = getMockWritingMode(mock, sources.writing)
  const teacherIds = teacherIdsOf(mock)
  const submittedAt = new Date().toISOString()
  const listeningIds = mockLinkedIds(mock, 'listening')
  const readingIds = mockLinkedIds(mock, 'reading')

  const submissionData = {
    ...baseSubmission(mock, student),
    attemptGeneration: attemptGeneration(data.attemptGeneration),
    submittedAt,
    mockTestId,
    title: mock.title || 'Untitled Mock Test',
    ...(speakingLink ? {speakingAttemptId:speakingLink.attemptId} : {}),
    mockType: mock.mockType || mock.contentType || 'full_mock',
    contentType: mock.mockType || mock.contentType || 'full_mock',
    enabledSections,
    writingMode,
    task1Enabled: enabledSections.writing && writingMode !== 'task2_only',
    task2Enabled: enabledSections.writing && writingMode !== 'task1_only',
    sectionTimeLimits: data.sectionTimeLimits === undefined || data.sectionTimeLimits === null
      ? mock.sectionTimeLimits || {}
      : safePlainObject(data.sectionTimeLimits, 'Section time limits', 25000),
    listeningId: listeningIds[0] || '',
    listeningIds,
    readingIds,
    writingId: mock.writingId || '',
    listeningAnswers,
    readingAnswers,
    writingAnswers: {
      task1: safeString(writingAnswers.task1, 50000),
      task2: safeString(writingAnswers.task2, 80000)
    },
    result,
    autoSubmitted: autoSubmitted === true,
    tabSwitchCount: Number.isFinite(Number(data.tabSwitchCount))
      ? Math.max(0, Math.min(10000, Number(data.tabSwitchCount))) : 0,
    timing: safePlainObject(data.timing, 'Timing', 50000),
    status: 'submitted'
  }

  const scoreData = {
    uid: student.uid,
    studentId: student.uid,
    studentEmail: student.email || '',
    schoolId: schoolIdOf(mock),
    teacherId: teacherIds[0] || '',
    teacherIds,
    date: submittedAt.slice(0, 10),
    source: 'mock_test',
    mockTestId,
    listening: enabledSections.listening ? result.listening?.band || '' : '',
    reading: enabledSections.reading ? result.reading?.band || '' : '',
    writing: '',
    speaking: '',
    overall: result.overallEstimate ?? '',
    createdAt: submittedAt,
    gradedByServer: true,
    gradingSchemaVersion: 1
  }

  const submissionRef = db.doc(`mockSubmissions/${student.uid}_${mockTestId}`)
  const scoreRef = db.doc(`scores/${student.uid}_${mockTestId}`)

  if (existing) {
    const scoreRecord = await findCurrentMockScoreRecord(student.uid, mockTestId)
    const attemptResult = await replaceCurrentSubmissionForOpenAttempt({
      config: submissionContentConfigFor('mock'),
      student,
      contentId: mockTestId,
      source: mock,
      current: existing,
      submissionData,
      scoreRecord,
      scoreData,
      draftRevision: data.draftRevision
    })

    if (!attemptResult.reopened) {
      const raced = await findExistingMockSubmission(student, mockTestId)
      return {
        alreadySubmitted: true,
        result: raced?.result || existing.result || result,
        reviewSources: mockReviewSources(sources)
      }
    }

    return {
      alreadySubmitted: false,
      reopenedAttempt: true,
      attemptNumber: attemptResult.attemptNumber,
      result,
      reviewSources: mockReviewSources(sources)
    }
  }

  try {
    await db.runTransaction(async transaction => {
      await attemptRestarts.assertCurrent({ transaction, uid: student.uid, config: submissionContentConfigFor('mock'),
        contentId: mockTestId, generation: data.attemptGeneration, schoolId: student.schoolId })
      const snap = await transaction.get(submissionRef)
      if (snap.exists) {
        throw new HttpsError('already-exists', 'You already submitted this mock test.')
      }
      const draftRef = db.doc('mockDrafts/' + attemptControlId(student.uid, 'mock', mockTestId))
      await checkMockSubmissionDraft(transaction, draftRef, data.draftRevision, 1, submissionData.attemptGeneration, HttpsError)
      transaction.create(submissionRef, submissionData)
      transaction.delete(draftRef)
      transaction.set(scoreRef, { ...scoreData, attemptNumber: 1, attemptSchemaVersion: ATTEMPT_SCHEMA_VERSION })
    })
  } catch (error) {
    if (error instanceof HttpsError && error.code === 'already-exists') {
      const raced = await findExistingMockSubmission(student, mockTestId)
      return {
        alreadySubmitted: true,
        result: raced?.result || result,
        reviewSources: mockReviewSources(sources)
      }
    }
    throw error
  }

  return {
    alreadySubmitted: false,
    attemptNumber: 1,
    result,
    reviewSources: mockReviewSources(sources)
  }
})

// Q2C-2: Client reads of raw submissions/scores are being closed. This callable
// is the only learner-facing current-result reader. The default is a small,
// answer-free dashboard summary; full OWN submitted work is returned only for
// one active content ID and only while its retake/review lock is CLOSED.
const VISIBLE_STUDENT_RESULT_COLLECTIONS = Object.freeze({
  reading: 'readingSubmissions',
  listening: 'listeningSubmissions',
  writing: 'writingSubmissions',
  vocabulary: 'vocabularySubmissions',
  mock: 'mockSubmissions',
  scores: 'scores'
})

function studentResultMatchesOwner(data, uid, schoolId) {
  return (data.uid === uid || data.studentId === uid) &&
    (!data.uid || data.uid === uid) &&
    (!data.studentId || data.studentId === uid) &&
    schoolIdOf(data) === schoolId &&
    data.deleted !== true && data.status !== 'deleted'
}

function studentScoreContentId(data) {
  if (data.source !== 'mock_test') return ''
  return typeof data.mockTestId === 'string' && data.mockTestId
    ? data.mockTestId : (typeof data.mockId === 'string' ? data.mockId : '')
}

function studentResultContentIds(config, data) {
  return uniqueStrings(config.parentFields.map(field => data?.[field]))
}

// Aggregate values only. Never blindly spread a legacy `result` object: older
// submissions might contain per-question solutions inside custom result fields.
function studentSummaryResult(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value
  const safe = {}
  for (const key of [
    'correct', 'total', 'percentage', 'band', 'estimatedBand', 'overallEstimate',
    'reviewedOverall', 'finalOverall', 'overall', 'writingBand', 'status',
    'task1WordCount', 'task2WordCount', 'wordCount', 'writingMode',
    'task1Enabled', 'task2Enabled', 'enabled', 'gradingSchemaVersion',
    'aiEstimatedBand', 'aiFeedbackOnly', 'effectiveBand', 'effectiveBandSource'
  ]) {
    if (raw[key] === null || ['string','number','boolean'].includes(typeof raw[key])) {
      if (Object.prototype.hasOwnProperty.call(raw, key)) safe[key] = raw[key]
    }
  }
  if (raw.enabledSections && typeof raw.enabledSections === 'object') {
    safe.enabledSections = Object.fromEntries(['reading','listening','writing']
      .filter(section => typeof raw.enabledSections[section] === 'boolean')
      .map(section => [section, raw.enabledSections[section]]))
  }
  if (raw.gradingBreakdown && typeof raw.gradingBreakdown === 'object') {
    safe.gradingBreakdown = {}
    for (const [key, item] of Object.entries(raw.gradingBreakdown).slice(0, 100)) {
      if (item && typeof item === 'object') {
        const correct = Number(item.correct)
        const total = Number(item.total)
        if (Number.isFinite(correct) && Number.isFinite(total)) {
          safe.gradingBreakdown[key] = { correct, total }
        }
      }
    }
  }
  if (Array.isArray(raw.passages)) {
    safe.passages = raw.passages.slice(0, 20).map(item => ({
      readingId: safeString(item?.readingId, 1500),
      title: safeString(item?.title, 250),
      correct: Number.isFinite(Number(item?.correct)) ? Number(item.correct) : 0,
      total: Number.isFinite(Number(item?.total)) ? Number(item.total) : 0,
      band: Number.isFinite(Number(item?.band)) ? Number(item.band) : null,
      gradingBreakdown: studentSummaryResult({ gradingBreakdown: item?.gradingBreakdown })?.gradingBreakdown || {}
    }))
  }
  for (const section of ['reading','listening','writing','speaking']) {
    if (raw[section] && typeof raw[section] === 'object' && !Array.isArray(raw[section])) {
      safe[section] = studentSummaryResult(raw[section])
      // A review is teacher-written rubric/feedback, not an answer key.
      if (section === 'writing' && raw[section].review) {
        safe[section].review = studentSummaryReview(raw[section].review)
      }
    }
  }
  return safe
}

function studentSummaryReview(review) {
  if (!review || typeof review !== 'object' || Array.isArray(review)) return null
  const safe = {}
  for (const field of [
    'overall', 'task1Band', 'task2Band', 'writingOverall',
    'task1Feedback', 'task2Feedback', 'generalFeedback',
    'status', 'task1Enabled', 'task2Enabled'
  ]) {
    const value = review[field]
    if (value === null || ['string','number','boolean'].includes(typeof value)) {
      if (Object.prototype.hasOwnProperty.call(review, field)) {
        safe[field] = typeof value === 'string' ? safeString(value, 15000) : value
      }
    }
  }
  if (review.rubric && typeof review.rubric === 'object' && !Array.isArray(review.rubric)) {
    safe.rubric = {}
    for (const task of ['task1','task2']) {
      const rubricTask = review.rubric[task]
      if (!rubricTask || typeof rubricTask !== 'object' || Array.isArray(rubricTask)) continue
      safe.rubric[task] = {}
      for (const criterion of [
        'taskAchievement', 'taskResponse', 'coherenceCohesion',
        'lexicalResource', 'grammarRangeAccuracy'
      ]) {
        const score = rubricTask[criterion]
        if (typeof score === 'number' || typeof score === 'string') {
          safe.rubric[task][criterion] = typeof score === 'string'
            ? safeString(score, 20) : score
        }
      }
    }
  }
  return safe
}

function studentResultSafeBase(id, data, category) {
  const safe = { id }
  if (category !== 'scores') {
    // Boolean only: preserves legacy head-selection order without sending
    // the actual answers to a dashboard summary.
    safe.hasMeaningfulAnswers = submissionHasMeaningfulAnswers(
      SUBMISSION_CONTENT_CONFIG[category], data
    )
  }
  for (const field of [
    'uid', 'studentId', 'schoolId', 'readingId', 'listeningId', 'writingId',
    'vocabularyTestId', 'vocabularyId', 'testId', 'homeworkId', 'mockTestId',
    'mockId', 'source', 'title', 'readingTitle', 'listeningTitle', 'writingTitle',
    'vocabularyTitle', 'mockTitle', 'mockType', 'contentType', 'writingMode',
    'status', 'attemptNumber', 'autoSubmitted', 'finishedLate', 'archived',
    'excludedFromStats', 'reviewed', 'task1WordCount', 'task2WordCount',
    'aiReviewChoice', 'aiBillingMode',
    'date', 'submittedAt', 'createdAt', 'reviewedAt', 'updatedAt',
    'overall', 'listening', 'reading', 'writing', 'speaking'
  ]) {
    if (Object.prototype.hasOwnProperty.call(data, field)) {
      const value = data[field]
      // A legacy score can have ad-hoc nested fields. Only scalar headline
      // score values may cross the summary boundary.
      if (['overall','listening','reading','writing','speaking'].includes(field) &&
          value !== null && typeof value === 'object') continue
      safe[field] = toPlain(value)
    }
  }
  if (data.enabledSections && typeof data.enabledSections === 'object') {
    safe.enabledSections = {
      reading: data.enabledSections.reading === true,
      listening: data.enabledSections.listening === true,
      writing: data.enabledSections.writing === true
    }
  }
  if (Object.prototype.hasOwnProperty.call(data, 'result')) {
    safe.result = studentSummaryResult(data.result)
  }
  if (data.review) safe.review = studentSummaryReview(data.review)
  if (data.writingReview) safe.writingReview = studentSummaryReview(data.writingReview)
  // Keep the original distinction between a returned mock score and its
  // primary submission, without returning account emails or answer arrays.
  return safe
}

function studentResultOwnDetail(id, data, category) {
  const safe = studentResultSafeBase(id, data, category)
  for (const field of [
    'answers', 'flaggedQuestions', 'studentNote', 'highlights',
    'task1Answer', 'task2Answer', 'readingAnswers', 'listeningAnswers',
    'writingAnswers', 'matchingViewVersion', 'tabSwitchCount', 'timing',
    'sectionTimeLimits', 'readingIds', 'listeningIds', 'task1Enabled',
    'task2Enabled', 'reopenMode', 'speakingAttemptId'
  ]) {
    if (Object.prototype.hasOwnProperty.call(data, field)) safe[field] = toPlain(data[field])
  }
  return safe
}

async function getStudentOwnedResultSnapshots(collectionName, student) {
  const [byUid, byStudentId] = await Promise.all([
    db.collection(collectionName).where('uid', '==', student.uid).get(),
    db.collection(collectionName).where('studentId', '==', student.uid).get()
  ])
  const records = new Map()
  for (const snap of [...byUid.docs, ...byStudentId.docs]) {
    if (records.has(snap.id)) continue
    const data = snap.data() || {}
    if (studentResultMatchesOwner(data, student.uid, student.schoolId)) {
      records.set(snap.id, { id: snap.id, data })
    }
  }
  return [...records.values()]
}

async function visibleStudentResultContentIds(student) {
  const accessSnap = await db.collection('studentAccess')
    .where('uid', '==', student.uid)
    .where('schoolId', '==', student.schoolId).get()
  const pending = new Map()
  for (const snap of accessSnap.docs) {
    const access = snap.data() || {}
    const config = SUBMISSION_CONTENT_CONFIG[access.contentType]
    if (!config || access.accessType !== 'assignment' || access.uid !== student.uid ||
        access.status !== 'active' || access.adminHidden === true ||
        access.sourceCollection !== config.sourceCollection ||
        schoolIdOf(access) !== student.schoolId ||
        typeof access.contentId !== 'string' || !access.contentId ||
        access.contentId.includes('/')) continue
    const key = `${config.contentType}:${access.contentId}`
    pending.set(key, {
      contentType: config.contentType,
      contentId: access.contentId,
      sourceCollection: config.sourceCollection
    })
  }
  const visible = Object.fromEntries(
    Object.keys(SUBMISSION_CONTENT_CONFIG).map(category => [category, new Set()])
  )
  const entries = [...pending.values()]
  for (let start = 0; start < entries.length; start += 150) {
    const chunk = entries.slice(start, start + 150)
    const refs = chunk.map(entry => db.doc(`${entry.sourceCollection}/${entry.contentId}`))
    const snaps = await db.getAll(...refs, { fieldMask: ['archived', 'schoolId'] })
    snaps.forEach((snap, index) => {
      const source = snap.data() || {}
      if (snap.exists && source.archived !== true &&
          schoolIdOf(source) === student.schoolId) {
        visible[chunk[index].contentType].add(chunk[index].contentId)
      }
    })
  }
  return visible
}

const { attachDashboardAttempts } = require('./lib/dashboardAttempts')

exports.getStudentVisibleResults = onCall(async request => {
  const student = await requireStudent(request)
  const data = request.data || {}
  const detail = data.mode === 'detail'
  if (data.mode !== undefined && !['summary','detail'].includes(data.mode)) {
    throw new HttpsError('invalid-argument', 'Invalid result view.')
  }

  if (detail) {
    const config = submissionContentConfigFor(data.contentType)
    const contentId = assertDocumentId(data.contentId, 'Content ID')
    await requireStudentAttemptSource(student, config, contentId)
    // Both an ordinary reopened attempt and a stale overlapping browser tab
    // must not receive prior answers while a retake is open.
    const control = await getOpenSubmissionAttemptControl(config, student.uid, contentId)
    if (control) {
      throw new HttpsError('failed-precondition',
        'Submit the open retake before reviewing your previous submission.')
    }
    const candidates = await getStudentOwnedResultSnapshots(config.submissionCollection, student)
    const items = candidates
      .filter(({ data: record }) => submissionMatchesContent(config, record, contentId))
      .map(({ id, data: record }) => studentResultOwnDetail(id, record, config.contentType))
    return { ok: true, contentType: config.contentType, contentId, items }
  }

  if (data.contentType !== undefined || data.contentId !== undefined) {
    throw new HttpsError('invalid-argument', 'Use detail mode for a specific test.')
  }

  const collections = Object.values(VISIBLE_STUDENT_RESULT_COLLECTIONS)
  const [visible, rows] = await Promise.all([
    visibleStudentResultContentIds(student),
    Promise.all(collections.map(name => getStudentOwnedResultSnapshots(name, student)))
  ])
  const byCollection = {}
  collections.forEach((collectionName, index) => {
    const category = Object.keys(VISIBLE_STUDENT_RESULT_COLLECTIONS)
      .find(key => VISIBLE_STUDENT_RESULT_COLLECTIONS[key] === collectionName)
    const config = SUBMISSION_CONTENT_CONFIG[category]
    const accepted = rows[index].filter(({ data: record }) => {
      const ids = category === 'scores'
        ? [studentScoreContentId(record)].filter(Boolean)
        : studentResultContentIds(config, record)
      const allowed = visible[category === 'scores' ? 'mock' : category]
      return ids.some(id => allowed.has(id))
    })
    byCollection[collectionName] = accepted
      .map(({ id, data: record }) => studentResultSafeBase(id, record, category))
  })

  if (data.includeAttemptStatus === true) {
    try {
      await attachDashboardAttempts({
        db, uid: student.uid, visible, byCollection, configs: SUBMISSION_CONTENT_CONFIG,
        controlPath: (type, id) => `${ATTEMPT_CONTROL_COLLECTION}/${attemptControlId(student.uid, type, id)}`
      })
    } catch (error) {
      // Missing hints fall back to the authorized per-item endpoint on the client.
      console.warn('Dashboard attempt summary unavailable', error.code)
    }
  }
  return { ok: true, byCollection }
})

// P8-C: removed assignments remain reviewable only as safe read-only result
// summaries. All existing detail/answer-key callables still require ACTIVE access.
const { createP8CArchiveService } = require('./lib/p8cArchiveService')
const p8cArchiveService = createP8CArchiveService({
  db, HttpsError, requireStudent, schoolIdOf, getStudentOwnedResultSnapshots,
  studentResultSafeBase, studentResultMatchesOwner,
  studentAttemptHistoryMatches, studentScoreContentId,
  readSavedWritingAi: options => studentWritingHistoryAi.readSavedReport(options)
})
exports.getMyUnassignedArchive = onCall(request => p8cArchiveService.list(request))

// Q2B: Learner-only historical attempt summaries. The history collection is
// intentionally NOT readable by browser Firestore rules; never return the raw
// submissionSnapshot or answer keys in this listing.
async function requireStudentAttemptSource(student, config, contentId) {
  const source = await getSource(config.sourceCollection, contentId)
  const access = await requireAvailableStudentSource({
    source,
    student,
    contentType: config.contentType,
    contentId,
    sourceCollection: config.sourceCollection
  })
  // Admin-hide is an independent visibility lock, even if status was left active.
  if (access.adminHidden === true || access.accessType !== 'assignment') {
    throw new HttpsError('permission-denied', 'This test is hidden from your account.')
  }
  return source
}

function studentAttemptHistoryMatches(config, history, uid, schoolId) {
  return history.uid === uid &&
    history.studentId === uid &&
    schoolIdOf(history) === schoolId &&
    history.contentType === config.contentType &&
    history.sourceCollection === config.sourceCollection &&
    history.submissionCollection === config.submissionCollection &&
    typeof history.contentId === 'string' &&
    history.contentId.length > 0
}

exports.getStudentSubmissionAttemptHistory = onCall(async request => {
  const student = await requireStudent(request)
  const config = submissionContentConfigFor(request.data?.contentType)
  const [accessSnap, historySnap] = await Promise.all([
    db.collection('studentAccess')
      .where('uid', '==', student.uid)
      .where('schoolId', '==', student.schoolId).get(),
    db.collection(ATTEMPT_HISTORY_COLLECTION)
      .where('studentId', '==', student.uid).get()
  ])

  const visibleIds = new Set(accessSnap.docs
    .map(snap => snap.data() || {})
    .filter(access => access.uid === student.uid &&
      access.accessType === 'assignment' &&
      access.contentType === config.contentType &&
      access.sourceCollection === config.sourceCollection &&
      access.status === 'active' &&
      access.adminHidden !== true &&
      schoolIdOf(access) === student.schoolId)
    .map(access => access.contentId)
    .filter(Boolean))

  const matches = historySnap.docs.filter(docSnap => {
    const history = docSnap.data() || {}
    return studentAttemptHistoryMatches(config, history, student.uid, student.schoolId) &&
      visibleIds.has(history.contentId) &&
      !history.contentId.includes('/') && history.contentId.length <= 1500
  })
  // For Writing, the title and saved AI score are also needed for a first
  // submission (which does NOT have a historical retake snapshot yet).
  const ids = config.contentType === 'writing'
    ? [...visibleIds].filter(id => typeof id === 'string' && id.trim() &&
      !id.includes('/') && Buffer.byteLength(id, 'utf8') <= 1500)
    : [...new Set(matches.map(snap => snap.data().contentId))]
  const availableIds = new Set()
  const currentSourceTitles = new Map()
  const writingSources = new Map()
  if (ids.length) {
    const sources = []
    for (let i = 0; i < ids.length; i += 100) {
      sources.push(...await db.getAll(...ids.slice(i, i + 100).map(id =>
        db.doc(`${config.sourceCollection}/${id}`))))
    }
    sources.forEach(sourceSnap => {
      const source = sourceSnap.data() || {}
      if (sourceSnap.exists && source.archived !== true && source.deleted !== true &&
        schoolIdOf(source) === student.schoolId) {
        availableIds.add(sourceSnap.id)
        currentSourceTitles.set(sourceSnap.id, source.title || '')
        if (config.contentType === 'writing') writingSources.set(sourceSnap.id, source)
      }
    })
  }

  const attempts = matches
    .filter(snap => availableIds.has(snap.data().contentId))
    .map(snap => {
      const history = snap.data() || {}
      const snapshot = history.submissionSnapshot || {}
      const n = Number(history.attemptNumber)
      if (!Number.isInteger(n) || n < 1 || n > 1000 ||
        (snapshot.uid && snapshot.uid !== student.uid) ||
        (snapshot.studentId && snapshot.studentId !== student.uid)) return null
      const summary = submissionAttemptSummary(config, snapshot, {
        id: `history:${snap.id}`,
        contentId: history.contentId,
        attemptNumber: n,
        isHistorical: true,
        title: snapshot.title || snapshot.readingTitle || snapshot.listeningTitle ||
          snapshot.writingTitle || snapshot.vocabularyTitle || snapshot.mockTitle ||
          currentSourceTitles.get(history.contentId) || '',
        submittedAt: snapshot.submittedAt || history.submittedAt || '',
        archived: true,
        reviewOverall: snapshot.review?.overall ?? null
      })
      return summary
    })
    .filter(Boolean)
    .sort((a, b) => (Date.parse(b.submittedAt || '') || 0) -
      (Date.parse(a.submittedAt || '') || 0))

  if (config.contentType !== 'writing') {
    return { ok: true, contentType: config.contentType, attempts }
  }

  // Keep historical answers on the server. Resolve saved AI results against
  // the original submission snapshot + sourceSubmissionId, not the current head.
  const candidates = new Map()
  for (const snap of matches) {
    const history = snap.data() || {}
    if (!availableIds.has(history.contentId)) continue
    const n = Number(history.attemptNumber)
    if (!Number.isSafeInteger(n) || n < 1 || n > 1000) continue
    const selected = history.submissionSnapshot || {}
    if ((selected.uid && selected.uid !== student.uid) ||
        (selected.studentId && selected.studentId !== student.uid)) continue
    candidates.set(`${history.contentId}\u001f${n}`, {
      contentId: history.contentId, attemptNumber: n,
      submission: selected, submissionId: history.sourceSubmissionId || ''
    })
  }

  // Optional AI index data must never hide an otherwise valid attempt list
  // when its separate current-head lookup is temporarily unavailable.
  let heads = []
  try {
    heads = await getStudentOwnedResultSnapshots(config.submissionCollection, student)
  } catch (error) {
    console.warn('Saved Writing AI summaries: current-head lookup unavailable', error)
  }
  for (const contentId of availableIds) {
    const eligible = heads.filter(row => submissionMatchesContent(config, row.data, contentId))
    const deterministic = eligible.find(row => row.id === `${student.uid}_${contentId}`)
    const selected = deterministic || chooseLegacyCurrentSubmission(eligible.map(row => ({
      id: row.id, data: row.data,
      meaningful: submissionHasMeaningfulAnswers(config, row.data),
      submittedAtMillis: submittedAtMillis(row.data)
    })))
    if (!selected) continue
    const n = attemptNumberOf(selected.data)
    // The live head wins if the same attempt also appears in a snapshot.
    candidates.set(`${contentId}\u001f${n}`, {
      contentId, attemptNumber: n, submission: selected.data, submissionId: selected.id
    })
  }

  const aiResults = []
  const requests = [...candidates.values()]
  for (let i = 0; i < requests.length; i += 20) {
    const batch = await Promise.allSettled(requests.slice(i, i + 20).map(entry =>
      studentWritingHistoryAi.readSavedReport({
        student, source: writingSources.get(entry.contentId), ...entry
      })
    ))
    // Failed read-only AI lookups cannot suppress saved homework/teacher results.
    for (const response of batch) {
      if (response.status === 'fulfilled' && response.value) aiResults.push(response.value)
    }
  }

  return { ok: true, contentType: config.contentType, attempts,
    sourceTitles: Object.fromEntries(currentSourceTitles), aiResults }
})

// Q2B: Exact selected-attempt review. Never trust a studentId from the client.
// During an open retake, no answer-key-bearing source or historic answers are
// returned; this preserves the existing getCompletedObjectiveReview lock.
exports.getStudentSubmissionAttemptReview = onCall(async request => {
  const student = await requireStudent(request)
  const data = request.data || {}
  const config = submissionContentConfigFor(data.contentType)
  const contentId = assertDocumentId(data.contentId, 'Content ID')
  const attemptNumber = Number(data.attemptNumber)
  if (!Number.isInteger(attemptNumber) || attemptNumber < 1 || attemptNumber > 1000) {
    throw new HttpsError('invalid-argument', 'Choose a valid attempt number.')
  }

  const source = await requireStudentAttemptSource(student, config, contentId)
  const current = await findCurrentSubmissionRecord(config, student.uid, contentId)
  if (!current) {
    throw new HttpsError('not-found', 'No submission was found for this test.')
  }
  const currentOwner = current.data || {}
  if ((currentOwner.uid && currentOwner.uid !== student.uid) ||
      (currentOwner.studentId && currentOwner.studentId !== student.uid) ||
      schoolIdOf(currentOwner) !== student.schoolId) {
    throw new HttpsError('permission-denied', 'This submission belongs to another account.')
  }

  const openControl = await getOpenSubmissionAttemptControl(config, student.uid, contentId)
  if (openControl) {
    throw new HttpsError('failed-precondition',
      'Your retake is open. Submit the new attempt before reviewing answers.')
  }

  let selected = null
  let isHistorical = false
  let selectedSubmissionId = ''
  if (attemptNumberOf(current.data) === attemptNumber) {
    selected = current.data
    selectedSubmissionId = current.id
  } else {
    const historyId = attemptHistoryId(
      attemptControlId(student.uid, config.contentType, contentId),
      attemptNumber
    )
    const historySnap = await db.doc(`${ATTEMPT_HISTORY_COLLECTION}/${historyId}`).get()
    if (historySnap.exists) {
      const history = historySnap.data() || {}
      if (!studentAttemptHistoryMatches(config, history, student.uid, student.schoolId) ||
          history.contentId !== contentId || Number(history.attemptNumber) !== attemptNumber) {
        throw new HttpsError('permission-denied', 'The selected attempt is not yours.')
      }
      selected = history.submissionSnapshot || {}
      selectedSubmissionId = history.sourceSubmissionId || ''
      isHistorical = true
    } else {
      // Legacy submissions may use non-deterministic IDs instead of snapshots.
      const [byUid, byStudentId] = await Promise.all([
        db.collection(config.submissionCollection).where('uid', '==', student.uid).get(),
        db.collection(config.submissionCollection).where('studentId', '==', student.uid).get()
      ])
      const candidates = new Map()
      for (const snap of [...byUid.docs, ...byStudentId.docs]) {
        const record = snap.data() || {}
        if ((record.uid && record.uid !== student.uid) ||
          (record.studentId && record.studentId !== student.uid) ||
          schoolIdOf(record) !== student.schoolId ||
          !submissionMatchesContent(config, record, contentId) ||
          attemptNumberOf(record) !== attemptNumber) continue
        candidates.set(snap.id, recordFromSubmissionSnap(config, snap, false))
      }
      const legacy = chooseLegacyCurrentSubmission([...candidates.values()])
      if (legacy) {
        selected = legacy.data
        selectedSubmissionId = legacy.id
        isHistorical = legacy.id !== current.id
      }
    }
  }
  if (!selected ||
      (selected.uid && selected.uid !== student.uid) ||
      (selected.studentId && selected.studentId !== student.uid) ||
      (selected.schoolId && schoolIdOf(selected) !== student.schoolId) ||
      (selected.attemptNumber && attemptNumberOf(selected) !== attemptNumber)) {
    throw new HttpsError('not-found', 'This attempt could not be found.')
  }

  const submission = {
    attemptNumber,
    submittedAt: selected.submittedAt || '',
    result: toPlain(selected.result || null),
    reviewed: selected.reviewed === true,
    review: toPlain(selected.review || null),
    autoSubmitted: selected.autoSubmitted === true,
    excludedFromStats: selected.excludedFromStats === true,
    answers: toPlain(selected.answers || {}),
    task1Answer: selected.task1Answer || '',
    task2Answer: selected.task2Answer || '',
    listeningAnswers: toPlain(selected.listeningAnswers || {}),
    readingAnswers: toPlain(selected.readingAnswers || {}),
    writingAnswers: toPlain(selected.writingAnswers || {}),
    matchingViewVersion: selected.matchingViewVersion || 0
  }

  if (config.contentType === 'mock') {
    const mockSources = await getMockSources(source)
    for (const item of [...mockSources.listenings, ...mockSources.readings,
      ...(mockSources.writing ? [mockSources.writing] : [])]) {
      if (schoolIdOf(item) !== student.schoolId) {
        throw new HttpsError('permission-denied', 'A linked test belongs to another school.')
      }
    }
    return {
      ok: true, contentType: config.contentType, contentId, isHistorical,
      submission, source: { id: source.id, title: source.title || '',
        enabledSections: source.enabledSections || null },
      reviewSources: mockReviewSources(mockSources)
    }
  }
  let aiResult = null
  if (config.contentType === 'writing') {
    try {
      aiResult = await studentWritingHistoryAi.readSavedReport({
        student, source, contentId, attemptNumber,
        submission: selected, submissionId: selectedSubmissionId, includeReport: true
      })
    } catch (error) {
      // A temporary AI report outage must not block the existing saved-answer
      // review. Report access remains read-only and may be retried later.
      console.warn('Saved Writing AI detail unavailable', error)
    }
  }
  return {
    ok: true, contentType: config.contentType, contentId, isHistorical,
    submission, source: toPlain(source),
    ...(config.contentType === 'writing' ? { aiResult } : {})
  }
})

exports.getCompletedObjectiveReview = onCall(async request => {
  const student = await requireStudent(request)
  const data = request.data || {}
  const type = data.type
  const config = objectiveConfigFor(type)
  const assignmentId = assertDocumentId(data.assignmentId, 'Assignment ID')

  const existing = await findExistingSubmission(config, student, assignmentId)
  if (!existing) throw new HttpsError('permission-denied', 'Submit this homework before opening the answer review.')

  await assertAttemptReviewAvailable(
    submissionContentConfigFor(config.contentType),
    student,
    assignmentId,
    existing
  )

  // Q2C-1: Recheck the canonical assignment, institution, admin-hide and
  // source archive before releasing answer-key-bearing review content.
  // Existing submissions remain saved, but archive/unassign must revoke review.
  const source = await requireStudentAttemptSource(
    student,
    submissionContentConfigFor(config.contentType),
    assignmentId
  )
  return { source: toPlain(source), result: existing.result || null }
})

exports.getCompletedMockReview = onCall(async request => {
  const student = await requireStudent(request)
  const data = request.data || {}
  const mockTestId = assertDocumentId(data.mockTestId, 'Mock test ID')
  const existing = await findExistingMockSubmission(student, mockTestId)
  if (!existing) throw new HttpsError('permission-denied', 'Submit this mock before opening the answer review.')

  await assertAttemptReviewAvailable(
    submissionContentConfigFor('mock'),
    student,
    mockTestId,
    existing
  )

  // Q2C-1: A completed Mock must not reveal answer keys after its assignment
  // is hidden, unassigned or archived. The new Q2B reviewer uses this guard too.
  const mock = await requireStudentAttemptSource(
    student,
    submissionContentConfigFor('mock'),
    mockTestId
  )
  const sources = await getMockSources(mock)
  return {
    result: existing.result || null,
    reviewSources: mockReviewSources(sources)
  }
})

// P4C: Isolated, manager-only independent Master Library callables.
Object.assign(exports, require('./lib/masterContent'))
// P4D: Independent package catalog, manual entitlements and learner practice.
Object.assign(exports, require('./lib/selfStudyPackages'))
Object.assign(exports, require('./lib/selfStudyReading'))
Object.assign(exports, require('./lib/selfStudyListening'))
Object.assign(exports, require('./lib/selfStudyVocabulary'))
Object.assign(exports, require('./lib/selfStudyWriting'))
Object.assign(exports, require('./lib/selfStudySpeaking'))

// P5A-1: Default-off, institution-only AI Writing pilot access and credit grants.
// AI model calls and credit consumption will be added only in P5A-2 after tests.
const { createAiWritingAccessService } = require('./lib/aiWritingAccess')
const aiWritingAccess = createAiWritingAccessService({
  db, FieldValue, HttpsError, requireAdmin, requireStudent,
  accountTypeOf, schoolIdOf, requireActiveSchoolForProfile
})
exports.getMyAiWritingAccess = onCall(request =>
  aiWritingAccess.getMyAiWritingAccess(request))
exports.getAdminAiWritingStudentAccess = onCall(request =>
  aiWritingAccess.getAdminAiWritingStudentAccess(request))
exports.setAiWritingSchoolPilot = onCall(request =>
  aiWritingAccess.setAiWritingSchoolPilot(request))
exports.setAiWritingStudentAccess = onCall(request =>
  aiWritingAccess.setAiWritingStudentAccess(request))

// P7: independent, read-only pre-submission entitlement check, including
// teacher-selected institution-funded rights. No model calls or spending.
const { createAiWritingSubmissionChoiceService } = require('./lib/aiWritingSubmissionChoice')
const aiWritingSubmissionChoice = createAiWritingSubmissionChoiceService({
  db, HttpsError, requireStudent, schoolIdOf, accountTypeOf,
  providerEnabled: () => process.env.MAXIMA_AI_WRITING_ENABLED === 'true',
  sponsoredEnabled: () => process.env.MAXIMA_AI_WRITING_SPONSORED_AUTO_ENABLED === 'true'
})
exports.getMyAiWritingSubmissionOptions = onCall(request =>
  aiWritingSubmissionChoice.getMyOptions(request))

// P5A-2B: do not deploy evaluateMyAiWriting until the pilot has been
// explicitly approved, OPENAI secret installed and MAXIMA_AI_WRITING_ENABLED=true.
// Model API calls are OFF by default even when these exports exist.
const { createAiWritingEvaluationService } = require('./lib/aiWritingEvaluation')
const { gradeWithOpenAi } = require('./lib/openAiWritingProvider')
const { createAiWritingSponsoredRecoveryService } = require('./lib/aiWritingSponsoredRecovery')
// P0-A: repair expired, school-funded reservations without starting a model call.
// Student access is guarded by the existing ownership/attempt checks in getReport;
// the separate callable is administrator-only and accepts exact job IDs.
const aiWritingSponsoredRecovery = createAiWritingSponsoredRecoveryService({ db, FieldValue })
const maximaOpenAiKey = defineSecret('MAXIMA_OPENAI_API_KEY')
const aiWritingEvaluationService = createAiWritingEvaluationService({
  db, FieldValue, HttpsError, requireStudent, requireStudentAttemptSource,
  submissionContentConfigFor, findCurrentSubmissionRecord, getOpenSubmissionAttemptControl,
  schoolIdOf, getMockEnabledSections, getMockWritingMode,
  provider: gradeWithOpenAi,
  getApiKey: () => maximaOpenAiKey.value(),
  providerEnabled: () => process.env.MAXIMA_AI_WRITING_ENABLED === 'true',
  reconcileExpiredSponsoredJob: aiWritingSponsoredRecovery.reconcileJob
})
exports.evaluateMyAiWriting = onCall({
  secrets: [maximaOpenAiKey], timeoutSeconds: 180, memory: '512MiB'
}, request => aiWritingEvaluationService.evaluate(request))
exports.getMyAiWritingReport = onCall(request =>
  aiWritingEvaluationService.getReport(request))
// Explicit administrator repair when the student never reopens the report.
// This cannot evaluate Writing, create a new job, spend a student credit or
// lower the monthly provider request count. It does not scan Firestore.
const { createAiWritingRecoveryAdmin } = require('./lib/aiWritingRecoveryAdmin')
const aiWritingRecoveryAdmin = createAiWritingRecoveryAdmin({ db, requireAdmin, HttpsError, recovery: aiWritingSponsoredRecovery })
exports.getExpiredSponsoredAiWritingJobs = onCall(request => aiWritingRecoveryAdmin.list(request))
exports.reconcileExpiredSponsoredAiWriting = onCall(request => aiWritingRecoveryAdmin.reconcile(request))

// P5D: separate staff-only, read-only saved report retrieval.
// Does not call the model and never changes AI credits or teacher grading.
const { createAiWritingManagedReportService } = require('./lib/aiWritingManagedReport')
const aiWritingManagedReport = createAiWritingManagedReportService({
  db, HttpsError, requireAssignmentManager, managerCanManageSource,
  requireManagedStudentAssignment, submissionContentConfigFor,
  findCurrentSubmissionRecord, getOpenSubmissionAttemptControl,
  schoolIdOf, getMockEnabledSections, getMockWritingMode
})
exports.getManagedAiWritingReport = onCall(request =>
  aiWritingManagedReport.getReport(request))


// P5B-3A: teacher-selected, school-funded AI assignment policy only.
// NOT an AI evaluation trigger: no provider requests and no student credit use.
const { createAiWritingSponsoredPolicyService } = require('./lib/aiWritingSponsoredPolicy')
const aiWritingSponsoredPolicy = createAiWritingSponsoredPolicyService({
  db, FieldValue, HttpsError, requireAssignmentManager,
  managerCanManageSource, schoolIdOf, accountTypeOf, teacherIdsOf,
  getMockEnabledSections
})
exports.getAiWritingSponsoredPolicy = onCall(request =>
  aiWritingSponsoredPolicy.getPolicy(request))
exports.setAiWritingSponsoredPolicy = onCall(request =>
  aiWritingSponsoredPolicy.setPolicy(request))

// P5B-3C: two institution-funded AI submission triggers. Each trigger remains
// DEFAULT OFF until both MAXIMA_AI_WRITING_ENABLED and
// MAXIMA_AI_WRITING_SPONSORED_AUTO_ENABLED are explicitly set to 'true'.
// The secret is accessible only in the trigger runtime. There is no student
// credit path, no client-triggered billing, and no write to teacher final scores.
const { createAiWritingSponsoredEvaluationService } = require('./lib/aiWritingSponsoredEvaluation')
const aiWritingSponsoredEvaluation = createAiWritingSponsoredEvaluationService({
  db, FieldValue, schoolIdOf, getMockEnabledSections, getMockWritingMode,
  findCurrentSubmissionRecord, submissionContentConfigFor,
  provider: gradeWithOpenAi,
  getApiKey: () => maximaOpenAiKey.value(),
  providerEnabled: () => process.env.MAXIMA_AI_WRITING_ENABLED === 'true' &&
    process.env.MAXIMA_AI_WRITING_SPONSORED_AUTO_ENABLED === 'true'
})
exports.autoEvaluateSponsoredWriting = onDocumentWritten({
  region: 'europe-west1',
  document: 'writingSubmissions/{id}', secrets: [maximaOpenAiKey],
  timeoutSeconds: 180, memory: '512MiB'
}, event => aiWritingSponsoredEvaluation.submit('homework', event))
exports.autoEvaluateSponsoredMockWriting = onDocumentWritten({
  region: 'europe-west1',
  document: 'mockSubmissions/{id}', secrets: [maximaOpenAiKey],
  timeoutSeconds: 180, memory: '512MiB'
}, event => aiWritingSponsoredEvaluation.submit('mock', event))

// P5D: the completed saved Mock AI report may contribute to the Mock overall
// and canonical score. This is a READ/WRITE materialization trigger ONLY:
// never starts an AI request, changes credits, overrides teacher band, or
// touches historical attempts. It handles both funded billing paths.
const { createAiMockOverallSyncService } = require('./lib/aiMockOverallSync')
const aiMockOverallSync = createAiMockOverallSyncService({
  db, findCurrentSubmissionRecord, submissionContentConfigFor,
  matchingCurrentMockScoreForStats, getMockEnabledSections, getMockWritingMode,
  schoolIdOf
})
exports.syncMockOverallAfterAiWriting = onDocumentWritten({
  region: 'europe-west1',
  document: 'aiWritingEvaluations/{id}'
}, event => aiMockOverallSync.onAiReport(event))

// Speaking: server-only documents and private audio.
const { createSpeakingService } = require('./lib/speaking/service')
const { gradeSpeaking } = require('./lib/speaking/provider')
const speakingService = createSpeakingService({
  db, bucket:getStorage().bucket(STORAGE_BUCKET_NAME), HttpsError,
  requireStudent, requireAssignmentManager, requireAssignedMock,
  requireCurrentTeacherAcademicStudent, schoolIdOf,
  aiEnabled:studentId=>require('./lib/speaking/aiAccess').speakingAiEnabledFor(studentId),
  provider:(recordings,onValidation)=>gradeSpeaking(recordings,{apiKey:maximaOpenAiKey.value(),model:process.env.MAXIMA_SPEAKING_AUDIO_MODEL,onValidation})
})
exports.speakingWorkspace = onCall({secrets:[maximaOpenAiKey],timeoutSeconds:180,memory:'1GiB',maxInstances:3,concurrency:2},request=>speakingService.call(request))
