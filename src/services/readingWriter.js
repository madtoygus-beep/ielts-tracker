// One identity per open tab. A reload keeps it, so the learner continues without
// a takeover. A duplicated tab copies sessionStorage but cannot get the lock the
// first tab still holds, so it receives its own identity.
const KEY = 'maxima-reading-writer'

function hold(locks, id) {
  return new Promise(resolve => {
    locks.request(`${KEY}:${id}`, { ifAvailable: true }, lock => {
      resolve(Boolean(lock))
      return lock ? new Promise(() => {}) : undefined
    }).catch(() => resolve(false))
  })
}

export async function claimWriterId({ storage, locks, wait = 200, createId = () => crypto.randomUUID() }) {
  let saved = null
  try { saved = storage.getItem(KEY) } catch { /* Private mode: use a fresh identity. */ }
  if (saved && locks) {
    // The page being replaced by a reload may need a moment to let go.
    for (let i = 0; i < 3; i++) {
      if (await hold(locks, saved)) return saved
      await new Promise(resolve => setTimeout(resolve, wait))
    }
  }
  const id = createId()
  if (locks && await hold(locks, id)) {
    try { storage.setItem(KEY, id) } catch { /* The next reload asks to take over. */ }
  }
  return id
}

// Writer identities of the tabs that are open right now.
export async function liveWriterIds(locks = navigator.locks) {
  const { held = [] } = await locks?.query?.() || {}
  return held.filter(lock => lock.name.startsWith(`${KEY}:`)).map(lock => lock.name.slice(KEY.length + 1))
}

let current
export const readingWriterId = () => {
  let storage = null
  // Some browser settings refuse even the lookup. The exam must still open.
  try { storage = sessionStorage } catch { /* Use a fresh identity. */ }
  return (current ??= claimWriterId({ storage, locks: navigator.locks }))
}
