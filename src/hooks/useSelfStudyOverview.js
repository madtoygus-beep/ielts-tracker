import { useEffect, useState } from 'react'
import { EXAMS, EXAM_TYPES, forgetSpeakingRecordings } from '../services/selfStudyExams'

// Everything one learner can start, continue or review. A module that cannot be
// checked is reported in `failed` and does not hide the others.
export function useSelfStudyOverview(uid) {
  const [state, setState] = useState({ uid: null })
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!uid) return
    let active = true
    Promise.all(EXAM_TYPES.map(type => EXAMS[type].request({ action: 'list' })
      .then(({ available, attempts }) => ({
        available: available.map(item => ({ ...item, type })), attempts: attempts.map(item => ({ ...item, type }))
      }))
      .catch(error => {
        console.error(`Could not load individual ${EXAMS[type].label}:`, error)
        return { failed: type, available: [], attempts: [] }
      })
    )).then(lists => {
      if (!active) return
      setState({ uid, available: lists.flatMap(list => list.available),
        attempts: lists.flatMap(list => list.attempts).sort((a, b) => b.startedAtMs - a.startedAtMs),
        failed: lists.flatMap(list => list.failed || []) })
      // Submitted on another device, or returned: a copy left here has no more use.
      const closed = lists.flatMap(list => list.attempts)
        .filter(item => item.type === 'speaking' && item.status !== 'active').map(item => item.attemptId)
      if (closed.length) forgetSpeakingRecordings(uid, closed).catch(() => {})
    })
    return () => { active = false }
  }, [uid, round])
  const current = state.uid === uid
  return { loading: Boolean(uid) && !current, available: current && state.available || [], attempts: current && state.attempts || [],
    failed: current && state.failed || [], retry: () => setRound(value => value + 1) }
}
