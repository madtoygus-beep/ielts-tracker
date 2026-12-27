import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function fixture(t, branch = 'individual/shared') {
  const cwd = mkdtempSync(join(tmpdir(), 'maxima-handoff-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[name]
  const opts = { cwd, env, encoding: 'utf8' }
  const git = (...args) => execFileSync('git', args, opts)
  const write = (name, value) => writeFileSync(join(cwd, name), value)
  const run = (...args) => {
    const r = spawnSync(process.execPath, ['tools/handoff.mjs', ...args], opts)
    assert.ifError(r.error)
    return r
  }
  git('init', '-q', '-b', branch)
  mkdirSync(join(cwd, 'tools'))
  copyFileSync(new URL('./handoff.mjs', import.meta.url), join(cwd, 'tools/handoff.mjs'))
  write('HANDOFF.md', 'B0 test')
  write('tracked.txt', 'old')
  git('add', 'tools/handoff.mjs', 'HANDOFF.md', 'tracked.txt')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base')
  return { git, run, write }
}

for (const [a, b] of [['codex', 'claude'], ['claude', 'codex']]) {
  test(a + ' to ' + b + ' preserves staged, unstaged and untracked work', t => {
    const { git, run, write } = fixture(t)
    assert.equal(run('start', a).status, 0)
    write('tracked.txt', 'staged draft')
    git('add', 'tracked.txt')
    write('tracked.txt', 'unsaved checkpoint')
    write('new.txt', 'not committed')
    const capture = () => [git('rev-parse', 'HEAD'), git('diff', '--cached'), git('diff'), git('status', '--short'), git('hash-object', 'new.txt')]
    const old = capture()
    const view = run()
    assert.match(view.stdout, /MM tracked.txt/)
    assert.match(view.stdout, /\?\? new.txt/)
    assert.doesNotMatch(view.stdout, /staged draft|unsaved checkpoint|not committed/)
    assert.equal(run('start', b).status, 1)
    assert.equal(run('finish', b).status, 1)
    assert.equal(run('takeover', b, 'wrong').status, 1)
    assert.equal(run('takeover', b, a).status, 0)
    assert.equal(run('finish', a).status, 1)
    assert.equal(run('finish', b).status, 0)
    assert.deepEqual(capture(), old)
  })
}
test('main is not a shared working branch', t => {
  const { run } = fixture(t, 'main')
  assert.match(run('start', 'claude').stderr, /individual\/shared/)
  assert.equal(run('start','codex').status, 1)
})
test('both tools have an entry point and local document links resolve', () => {
  for (const file of ['AGENTS', 'CLAUDE', 'HANDOFF', 'PROJECT_STATUS', 'PROJECT_PLAN', 'CHANGELOG', 'TEST_STATUS', 'ARCHITECTURE']) {
    const doc = readFileSync(new URL('../' + file + '.md', import.meta.url), 'utf8')
    if (file === 'AGENTS' || file === 'CLAUDE') assert.match(doc, /HANDOFF\.md/)
    for (const [, link] of doc.matchAll(/\]\(([A-Z_]+\.md)\)/g)) {
      assert.ok(readFileSync(new URL('../' + link, import.meta.url), 'utf8').length > 0)
    }
  }
})
