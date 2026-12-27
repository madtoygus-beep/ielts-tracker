const { test } = require('node:test')
const assert = require('node:assert/strict')

test('production entry and public forms keep exam and database code off the initial path', async () => {
  const { build } = await import('vite')
  const { output } = await build({ logLevel: 'error', build: { write: false } })
  const chunks = new Map(output.filter(item => item.type === 'chunk').map(item => [item.fileName, item]))

  function initialModules(entry) {
    assert.ok(entry, 'Missing public entry')
    const visited = new Set()
    function visit(chunk) {
      if (visited.has(chunk)) return
      visited.add(chunk)
      for (const name of chunk.imports) visit(chunks.get(name))
    }
    visit(entry)
    return [...visited].flatMap(chunk => Object.keys(chunk.modules)).join('\n').replaceAll('\\', '/')
  }

  const all = [...chunks.values()]
  for (const chunk of all) {
    assert.ok(Buffer.byteLength(chunk.code) <= 500000, `${chunk.name} exceeds 500 kB`)
  }
  const home = initialModules(all.find(chunk => chunk.isEntry))
  assert.doesNotMatch(home, /\/(?:@firebase|firebase)\//)
  for (const name of ['Login', 'Signup']) {
    const form = all.find(chunk => chunk.facadeModuleId?.endsWith(`/pages/${name}.jsx`))
    assert.doesNotMatch(home + '\n' + initialModules(form),
      /\/@firebase\/(?:firestore|storage)\/|\/Student(?:SpeakingProvider|AttemptBoundary)\.jsx/)
  }
})
