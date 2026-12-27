// One reviewed policy snapshot for the emulator and static suites. No Git
// checkout or historical branch is required. Never derive pins at test time.
const assert = require('node:assert/strict')
const RULES_SHA = 'ad62c464a2b23188de1806417a87cc0bea2e5a5418abf7c1e2d0e35eb0c44ff5'
function assertLocalAcademicProject(project) {
  assert.equal(project, 'demo-maxima-p0b')
  assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^(127\.0\.0\.1|localhost):8081$/)
  for (const name of ['GCLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT']) {
    if (process.env[name]) assert.equal(process.env[name], project, 'Emulator project mismatch')
  }
}
module.exports = { RULES_SHA, assertLocalAcademicProject }
