// The school's Speaking screen, working on one individual attempt. It names its
// own steps; anything else it could ask for does not exist here.
const STEPS = {
  start: () => ({ action: 'open' }),
  beginQuestion: () => ({ action: 'begin' }),
  saveAnswer: ({ index, audio, interrupted, finishEarly }) => ({ action: 'answer', index, audio, interrupted, finishEarly }),
  submit: () => ({ action: 'finish' })
}
const ELSEWHERE = 'This exam continues in another tab or device.'
const recordingHere = view => view.status === 'recording' && view.canWrite === true

// writerId names this tab, as in the other modules. onView receives the attempt
// whenever the page must draw it again: it moved to another tab or device, was
// returned or submitted there, or this page has fallen behind the server.
export function createSpeakingAdapter(attemptId, request, { writerId, onView = () => {} }) {
  let shown = true, epoch = 0
  const send = async data => {
    const reply = await request({ ...data, attemptId, writerId: await writerId() })
    // Replies may arrive out of order. An older one never undoes a takeover.
    const stale = reply.writerEpoch < epoch
    if (reply.writerEpoch > epoch) epoch = reply.writerEpoch
    return { reply, stale }
  }
  const open = async () => {
    const { reply, stale } = await send({ action: 'open' })
    return stale ? open() : reply
  }
  const show = view => { if (shown) onView(view) }

  const api = async (step, data = {}) => {
    if (!Object.hasOwn(STEPS, step)) throw new Error('This is not available in Self-Study.')
    // An answer may finish saving after the learner has left. The screen would then
    // go on by itself and start the next question's clock with nobody there.
    if (!shown && (step === 'beginQuestion' || step === 'submit')) throw new Error('The Speaking screen was closed.')
    if (step === 'start') {
      const view = await open()
      if (view.status === 'recording' && !view.canWrite) { show(view); throw new Error(ELSEWHERE) }
      return view
    }
    const fields = STEPS[step](data)
    try {
      return (await send(step === 'submit' ? fields : { ...fields, writerEpoch: epoch })).reply
    } catch (error) {
      // Without a connection the screen keeps the recording and offers a retry.
      if (error?.details?.reason === 'changed') await open().then(show, () => {})
      throw error
    }
  }
  api.setShown = value => { shown = value }
  // What the server has now.
  api.open = open
  // Tells the page when this tab may no longer record. Silent while it still may.
  api.check = async () => {
    const view = await open()
    if (!recordingHere(view)) show(view)
  }
  api.takeOver = async () => {
    // Look first: the exam may have moved again since this page was drawn.
    const view = await open()
    if (view.status !== 'recording' || view.canWrite) return view
    return (await send({ action: 'takeover', writerEpoch: view.writerEpoch, confirm: true })).reply
  }
  return api
}
