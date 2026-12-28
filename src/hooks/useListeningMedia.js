import { useCallback, useEffect, useState } from 'react'
import { hasPrivateAudio, hasPrivateMap, normalizeListeningParts } from '../components/listening/listeningParts'
import { loadPrivateListeningMedia } from '../services/privateListeningMedia'

const NONE = {}

// The recording and maps of one Listening: a school homework ({ listeningId }) or an
// individual attempt ({ attemptId }). Blob URLs exist only for this browser session;
// there is no download-token fallback.
export function useListeningMedia(listening, { listeningId = '', attemptId = '' }) {
  const [audioUrl, setAudioUrl] = useState('')
  const [audioError, setAudioError] = useState('')
  const [mapUrls, setMapUrls] = useState(NONE)
  const [mapErrors, setMapErrors] = useState(NONE)
  const [round, setRound] = useState(0)
  const audioKey = hasPrivateAudio(listening) ? listening.audioStoragePath || 'attempt' : ''

  useEffect(() => {
    const controller = new AbortController()
    let createdUrl = ''
    setAudioUrl('')
    setAudioError('')
    if (audioKey) {
      loadPrivateListeningMedia({
          listeningId, attemptId, asset: 'audio', signal: controller.signal,
          progressive: true, parallelChunks: 3,
          onStreamError: error => {
            if (controller.signal.aborted) return
            console.error('Private Listening audio stream:', error)
            setAudioError('Secure audio stream was interrupted. Please retry.')
          }
        })
        .then(url => {
          if (controller.signal.aborted) URL.revokeObjectURL(url)
          else { createdUrl = url; setAudioUrl(url) }
        })
        .catch(error => {
          if (!controller.signal.aborted) {
            console.error('Private Listening audio:', error)
            setAudioError('Secure audio could not be loaded. Please retry.')
          }
        })
    }
    return () => { controller.abort(); if (createdUrl) URL.revokeObjectURL(createdUrl) }
  }, [listeningId, attemptId, audioKey, round])

  useEffect(() => {
    const controller = new AbortController()
    const createdUrls = []
    setMapUrls(NONE)
    setMapErrors(NONE)
    const sourceHasParts = Array.isArray(listening?.parts) && listening.parts.length > 0
    const requested = normalizeListeningParts(listening).flatMap(part =>
      (part.questions || []).filter(q => q.type === 'map' && hasPrivateMap(q))
        .map(q => ({
          key: `${q.partId || ''}::${q.id}`,
          partId: sourceHasParts ? part.id : '', questionId: q.id
        }))
    )
    for (const q of requested) {
      loadPrivateListeningMedia({
        listeningId, attemptId, asset: 'map', partId: q.partId,
        questionId: q.questionId, signal: controller.signal
      }).then(url => {
        if (controller.signal.aborted) URL.revokeObjectURL(url)
        else { createdUrls.push(url); setMapUrls(old => ({ ...old, [q.key]: url })) }
      }).catch(error => {
        if (!controller.signal.aborted) {
          console.error('Private Listening map:', error)
          setMapErrors(old => ({ ...old, [q.key]: true }))
        }
      })
    }
    return () => { controller.abort(); createdUrls.forEach(url => URL.revokeObjectURL(url)) }
  }, [listeningId, attemptId, listening])

  const retryAudio = useCallback(() => setRound(value => value + 1), [])
  return {
    audioUrl: audioKey ? audioUrl : listening?.audioUrl, audioError, mapUrls, mapErrors,
    // A school page asks the student to reload; an attempt keeps its answers and clock.
    retryAudio: attemptId ? retryAudio : null
  }
}
