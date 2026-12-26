'use strict'

// One private checkpoint per learner and mock. Never use this client data for grading.
function createMockDraft({ db, requireStudent, requireStudentAttemptSource, config, assertDocumentId,
  attemptControlId, assertCurrent, findCurrentSubmissionRecord, HttpsError }) {
  const fail = (code, message) => { throw new HttpsError(code, message) }
  return async function mockDraft(request) {
    const student = await requireStudent(request)
    const { uid, schoolId } = student
    const { op, mockId, generation, attempt, revision, base, payload } = request.data || {}
    const contentId = assertDocumentId(mockId, 'Mock ID')
    if (!['read','save'].includes(op) || typeof generation !== 'string' || generation.length > 80 ||
        !Number.isSafeInteger(attempt) || attempt < 1) fail('invalid-argument','Invalid mock session.')
    if (op === 'save') {
      if (typeof payload !== 'string' || Buffer.byteLength(payload) > 800000 ||
          typeof revision !== 'string' || !/^[\w-]{12,80}$/.test(revision) ||
          typeof base !== 'string' || base.length > 80 || revision === base) {
        fail('invalid-argument','Invalid checkpoint.')
      }
      let state
      try { state = JSON.parse(payload) } catch { fail('invalid-argument','Invalid checkpoint data.') }
      if (!Number.isInteger(state?.sectionIndex) || state.sectionIndex < 1 ||
          !Number.isFinite(Date.parse(state.updatedAt)) || !state.writingAnswers ||
          !state.listeningAnswers || !state.readingAnswers) fail('invalid-argument','Incomplete checkpoint.')
    }
    await requireStudentAttemptSource(student, config, contentId)
    const key = attemptControlId(uid, 'mock', contentId)
    const ref = db.doc('mockDrafts/' + key)
    // A retake can reference a legacy, noncanonical submission document.
    const current = attempt > 1 ? await findCurrentSubmissionRecord(config, uid, contentId) : null
    return db.runTransaction(async tx => {
      await assertCurrent({ transaction:tx, uid, config, contentId, generation, schoolId })
      const [draft, control, submission] = await Promise.all([
        tx.get(ref), tx.get(db.doc('submissionAttemptControls/' + key)),
        tx.get(current?.ref || db.doc('mockSubmissions/' + uid + '_' + contentId))
      ])
      const c = control.data()
      if (attempt === 1 ? submission.exists || c?.status === 'open'
        : !submission.exists || !current || c?.status !== 'open' || c.uid !== uid ||
          c.contentId !== contentId || c.contentType !== 'mock' || c.schoolId !== schoolId ||
          c.baseSubmissionId !== submission.id || c.nextAttemptNumber !== attempt ||
          Number(submission.data().attemptNumber || 1) !== attempt - 1) {
        fail('failed-precondition','This attempt is closed. Reload the assignment.')
      }
      const old = draft.data()
      if (old && (old.uid !== uid || old.contentId !== contentId || old.schoolId !== schoolId)) {
        fail('permission-denied','This checkpoint is unavailable.')
      }
      const active = old && old.attempt === attempt && old.generation === generation
      const version = active ? old.revision : ''
      if (op === 'read') return { revision:version, payload:active ? old.payload : null }
      if (version === revision && old.payload === payload) return { revision }
      if (version !== base) fail('already-exists','A newer checkpoint exists. Reload before continuing.')
      tx.set(ref, { uid, studentId:uid, contentId, schoolId, generation, attempt,
        revision, payload, savedAt:new Date() })
      return { revision }
    })
  }
}
// Check the version inside the same transaction that will delete this draft.
// Clients with a pre-upgrade exam already open have no revision field.
async function checkMockSubmissionDraft(tx, ref, revision, attempt, generation, HttpsError) {
  if (revision === undefined) return
  const saved = (await tx.get(ref)).data()
  const active = saved && saved.attempt === attempt && saved.generation === generation
  if ((active ? saved.revision : '') !== revision) {
    throw new HttpsError('failed-precondition', 'This mock changed on another device. Reload before submitting.', { draftConflict:true })
  }
}
module.exports = { createMockDraft, checkMockSubmissionDraft }
