import { lazy as reactLazy } from 'react'

// After a web release, a page that was already open asks for files that no
// longer exist. Mark that failure so the boundary can fetch the new version.
export class PageLoadError extends Error {
  constructor(cause) {
    super('Page files could not be loaded.', { cause })
    this.name = 'PageLoadError'
  }
}

export const loadPage = load => load().catch(error => { throw new PageLoadError(error) })
export const lazy = load => reactLazy(() => loadPage(load))

const KEY = 'maxima:page-reload-at'
const PAUSE_MS = 60_000

// One automatic reload per minute, so a file that is really missing cannot loop.
export function claimPageReload(error, { online, storage, now }) {
  if (!(error instanceof PageLoadError) || online === false) return false
  try {
    const last = Number(storage().getItem(KEY)) || 0
    if (Math.abs(now - last) < PAUSE_MS) return false
    storage().setItem(KEY, String(now))
    return true
  } catch {
    return false
  }
}
