// One reviewed policy snapshot for the emulator and static suites. No Git
// checkout or historical branch is required. Never derive pins at test time.
const assert = require('node:assert/strict')
const RULES_SHA = 'e2d3c5464193e265dd125ec31dadbd605c1b2234cfffaf8a28a5b0c50dae537e'
function assertLocalAcademicProject(project) {
  assert.equal(project, 'demo-maxima-p0b')
  assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^(127\.0\.0\.1|localhost):8081$/)
  for (const name of ['GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT']) {
    if (process.env[name]) assert.equal(process.env[name], project, 'Emulator project mismatch')
  }
}
module.exports = { RULES_SHA, assertLocalAcademicProject }
