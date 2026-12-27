import { useEffect, useState } from 'react'
import { selfStudyReading } from '../services/selfStudyReadingApi'

export function useReadingOverview(uid) {
  const [state, setState] = useState({ uid: null, data: null })
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!uid) return
    let active = true
    selfStudyReading({ action: 'list' })
      .then(data => { if (active) setState({ uid, data }) })
      .catch(error => {
        console.error('Could not load individual Reading:', error)
        if (active) setState({ uid, data: null })
      })
    return () => { active = false }
  }, [uid, round])
  const current = state.uid === uid
  return { loading: Boolean(uid) && !current, data: current ? state.data : null,
    failed: current && !state.data, retry: () => setRound(value => value + 1) }
}
