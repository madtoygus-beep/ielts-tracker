import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'

const measurementId = 'G-VL6C0FRKF9'
const containerId = 'GTM-TBNJJ5R8'
const preferenceKey = 'maxima-analytics-consent'
const publicPages = new Set(['/', '/login', '/signup'])
const siteSections = new Set([
  'login', 'signup', 'student', 'self-study', 'self-study-manager', 'teacher', 'admin', 'speaking',
  'create-reading', 'edit-reading', 'do-reading', 'create-writing', 'edit-writing', 'do-writing',
  'create-listening', 'edit-listening', 'do-listening', 'create-mock', 'edit-mock', 'do-mock',
  'create-vocabulary', 'edit-vocabulary', 'do-vocabulary', 'preview',
])

let tagInitialized = false
let lastPath = null
let previousPage = null

function readPreference() {
  try {
    return localStorage.getItem(preferenceKey)
  } catch {
    return null
  }
}

function queueTagCommand() {
  window.dataLayer.push(arguments)
}

function trackVisit(pathname) {
  if (pathname === lastPath) return
  const section = pathname.split('/')[1]
  let page = '/'
  if (section) page = siteSections.has(section) ? '/' + section : '/other'
  const pageUrl = window.location.origin + page
  let referrer = previousPage || ''
  if (!referrer && document.referrer) {
    try {
      referrer = new URL(document.referrer).origin
    } catch {
      // Browsers can omit or redact the referrer.
    }
  }
  const pageFields = {
    page_location: pageUrl,
    page_referrer: referrer,
    page_title: 'Maxima Tracker | ' + (page === '/' ? 'Home' : page.slice(1)),
  }

  const wasDisabled = window['ga-disable-' + measurementId] === true
  window['ga-disable-' + measurementId] = false
  window.dataLayer = window.dataLayer || []
  window.gtag = window.gtag || queueTagCommand
  // The container initializes GA before the config command. Disable its
  // automatic first view up front so only the router sends page views.
  window.gtag('set', {
    ...pageFields,
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  })
  if (!tagInitialized) {
    window.gtag('consent', 'default', {
      analytics_storage: 'granted', ad_storage: 'denied',
      ad_user_data: 'denied', ad_personalization: 'denied',
    })
    window.gtag('js', new Date())
    window.gtag('config', measurementId, {
      ...pageFields,
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    })
    const script = document.createElement('script')
    script.async = true
    script.referrerPolicy = 'origin'
    script.src = 'https://www.googletagmanager.com/gtm.js?id=' + containerId
    document.head.appendChild(script)
    tagInitialized = true
  } else if (wasDisabled) {
    window.gtag('consent', 'update', { analytics_storage: 'granted' })
  }
  window.gtag('event', 'page_view', { ...pageFields, send_to: measurementId })
  lastPath = pathname
  previousPage = pageUrl
}

export default function SiteAnalytics() {
  const { pathname } = useLocation()
  const [preference, setPreference] = useState(readPreference)
  const [editing, setEditing] = useState(false)
  const enabled = ['www.maximatracker.com', 'maximatracker.com'].includes(window.location.hostname)

  useEffect(() => {
    const syncPreference = event => {
      if (event.key === preferenceKey || event.key === null) setPreference(readPreference())
    }
    window.addEventListener('storage', syncPreference)
    return () => window.removeEventListener('storage', syncPreference)
  }, [])

  useEffect(() => {
    if (!enabled) return
    if (preference === 'allow') {
      trackVisit(pathname)
    } else if (tagInitialized && !window['ga-disable-' + measurementId]) {
      window['ga-disable-' + measurementId] = true
      window.gtag('consent', 'update', { analytics_storage: 'denied' })
      lastPath = null
      previousPage = null
    }
  }, [enabled, pathname, preference])

  function savePreference(value) {
    try {
      localStorage.setItem(preferenceKey, value)
    } catch {
      // Keep the choice for this session if storage is unavailable.
    }
    setPreference(value)
    setEditing(false)
  }

  if (!enabled || !publicPages.has(pathname)) return null
  if (preference && !editing) {
    return <footer className="bg-[#faf9f6] px-5 py-3 text-center text-xs text-gray-600">
      <button className="underline" onClick={() => setEditing(true)}>Analytics preferences</button>
    </footer>
  }
  return <section aria-label="Analytics preferences" className="sticky bottom-0 z-40 border-t border-gray-200 bg-white px-5 py-4 text-sm text-gray-800">
    <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
      <p className="max-w-xl">Allow Google Analytics cookies to help Maxima understand which pages people use?</p>
      <div className="flex gap-2">
        <button className="rounded-full border border-gray-300 px-4 py-2" onClick={() => savePreference('deny')}>Decline</button>
        <button className="rounded-full border border-gray-300 px-4 py-2" onClick={() => savePreference('allow')}>Allow</button>
      </div>
    </div>
  </section>
}
