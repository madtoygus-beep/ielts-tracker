import { useState } from 'react'
import { speakingRecordingRows } from '../../services/speakingLibraryPresentation'
import SpeakingReport from './SpeakingReport'

export default function SpeakingReviews({ attempts, library, view, studentId }) {
  const [report, setReport] = useState('')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(6)
  const refresh = () => library.refresh('attempts')
  const rows = speakingRecordingRows(studentId ? attempts.filter(item => item.studentId === studentId) : attempts, search)
  const title = view === 'pending' ? 'Pending Speaking Reviews' : view === 'reviewed' ? 'Reviewed Speaking' : 'Speaking Reviews'
  return <section aria-label={title} className="mb-8 rounded-2xl border border-gray-100 bg-white p-5 sm:p-6">
    <div className="mb-4 flex items-center justify-between gap-4">
      <h3 className="font-semibold text-gray-800">{title} · {rows.length}</h3>
      <button type="button" disabled={library.attemptsLoading} className="text-xs text-indigo-700" onClick={refresh}>Refresh</button>
    </div>
    {library.attemptsError && <p role="alert" className="mb-3 text-sm text-amber-700">{library.attemptsError}</p>}
    {report ? <>
      <button type="button" className="mb-4 text-sm text-indigo-700" onClick={() => setReport('')}>← Speaking reviews</button>
      <SpeakingReport key={report} attemptId={report} staff aiAvailable={library.aiAvailable} onReviewed={refresh}/>
    </> : <>
      <input type="search" aria-label="Search Speaking reviews" placeholder="Search Speaking reviews…"
        value={search} onChange={event => { setSearch(event.target.value); setLimit(6) }}
        className="mb-4 w-full rounded-xl border border-slate-200 px-4 py-2 text-sm" />
      {rows.slice(0, limit).map(item => <article key={item.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 py-3">
        <div className="min-w-0">
          <h4 className="break-words text-sm font-medium text-gray-800">{item.studentName} · {item.title}</h4>
          <p className="mt-1 text-xs text-slate-500">{item.mockId ? 'Mock Speaking' : 'Speaking practice'} · {new Date(item.startedAt).toLocaleDateString()}
            {item.review?.band != null && ` · Teacher band ${item.review.band.toFixed(1)}`}</p>
        </div>
        <button type="button" aria-label={`Open Speaking review ${item.studentName} ${item.title}`} onClick={() => setReport(item.id)}
          className="rounded-lg bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-700 hover:bg-indigo-100">
          {item.status === 'reviewed' ? 'View review' : 'Grade now'}
        </button>
      </article>)}
      {rows.length > limit && <button type="button" className="mt-3 text-sm text-indigo-700" onClick={() => setLimit(limit + 12)}>Show more</button>}
      {library.attemptsLoading ? <p role="status">Loading Speaking reviews…</p>
        : !library.attemptsError && !rows.length && <p className="text-sm text-gray-500">No matching Speaking reviews.</p>}
    </>}
  </section>
}
