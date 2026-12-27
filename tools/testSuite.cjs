'use strict'
// npm test starts a single linked Firestore + Storage emulator pair.
// Files run serially because some historical suites share a demo namespace.
const assert = require('node:assert/strict')
const { readdirSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const { join } = require('node:path')
const root = join(__dirname, '..')
process.chdir(root)
if (process.argv[2] !== '--run') {
  // Keep Java enum parsing independent of the machine's locale (notably tr-TR).
  const boot = spawnSync(process.execPath, [
    process.env.npm_execpath, 'exec', '--yes', '--package=firebase-tools@15.34.1', '--',
    'firebase', 'emulators:exec', '--project', 'demo-maxima-storage-step866',
    '--config', 'firebase.test.json', '--only', 'firestore,storage', 'node tools/testSuite.cjs --run'
  ], {
    stdio: 'inherit',
    env: {
      ...process.env, CI: 'true', FIREBASE_CLI_DISABLE_UPDATE_CHECK: 'true',
      JAVA_TOOL_OPTIONS: ((process.env.JAVA_TOOL_OPTIONS || '') + ' -Duser.language=en -Duser.country=US').trim()
    }
  })
  if (boot.error) throw boot.error
  process.exit(boot.status ?? 1)
}

assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8081')
assert.equal(process.env.FIREBASE_STORAGE_EMULATOR_HOST, '127.0.0.1:9217')
assert.equal(process.env.GCLOUD_PROJECT, 'demo-maxima-storage-step866')

function projectFor(file) {
  if (file.includes('STEP848')) return 'demo-maxima-p0b2b-step848'
  if (file.includes('STEP850')) return 'demo-maxima-g5-step850'
  if (file.includes('STEP856')) return 'demo-maxima-audfix1-step856'
  if (file.includes('STEP861')) return 'demo-maxima-audfix2-step861'
  if (file.includes('STEP866')) return 'demo-maxima-storage-step866'
  if (/p0a_|batch_recovery/.test(file)) return 'demo-maxima-p0a'
  if (/P0B2B|p0b/.test(file)) return 'demo-maxima-p0b'
  if (file.includes('p4d')) return 'demo-maxima-p4d'
  if (file.includes('p8b')) return 'demo-maxima-p8b'
  return 'demo-maxima-test'
}

const files = ['tests', 'tests/speaking'].flatMap(dir => readdirSync(dir)
  .filter(name => /\.test\.[cm]js$/.test(name)).sort().map(name => join(dir,name)))
const failed = []
let total = 0, passed = 0
for (const file of files) {
  const project = projectFor(file)
  const env = { ...process.env, MAXIMA_STEP848_ROOT:root, GCLOUD_PROJECT:project, GOOGLE_CLOUD_PROJECT:project }
  for (const key of ['GOOGLE_APPLICATION_CREDENTIALS','GOOGLE_CLOUD_QUOTA_PROJECT','FIREBASE_CONFIG','FIREBASE_TOKEN']) delete env[key]
  const result = spawnSync(process.execPath, ['--test','--test-reporter=tap','--test-timeout=90000',file], {
    cwd:root, env, encoding:'utf8', timeout:180000, maxBuffer:16*1024*1024
  })
  const out = result.stdout || ''
  const count = Number(out.match(/^# tests (\d+)$/m)?.[1] || 0)
  const pass = Number(out.match(/^# pass (\d+)$/m)?.[1] || 0)
  total += count
  passed += pass
  console.log(`${pass}/${count} ${file}`)
  if (result.status !== 0 || !count || pass !== count) {
    failed.push(file)
    console.error(result.error || '', result.stderr || '', out)
  }
}
console.log(`${passed}/${total} tests passed in ${files.length} files`)
if (!total || failed.length) {
  console.error('Failed or incomplete suites', failed)
  process.exitCode = 1
}
