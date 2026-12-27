// Offline handoff check. Never stages, commits, pulls, pushes or prints diffs.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trimEnd()
const branch = 'individual/shared'
const head = git('branch', '--show-current')
const ownerPath = git('rev-parse', '--path-format=absolute', '--git-path', 'maxima-handoff-owner')
const current = () => existsSync(ownerPath) ? readFileSync(ownerPath, 'utf8').trim() : ''
const [action = 'status', agent, previous] = process.argv.slice(2)
function stop(message) {
  console.error(message)
  process.exit(1)
}

const handoff = readFileSync(new URL('../HANDOFF.md', import.meta.url), 'utf8')
console.log(handoff)
console.log('Git · ' + git('log', '-1', '--format=%h %s'))
console.log(git('status', '--short', '--branch', '--untracked-files=all'))
console.log('Yerel çalışma sahibi · ' + (current() || 'boş'))
if (head !== branch) stop('Beklenen dal ' + branch + '. Dosyaları değiştirmeden dalı kontrol et.')
if (action === 'status') process.exit(0)
if (!['codex', 'claude'].includes(agent)) stop('Araç adı codex veya claude olmalı.')
if (action === 'finish') {
  if (current() !== agent) stop('Sadece çalışmanın sahibi bırakabilir.')
  unlinkSync(ownerPath)
  console.log('Yerel çalışma bırakıldı. Git kaydı ve gönderimi ayrı işlemlerdir.')
} else if (action === 'start' || action === 'takeover') {
  if (action === 'takeover') {
    if (!previous || previous === agent || current() !== previous) stop('Önceki çalışma sahibi eşleşmiyor.')
    unlinkSync(ownerPath)
  }
  try {
    writeFileSync(ownerPath, agent + '\n', { flag: 'wx' })
  } catch (err) {
    if (err.code === 'EEXIST') stop('Çalışma alınmış. Diğer oturumun durduğunu doğrulamadan devralma.')
    throw err
  }
  console.log('Yerel çalışma sahibi şimdi ' + agent)
} else stop('Komutlar: status, start, takeover, finish')
