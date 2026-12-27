import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PageLoadError, claimPageReload, loadPage } from '../src/services/lazyPage.js'

const box = () => {
  const data = new Map()
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }
}
const missing = new PageLoadError(new TypeError('Failed to fetch dynamically imported module'))

test('reload: a page file missing after a release reloads once, not in a loop', () => {
  const store = box(), storage = () => store
  assert.equal(claimPageReload(missing, { online: true, storage, now: 1_000_000 }), true)
  assert.equal(claimPageReload(missing, { online: true, storage, now: 1_003_000 }), false)
  assert.equal(claimPageReload(missing, { online: true, storage, now: 1_061_000 }), true)
})

test('reload: other errors, a lost connection and blocked storage never reload by themselves', () => {
  const store = box(), storage = () => store
  assert.equal(claimPageReload(new TypeError('x is undefined'), { online: true, storage, now: 1e6 }), false)
  assert.equal(claimPageReload(missing, { online: false, storage, now: 1e6 }), false)
  assert.equal(claimPageReload(missing, { online: true, storage: () => { throw new Error('blocked') }, now: 1e6 }), false)
  assert.equal(claimPageReload(missing, { online: true, storage, now: 1e6 }), true)
})

test('reload: every page is loaded through the marked loader inside the boundary', async () => {
  const cause = new Error('gone')
  await assert.rejects(loadPage(() => Promise.reject(cause)), e => e instanceof PageLoadError && e.cause === cause)
  assert.equal(await loadPage(async () => 'page'), 'page')
  const app = readFileSync('src/App.jsx', 'utf8')
  assert.match(app, /import \{ lazy \} from '\.\/services\/lazyPage'/)
  assert.doesNotMatch(app, /import \{[^}]*lazy[^}]*\} from 'react'/)
  assert.match(app, /<PageLoadBoundary>\s*<Suspense[\s\S]*<\/Suspense>\s*<\/PageLoadBoundary>/)
})
