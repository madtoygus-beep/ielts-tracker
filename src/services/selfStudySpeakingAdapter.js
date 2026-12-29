// The school's Speaking screen, working on one individual attempt. It names its
// own steps; anything else it could ask for does not exist here.
const STEPS = {
  start: () => ({ action: 'open' }),
  beginQuestion: () => ({ action: 'begin' }),
  saveAnswer: ({ index, audio, interrupted, finishEarly }) => ({ action: 'answer', index, audio, interrupted, finishEarly }),
  submit: () => ({ action: 'finish' })
}

export function createSpeakingAdapter(attemptId, request) {
  let shown = true
  const api = async (step, data = {}) => {
    if (!Object.hasOwn(STEPS, step)) throw new Error('This is not available in Self-Study.')
    // An answer may finish saving after the learner has left. The screen would then
    // go on by itself and start the next question's clock with nobody there.
    if (!shown && (step === 'beginQuestion' || step === 'submit')) throw new Error('The Speaking screen was closed.')
    return request({ ...STEPS[step](data), attemptId })
  }
  api.setShown = value => { shown = value }
  return api
}
