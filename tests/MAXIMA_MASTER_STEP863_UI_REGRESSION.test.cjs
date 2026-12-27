const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const read = p => fs.readFileSync(p, 'utf8')
const hook = read('src/hooks/useEscapeDismiss.js')
const policy = read('src/services/escapeDismissPolicy.js')
const pages = ['ManageClasses','AdminDashboard','TeacherDashboard','StudentDashboard']

test('one Escape action at a time, ignored when already handled', () => {
  assert.match(policy, /event.key !== 'Escape' \|\| event.defaultPrevented/)
  assert.match(hook, /createEscapeDismissRegistry\(window\)/)
  assert.match(hook, /return registry\.register\(\(\) => handlerRef\.current\?\.\(\) === true, priority\)/)
  assert.match(policy, /removeEventListener\('keydown', onKeyDown\)/)
})
test('four dashboard screens wire shared Escape with saving protections', () => {
  for (const name of pages) assert.match(read('src/pages/'+name+'.jsx'), /useEscapeDismiss\(\(\) => \{/)
  // Busy layers must consume Escape without closing or passing it to a lower layer.
  for (const name of pages) {
    const src = read('src/pages/'+name+'.jsx')
    const dismiss = src.split('useEscapeDismiss(() => {').slice(1).map(body => body.split('\n  })')[0].split('\n    },')[0])
    assert.ok(dismiss.some(body => /if \(.*[Ss]aving.*\) return true/.test(body)), name)
  }
})
test('managed class UI rejects archived and permanent-deletion accounts', () => {
  const src=read('src/pages/ManageClasses.jsx')
  assert.match(src, /userData.archived === true/)
  assert.match(src, /userData.permanentDeleteInProgress === true/)
})
test('Table Completion answers auto-resize when restored', () => {
  const src=read('src/components/reading/ReadingExam.jsx')
  assert.match(src, /function AutoGrowTableAnswer/)
  assert.match(src, /useLayoutEffect\(\(\) => \{/)
  assert.match(src, /\}, \[value\]\)/)
  assert.match(src, /<AutoGrowTableAnswer/)
  assert.match(src, /overflow-x-auto overscroll-x-contain/)
})
