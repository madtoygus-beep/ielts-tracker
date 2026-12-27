import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claimWriterId } from '../src/services/readingWriter.js'

function browser() {
  const held = new Map()
  const tab = () => {
    const names = []
    return {
      names,
      request: async (name, options, callback) => {
        if (held.has(name)) return callback(null)
        held.set(name, true)
        names.push(name)
        return callback({ name })
      },
      close: () => names.forEach(name => held.delete(name))
    }
  }
  return { tab }
}
function session(initial = []) {
  const data = new Map(initial)
  return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }
}
let count = 0
const createId = () => `writer-identity-${++count}`

test('B4: a reload keeps the tab identity, a duplicated tab gets a new one', async () => {
  const { tab } = browser()
  const original = tab(), storage = session()
  const id = await claimWriterId({ storage, locks: original, wait: 1, createId })
  // Duplicating a tab copies its sessionStorage while the first tab stays open.
  const copy = await claimWriterId({ storage: session(storage.data), locks: tab(), wait: 1, createId })
  assert.notEqual(copy, id)
  original.close()
  assert.equal(await claimWriterId({ storage, locks: tab(), wait: 1, createId }), id)
})

test('B4: a slow release during reload is waited for', async () => {
  const { tab } = browser()
  const original = tab(), storage = session()
  const id = await claimWriterId({ storage, locks: original, wait: 1, createId })
  setTimeout(original.close, 15)
  assert.equal(await claimWriterId({ storage, locks: tab(), wait: 20, createId }), id)
})

test('B4: without locks or storage every load is a separate tab, never a shared writer', async () => {
  const storage = session([['maxima-reading-writer', 'copied-identity']])
  assert.notEqual(await claimWriterId({ storage, locks: undefined, createId }), 'copied-identity')
  const blocked = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
  assert.match(await claimWriterId({ storage: blocked, locks: browser().tab(), wait: 1, createId }), /^writer-identity-/)
})
