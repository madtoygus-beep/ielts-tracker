import { Component } from 'react'
import { PageLoadError, claimPageReload } from '../services/lazyPage'

export default class PageLoadBoundary extends Component {
  state = { error: null }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error) {
    const reload = claimPageReload(error, {
      online: navigator.onLine, storage: () => window.sessionStorage, now: Date.now()
    })
    if (reload) window.location.reload()
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <main role="alert" className="min-h-screen bg-[#faf9f6] flex items-center justify-center px-6">
        <div className="bg-white border border-gray-100 rounded-2xl px-8 py-7 shadow-sm text-center max-w-md">
          <h1 className="text-lg font-semibold text-gray-900">This page could not be opened</h1>
          <p className="text-sm text-gray-600 mt-2">
            {error instanceof PageLoadError
              ? 'Maxima may have been updated, or your connection dropped. Reload to continue.'
              : 'Something went wrong. Reload to try again.'}
          </p>
          <button type="button" onClick={() => window.location.reload()}
            className="mt-5 rounded-xl bg-purple-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-purple-700">
            Reload page
          </button>
        </div>
      </main>
    )
  }
}
