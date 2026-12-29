'use strict'
// The closed model is replaced and nothing else changes. Synthetic text only,
// no network and no paid call.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { CRITERIA_KEYS, prepareAiWritingEvaluation, buildOpenAiEvaluationRequest, validAiWritingReport } = require('../functions/lib/aiWritingGrading')
const { gradeWithOpenAi } = require('../functions/lib/openAiWritingProvider')

const image = 'data:image/png;base64,' + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(32)]).toString('base64')
const answer = Array.from({ length: 40 }, (_, i) => 'word' + i).join(' ')
const prepared = mode => prepareAiWritingEvaluation({
  source: { contentType: mode, task1: { prompt: 'Describe the chart.', image }, task2: { prompt: 'Give your opinion.' } },
  submission: { task1Answer: answer, task2Answer: answer }
})
const task = band => ({
  criteria: Object.fromEntries(CRITERIA_KEYS.map(key => [key, { band, explanation: 'Because.', evidence: 'word0 word1' }])),
  overview: 'Overview', strengths: ['Strength'], priorities: ['Priority'], corrections: []
})
const reply = (value, status = 'completed') => new Response(JSON.stringify({ id: 'resp', status, output: [
  { type: 'reasoning', summary: [] },
  { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(value) }] }
] }))

test('B8 Writing model: the request differs from release 28708c2 only in its model and effort', () => {
  const { model, reasoning, ...rest } = buildOpenAiEvaluationRequest(prepared('full_writing'), 'gpt-6.1-terra')
  assert.equal(model, 'gpt-6.1-terra')
  assert.deepEqual(reasoning, { effort: 'low' })
  // Instructions, schema, privacy setting and token limit of that release.
  // Changing any of them changes the bands and needs its own comparison first.
  const released = { model: 0, ...rest }
  assert.equal(createHash('sha256').update(JSON.stringify(released)).digest('hex'),
    'a735ec289d6f3219aeb8049059983d6ac22add5c911f3753c06ac24cdca48963')
})

test('B8 Writing model: one request is sent and its report is accepted beside the reasoning item', async () => {
  const sent = []
  const input = prepared('task2_only')
  const result = await gradeWithOpenAi(input, 'sk-synthetic-key-for-tests-only', { fetchImpl: async (_url, options) => {
    sent.push(JSON.parse(options.body)); return reply({ task1: null, task2: task(6.5) })
  } })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].model, 'gpt-6.1-terra')
  assert.deepEqual([sent[0].reasoning, sent[0].store, sent[0].max_output_tokens], [{ effort: 'low' }, false, 6000])
  assert.equal(result.model, 'gpt-6.1-terra')
  assert.equal(result.report.estimatedBand, 6.5)
  assert.equal(validAiWritingReport(result.report, input), true)
})

test('B8 Writing model: an answer cut off at the token limit is refused and not repeated', async () => {
  let sent = 0
  await assert.rejects(gradeWithOpenAi(prepared('task2_only'), 'sk-synthetic-key-for-tests-only', { fetchImpl: async () => {
    sent++; return reply({ task1: null, task2: task(6) }, 'incomplete')
  } }))
  assert.equal(sent, 1)
})
