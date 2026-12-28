import { useCallback, useEffect, useRef, useState } from 'react'
import { createSelfStudySession } from '../services/selfStudySession'
import { liveWriterIds, readingWriterId } from '../services/readingWriter'
import { EXAMS } from '../services/selfStudyExams'

// Connects one browser tab to one attempt. Mount it with a key made of the
// account, the exam type and the attempt, so nothing is carried over between them.
export function useSelfStudyAttempt(type, uid, attemptId) {
  const sessionRef = useRef(null)
  const [snapshot, setSnapshot] = useState(null)
  const [openError, setOpenError] = useState(null)
  const [round, setRound] = useState(0)
  const [timeLeft, setTimeLeft] = useState(null)

  useEffect(() => {
    let active = true
    let session
    let storage = null
    try { storage = localStorage } catch { /* Reported by the session as not recoverable. */ }
    readingWriterId().then(writerId => {
      if (!active) return
      session = createSelfStudySession({
        uid, examType: type, writerId, liveWriters: () => liveWriterIds(), storage, request: EXAMS[type].request,
        onChange: next => {
          if (!active || !next.server) return
          setSnapshot(next)
          setTimeLeft(Math.ceil(next.remainingMs / 1000))
        }
      })
      sessionRef.current = session
      return session.open({ action: 'resume', attemptId })
    }).catch(error => { if (active) setOpenError(error) })

    const tick = setInterval(() => {
      if (sessionRef.current?.draft()) setTimeLeft(Math.ceil(sessionRef.current.timeLeft() / 1000))
    }, 500)
    const wake = () => {
      // A phone may stop the page soon after it is hidden.
      if (document.visibilityState === 'hidden') {
        if (session?.state().unsent) session.flush().catch(() => {})
        return
      }
      if (session?.state().server?.status === 'active') session.sync().catch(() => {})
    }
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    return () => {
      active = false
      session?.close()
      if (sessionRef.current === session) sessionRef.current = null
      clearInterval(tick)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
    }
  }, [type, uid, attemptId, round])

  const unsent = Boolean(snapshot?.unsent && snapshot.server.status === 'active')
  useEffect(() => {
    if (!unsent) return
    const warn = event => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsent])

  // Accepts the same value-or-updater calls as a React state setter.
  const change = useCallback((field, value) => {
    const session = sessionRef.current
    if (!session?.state().editable) return
    const draft = session.draft()
    session.edit({ ...draft, [field]: typeof value === 'function' ? value(draft[field]) : value })
  }, [])

  return {
    snapshot, openError, timeLeft, change,
    reopen: () => { setOpenError(null); setRound(value => value + 1) },
    submit: () => sessionRef.current.submit(),
    takeOver: async () => {
      // Look first: the other tab may have changed hands since this one loaded.
      await sessionRef.current.refresh()
      return sessionRef.current.takeOver()
    },
    refresh: () => sessionRef.current.refresh(),
    resolve: choice => sessionRef.current.resolve(choice)
  }
}
