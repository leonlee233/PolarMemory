// PSH_TEST_BIN=/absolute/path/to/psh node test/benchmark.mjs [iterations]
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { channel } from 'node:diagnostics_channel'
import { EventEmitter, once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { devNull, tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'

const bin = process.env.PSH_TEST_BIN
const count = Number(process.argv[2] ?? 10)
assert.ok(bin && isAbsolute(bin), 'Set PSH_TEST_BIN to an absolute PSH executable path')
assert.ok(Number.isInteger(count) && count >= 1 && count <= 100, 'Expected 1–100 iterations')

const root = await mkdtemp(join(await realpath(tmpdir()), 'polar-memory-bench-'))
const remote = join(root, 'private.git')
function device(name) {
  const home = join(root, name)
  const env = {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: root,
    DSH_HOME: join(home, '.dsh'), PSH_ROOT: join(home, 'library'),
    GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Benchmark', GIT_COMMITTER_NAME: 'Benchmark',
    GIT_AUTHOR_EMAIL: 'bench@example.invalid', GIT_COMMITTER_EMAIL: 'bench@example.invalid',
  }
  const skills = join(env.DSH_HOME, 'skills')
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: root, env, encoding: 'utf8' })
  return { env, skills, file: join(skills, 'review.md'), run, psh: (...args) => run(bin, ...args) }
}
const a = device('A')
const b = device('B')
const git = (...args) => a.run('git', '-C', remote, ...args)
const head = () => git('rev-parse', 'main').trim()
const skill = (name, i) => `---\nname: ${name}\ndescription: Synthetic memory\n---\nRevision ${i}.\n`

// Use a fresh synthetic session for each write. Only the completed check's
// turn/end → successful PSH exit is timed, not the prompt or the simulated edit.
async function check(plugin, path, before, after) {
  const ctx = new EventEmitter()
  const events = []
  const session = { id: 'benchmark', header: { cwd: root }, snapshotEvents: () => events }
  const agent = { id: session.id, session, followup: msg => ctx.emit('prompt', msg) }
  ctx.agents = { get: id => id === agent.id ? agent : undefined }
  const warnings = []
  ctx.logger = { warn: text => warnings.push(text) }
  plugin.apply(ctx, { everyTurns: 1, notifyPsh: true, pshCommand: bin })
  function send(type, data) {
    const event = { type, data, seq: events.length + 1, time: 0 }
    events.push(event)
    ctx.emit('session/event', session, event)
  }
  const end = turn => send('turn/end', { turn, reason: { kind: 'completed' } })
  const prompt = once(ctx, 'prompt', { signal: AbortSignal.timeout(10000) })
  send('turn/start', { turn: 1 })
  send('user/message', { id: 'u', source: { kind: 'user' }, content: [{ type: 'text', text: 'Synthetic task' }] })
  end(1)
  const [message] = await prompt
  send('turn/start', { turn: 2 })
  send('user/message', message)
  await writeFile(path, after)
  ctx.emit('tools/result', { agent, name: before === null ? 'write' : 'edit' }, { isError: false, value: { path, before, after } })

  // Observe the actual child without wrapping PSH, polling refs or sleeping.
  const children = channel('child_process')
  const observe = ({ process: child }) => child.once('close', code => {
    if (child.spawnfile === bin) ctx.emit('notify', code, child.spawnargs.slice(1))
  })
  children.subscribe(observe)
  try {
    const done = once(ctx, 'notify', { signal: AbortSignal.timeout(125000) })
    const start = performance.now()
    end(2)
    const [code, args] = await done
    const elapsed = performance.now() - start
    assert.deepEqual(warnings, [])
    assert.equal(code, 0, 'PSH notify failed')
    assert.deepEqual(args, ['notify', path])
    return elapsed
  } finally {
    children.unsubscribe(observe)
  }
}

function report(label, samples) {
  samples.sort((x, y) => x - y)
  const median = (samples[Math.floor((count - 1) / 2)] + samples[Math.floor(count / 2)]) / 2
  const p95 = samples[Math.ceil(count * 0.95) - 1]
  console.log(`${label}: median ${median.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms`)
}

const originalEnv = process.env
const originalCwd = process.cwd()
try {
  process.env = a.env
  process.chdir(root)
  const plugin = await import('../index.js')
  a.run('git', 'init', '-q', '--bare', '-b', 'main', remote)
  for (const d of [a, b]) {
    await mkdir(d.skills, { recursive: true })
    await writeFile(d.file, skill('review', 0))
    d.psh('init', remote)
    if (d === a) d.psh('save', d.file, '--profile', 'dsh')
    d.psh('track', 'review', '--profile', 'dsh', '--agent', 'dsh')
  }

  const publish = [], refresh = [], candidate = []
  const commits = () => Number(git('rev-list', '--all', '--count'))
  const baseline = commits()
  for (let i = 1; i <= count; i++) {
    const previous = head()
    const name = `proposal-${i}`
    const path = join(a.skills, name + '.md')
    candidate.push(await check(plugin, path, null, skill(name, i)))
    const state = JSON.parse(await readFile(join(a.env.PSH_ROOT, '.git', 'psh', 'tracking.json'), 'utf8'))
    assert.equal(state.Candidates[name], path)
    assert.equal(head(), previous, 'Candidate must stay local')

    const before = skill('review', i - 1)
    const after = skill('review', i)
    publish.push(await check(plugin, a.file, before, after))
    const published = head()
    assert.equal(git('rev-parse', 'main^').trim(), previous, 'Expected exactly one new commit')
    assert.equal(git('diff', '--name-only', previous, published).trim(), 'skills/review/SKILL.md')
    assert.equal(git('show', 'main:skills/review/SKILL.md'), after)
    assert.equal(await readFile(b.file, 'utf8'), before)

    const start = performance.now()
    b.psh('watch', '--once')
    assert.equal(await readFile(b.file, 'utf8'), after)
    refresh.push(performance.now() - start)
    assert.equal(head(), published, 'Refresh must not echo a commit')
  }
  assert.equal(commits(), baseline + count, 'Unexpected commits in the bare repository')
  assert.deepEqual(await readdir(b.skills), ['review.md'], 'Only the linked skill belongs on B')
  const combined = publish.map((ms, i) => ms + refresh[i])
  console.log(`Local bare Git, 2 temporary homes, 1 linked DSH skill, n=${count} per stage`)
  report('A completed check → PSH publish', publish)
  report('B watch --once → verified refresh', refresh)
  report('A + B paired processing time (excludes polling and test probes)', combined)
  report('A completed check → local candidate', candidate)
} finally {
  process.chdir(originalCwd)
  process.env = originalEnv
  await rm(root, { recursive: true, force: true })
}
