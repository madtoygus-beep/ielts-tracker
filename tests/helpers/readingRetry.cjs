'use strict'
const assert = require('node:assert/strict')

// Run in the isolated browser fixture after signing in as the seeded S1 learner.
// Each assignment has one question (London = A). Seed new IDs for every run.
module.exports = async function readingRetry(page, ids) {
  const origin = new URL(page.url()).origin
  assert.equal(new URL(origin).hostname, '127.0.0.1')
  const button = name => page.getByRole('button', { name })
  const clock = () => page.getByText(/⏱ \d+:\d+/).first().innerText()
  const scenarios = ['manual', 'expired', 'pending', 'lostResponse', 'reload']
  if (ids.rejected) scenarios.push('rejected')
  for (const scenario of scenarios) {
    const id = ids[scenario]
    assert.match(id, /^[\w-]+$/)
    const key = 'reading_progress_' + id + '_S1'
    const draft = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key)
    const posts = []
    const endpoint = '**/submitReadingSecure'
    const fault = async route => {
      const request = route.request()
      if (request.method() !== 'POST') return route.continue()
      assert.match(request.url(), /^http:\/\/127\.0\.0\.1:\d+\/demo-[\w-]+\//)
      posts.push(request.postDataJSON().data)
      if (posts.length !== 1) return route.continue()
      if (scenario === 'rejected') {
        return route.fulfill({
          status: 403, contentType: 'application/json',
          headers: { 'access-control-allow-origin': origin },
          json: { error: { status: 'PERMISSION_DENIED', message: 'Assignment unavailable.' } }
        })
      }
      if (scenario === 'pending') await page.getByText(/⏱ 00:00/).waitFor()
      if (scenario === 'lostResponse') assert.equal((await route.fetch()).status(), 200)
      return route.abort()
    }
    await page.route(endpoint, fault)
    try {
      await page.goto(origin + '/do-reading/' + id)
      const choice = button(/London/)
      await choice.click()
      await page.locator('textarea').first().fill('persist')
      await page.waitForFunction(k => JSON.parse(localStorage.getItem(k))?.studentNote === 'persist', key)
      if (!['expired', 'reload'].includes(scenario)) await button(/^Submit answers$/).click()
      const retry = button(/^Retry submission$/)
      await retry.waitFor()
      if (scenario === 'rejected') {
        await page.getByText(/Ask your teacher to check/).waitFor()
        assert.equal((await draft()).answers.q1, 'A')
        assert.equal(posts.length, 1)
      } else if (scenario === 'manual') {
        await page.getByText(/Check your connection and retry/).waitFor()
        const before = await clock()
        await page.waitForTimeout(2400)
        assert.notEqual(await clock(), before)
        assert((await draft()).timeLeft < 120)
        await page.locator('textarea').first().fill('updated')
      } else if (scenario !== 'lostResponse') {
        assert.equal(await clock(), '⏱ 00:00')
        assert.equal((await draft()).timeLeft, 0)
        assert(await choice.evaluate(el => !!el.closest('[inert]')))
        if (scenario === 'expired') await page.waitForTimeout(5200)
      }
      assert.equal(posts.length, 1)
      assert.equal((await draft()).answers.q1, 'A')
      if (scenario === 'reload') await page.reload()
      else await retry.click()
      await page.getByText('1 / 1 correct answers', { exact: true }).waitFor()
      assert.equal(posts.length, 2)
      if (['expired', 'reload'].includes(scenario)) assert.deepEqual(posts[0], posts[1])
      assert.equal(posts[1].answers.q1, 'A')
      assert.equal(posts[1].studentNote, scenario === 'manual' ? 'updated' : 'persist')
      await page.waitForTimeout(600)
      assert.equal(await draft(), null)
      console.log('PASS', scenario)
    } finally {
      await page.unroute(endpoint, fault)
    }
  }
}
