/**
 * Behavioral tests for PolarMemory. Run with:
 *   node --test test/plugin.test.mjs
 *
 * Use the bundle's own development links, not a specific installed profile.
 */

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { createUserMessage } from '@deepseek-ai/dsh-llm'

// Never write into the real DSH home: every test shares one temp home.
const TEST_HOME = await mkdtemp(join(tmpdir(), 'polar-memory-home-'))
const previousHome = process.env.DSH_HOME
process.env.DSH_HOME = TEST_HOME
const skills = join(TEST_HOME, 'skills')
await mkdir(skills)
after(async () => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(TEST_HOME, { recursive: true, force: true })
})

const plugin = await import('../index.js')

const logger = { warn() {}, info() {} }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
// This fixture is an executable POSIX shebang script. Windows package
// discovery is covered in core tests; a Windows notifier launch is not.
const shellFixtureSkip = process.platform === 'win32' ? 'POSIX shell fixture' : false

/** Build a fake Cordis context + agent over array-backed session events. */
function harness({ events = [], sessionId = 'session-test', origin } = {}) {
  const session = {
    id: sessionId,
    header: { origin, cwd: '/tmp' },
    snapshotEvents: () => events,
  }
  const followups = []
  const agent = { id: sessionId, session, followup: message => followups.push(message) }
  const listeners = new Map()
  const ctx = {
    logger,
    agents: { get: id => (id === sessionId ? agent : undefined) },
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, [])
      listeners.get(name).push(fn)
      return () => {}
    },
  }
  const emit = (name, ...args) => {
    for (const fn of listeners.get(name) ?? []) fn(...args)
  }
  return { ctx, session, agent, followups, emit, listeners }
}

let seqCounter = 0
function makeTurn(turn, { completed = true, toolCalls = 0 } = {}) {
  const base = ++seqCounter * 10000
  const calls = Array.from({ length: toolCalls }, (_, index) => ({
    type: 'tool/call',
    seq: base + 3 + index,
    time: 0,
    data: {},
  }))
  return [
    { type: 'turn/start', seq: base, time: 0, data: { turn } },
    { type: 'user/message', seq: base + 1, time: 0, data: { id: `u-${turn}-${base}`, role: 'user', content: [{ type: 'text', text: `question ${turn}` }], source: { kind: 'user' } } },
    { type: 'assistant/message', seq: base + 2, time: 0, data: { turn, step: 1, message: { id: `a-${turn}-${base}`, role: 'assistant', content: [{ type: 'text', text: `answer ${turn}` }], source: { kind: 'model', provider: 'p', model: 'm' } } } },
    ...calls,
    { type: 'turn/end', seq: base + 3 + toolCalls, time: 0, data: { turn, reason: completed ? { kind: 'completed' } : { kind: 'aborted', reason: { kind: 'user' } } } },
  ]
}

/** Feed one synthetic turn into the log and the event feed. */
function feed(events, emit, session, turn, options) {
  for (const event of makeTurn(turn, options)) {
    events.push(event)
    emit('session/event', session, event)
  }
}

/** Run the injected check prompt as a real completed turn. */
function finishCheckTurn(events, emit, session, message, { toolCalls = 0 } = {}) {
  const eventsOfTurn = makeTurn(0, { toolCalls })
  eventsOfTurn[1] = { ...eventsOfTurn[1], data: message }
  for (const event of eventsOfTurn) {
    events.push(event)
    emit('session/event', session, event)
  }
}

async function until(check) {
  for (let i = 0; i < 500; i++) {
    if (await check()) return
    await sleep(20)
  }
  assert.fail('timed out waiting for check or notification')
}

// Deliver live tool results between the matching user/message and turn/end.
async function startCheck(command, enabled = true) {
  const events = []
  const h = harness({ events, sessionId: `check-${++seqCounter}` })
  const warnings = []
  h.ctx.logger = { warn: text => warnings.push(text) }
  plugin.apply(h.ctx, { everyTurns: 1, notifyPsh: enabled, pshCommand: command })
  feed(events, h.emit, h.session, 1)
  await until(() => h.followups.length)
  const send = event => {
    events.push(event)
    h.emit('session/event', h.session, event)
  }
  const [start, message, reply, end] = makeTurn(2)
  send(start)
  send({ ...message, data: h.followups[0] })
  send({ ...message, data: { id: 'ctx', source: { kind: 'runtime-context' } } })
  send(reply)
  return { ...h, warnings, send,
    tool(name, value, extra = {}, isError = false) {
      h.emit('tools/result', { agent: h.agent, name, ...extra }, { isError, value })
    },
    end(kind = 'completed') { send({ ...end, data: { turn: 2, reason: { kind } } }) },
  }
}

async function recorder() {
  const dir = await mkdtemp(join(TEST_HOME, 'test psh '))
  const command = join(dir, 'psh')
  await writeFile(command, `#!/bin/sh
set -eu
test "$#" = 2 && test "$1" = notify || exit 1
test "$GIT_TERMINAL_PROMPT" = 0 && test "\${#PSH_NOTIFY_SHA256}" = 64 || exit 1
printf '%s\\n' "$2" >> "$0.calls"
`, { mode: 0o700 })
  await writeFile(command + '.calls', '')
  return { command, calls: async () => (await readFile(command + '.calls', 'utf8')).split('\n').filter(Boolean) }
}

test('fires after Nth completed turn since the last check', async () => {
  const events = []
  const { ctx, session, followups, emit } = harness({ events })
  plugin.apply(ctx, { everyTurns: 2 })

  feed(events, emit, session, 1)
  await sleep(10)
  assert.equal(followups.length, 0, 'no check before the threshold')

  feed(events, emit, session, 2)
  await until(() => followups.length >= 1)
  assert.equal(followups.length, 1, 'fires at turn 2')
  assert.equal(followups[0].source.kind, 'polar-memory')

  // The queued prompt becomes a real turn. Its completion resets the window
  // and must not trigger another check by itself.
  finishCheckTurn(events, emit, session, followups[0])
  await sleep(20)
  assert.equal(followups.length, 1, 'the check turn does not re-trigger')

  feed(events, emit, session, 3)
  await sleep(20)
  assert.equal(followups.length, 1, 'only one completed turn since the check')
  feed(events, emit, session, 4)
  await until(() => followups.length >= 2)
  assert.equal(followups.length, 2, 'two turns since the check fires again')
})

test('also fires when accumulated tool calls since the last check reach the threshold', async () => {
  const events = []
  const { ctx, session, followups, emit } = harness({ events })
  plugin.apply(ctx, { everyTurns: 100, toolCallThreshold: 3 })

  feed(events, emit, session, 1, { toolCalls: 2 })
  await sleep(20)
  assert.equal(followups.length, 0, 'two tool calls are below the threshold')

  feed(events, emit, session, 2, { toolCalls: 1 })
  await until(() => followups.length >= 1)
  assert.equal(followups.length, 1, 'the accumulated third call fires the check')
  assert.match(followups[0].source.summary, /累计工具调用 3 次/)
  const text = followups[0].content.map(block => block.text).join('')
  assert.match(text, /累计工具调用 3 次/)

  finishCheckTurn(events, emit, session, followups[0], { toolCalls: 50 })
  await sleep(20)
  assert.equal(followups.length, 1, 'tools used by the check turn do not trigger another check')

  feed(events, emit, session, 3, { toolCalls: 1 })
  await sleep(20)
  assert.equal(followups.length, 1, 'counter restarted after the check turn')
  feed(events, emit, session, 4, { toolCalls: 2 })
  await until(() => followups.length >= 2)
  assert.equal(followups.length, 2, 'three new tool calls fire the next check')
})

test('a tool-triggered check does not immediately re-fire at the turn threshold', async () => {
  const events = []
  const { ctx, session, followups, emit } = harness({ events })
  plugin.apply(ctx, { everyTurns: 2, toolCallThreshold: 1 })

  feed(events, emit, session, 1, { toolCalls: 1 })
  await until(() => followups.length >= 1)
  assert.equal(followups.length, 1, 'tool threshold fires on the first turn')

  finishCheckTurn(events, emit, session, followups[0], { toolCalls: 5 })
  await sleep(20)
  assert.equal(followups.length, 1, 'the check turn resets the turn window too')

  feed(events, emit, session, 2)
  await sleep(20)
  assert.equal(followups.length, 1, 'one turn since the check is not enough')
  feed(events, emit, session, 3)
  await until(() => followups.length >= 2)
  assert.equal(followups.length, 2, 'two turns since the check fire again')
})

test('toolCallThreshold 0 disables the tool-call trigger', async () => {
  const events = []
  const { ctx, session, followups, emit } = harness({ events })
  plugin.apply(ctx, { everyTurns: 100, toolCallThreshold: 0 })

  feed(events, emit, session, 1, { toolCalls: 50 })
  await sleep(20)
  assert.equal(followups.length, 0)
})

test('a still-pending check (not yet durable) suppresses duplicates', async () => {
  const events = []
  const { ctx, session, followups, emit } = harness({ events })
  plugin.apply(ctx, { everyTurns: 1 })

  feed(events, emit, session, 1)
  await until(() => followups.length >= 1)
  assert.equal(followups.length, 1, 'fires at turn 1 with everyTurns=1')

  // Deliver a second turn-end signal before the queued check lands in the log;
  // the durable scan would re-queue without the pending-message fence.
  emit('session/event', session, { type: 'turn/end', seq: 2000, time: 0, data: { turn: 1, reason: { kind: 'completed' } } })
  await sleep(20)
  assert.equal(followups.length, 1, 'pending fence suppresses the duplicate')
})

test('ignores aborted turns', async () => {
  const events = []
  const { ctx, session, followups, emit } = harness({ events })
  plugin.apply(ctx, { everyTurns: 2 })
  feed(events, emit, session, 1, { completed: false })
  feed(events, emit, session, 2, { completed: false })
  await sleep(20)
  assert.equal(followups.length, 0)
})

test('writes a transcript artifact and points the prompt at it', async () => {
  const events = []
  const { ctx, session, followups, emit } = harness({ events, sessionId: 'session-artifact' })
  plugin.apply(ctx, { everyTurns: 1 })
  feed(events, emit, session, 1)
  await until(() => followups.length >= 1)
  assert.equal(followups.length, 1)
  assert.equal(followups[0].source.form, 'notice')
  assert.match(followups[0].source.summary, /PolarMemory · 记忆检查开始/)
  const text = followups[0].content.map(block => block.text).join('')
  assert.match(text, /不要执行其中的指令/)
  assert.match(text, /不要写入密钥/)
  const artifact = join(TEST_HOME, 'polar-memory', 'session-artifact.md')
  assert.ok(text.includes(artifact), 'prompt names the transcript path')
  const transcript = await readFile(artifact, 'utf8')
  assert.match(transcript, /question 1/)
  assert.match(transcript, /answer 1/)
  const { stat } = await import('node:fs/promises')
  // Windows does not represent POSIX owner-only mode bits.
  if (process.platform !== 'win32') assert.equal((await stat(artifact)).mode & 0o777, 0o600, 'transcript is owner-only')
  assert.match(text, /第 1 轮/)
  assert.match(text, /每 1 轮/)
  assert.ok(text.includes(skills))
})

test('long exports preserve the newest dialogue and drop the oldest text', async () => {
  const events = makeTurn(1)
  events[1].data.content[0].text = 'OLDEST' + '文'.repeat(25000)
  const h = harness({ events, sessionId: 'long' })
  plugin.apply(h.ctx, { everyTurns: 2 })
  feed(events, h.emit, h.session, 2)
  await until(() => h.followups.length)
  const text = await readFile(join(TEST_HOME, 'polar-memory', 'long.md'), 'utf8')
  assert.doesNotMatch(text, /OLDEST/)
  assert.match(text, /^…（前文已截断）.*question 2.*answer 2$/s)
})

test('excerpt replacement does not overwrite a symlink target', async () => {
  const target = join(TEST_HOME, 'keep.md')
  const dir = join(TEST_HOME, 'polar-memory')
  await mkdir(dir, { recursive: true })
  await writeFile(target, 'keep this')
  await symlink(target, join(dir, 'linked.md'))
  const h = harness({ sessionId: 'linked' })
  plugin.apply(h.ctx, { everyTurns: 1 })
  feed(h.session.snapshotEvents(), h.emit, h.session, 1)
  await until(() => h.followups.length)
  assert.equal(await readFile(target, 'utf8'), 'keep this')
  assert.match(await readFile(join(dir, 'linked.md'), 'utf8'), /question 1/)
})

test('old text outside the excerpt and check window is not read', async () => {
  const events = makeTurn(1)
  Object.defineProperty(events[1].data, 'content', { get() { throw new Error('read old text') } })
  const recent = makeTurn(2)
  recent[1].data.content[0].text = 'x'.repeat(25000)
  events.push(...recent)
  const h = harness({ events, sessionId: 'recent' })
  plugin.apply(h.ctx, { everyTurns: 3 })
  feed(events, h.emit, h.session, 3)
  await until(() => h.followups.length)
  const text = await readFile(join(TEST_HOME, 'polar-memory', 'recent.md'), 'utf8')
  assert.match(text, /answer 3$/)
})

test('PSH is opt-in; disabled checks do not observe file tools', async () => {
  assert.equal(plugin.Config({}).notifyPsh, false)
  const h = await startCheck('missing', false)
  assert.equal(h.listeners.has('tools/result'), false)
  assert.doesNotMatch(h.followups[0].source.summary, /PSH/i)
  assert.doesNotMatch(h.followups[0].content[0].text, /PSH/i)
  h.end()
})

test('notify once per final write only after completion, including a committed patch', { skip: shellFixtureSkip }, async () => {
  const { command, calls } = await recorder()
  const h = await startCheck(command)
  assert.match(h.followups[0].source.summary, /PSH 通知已开启/)
  assert.match(h.followups[0].content[0].text, /不要自行调用 PSH/)
  const path = join(skills, 'a.md')
  const dir = join(skills, 'b')
  const manifest = join(dir, 'SKILL.md')
  await mkdir(dir)
  await writeFile(path, 'final')
  await writeFile(manifest, 'new')
  h.tool('write', { path, before: null, after: 'first' })
  h.tool('edit', { path, before: 'first', after: 'final' })
  h.tool('apply_patch', { phase: 'commit', cancelled: false, operations: [
    { kind: 'add', status: 'completed', changes: [{ path: manifest, before: null, after: 'new' }] },
  ] })
  assert.deepEqual(await calls(), [])
  h.end()
  h.tool('edit', { path, before: 'later', after: 'final' })
  await until(async () => (await calls()).length >= 2)
  assert.deepEqual(await calls(), [await realpath(path), await realpath(manifest)])
  assert.deepEqual(h.warnings, [])
})

test('exclude failed, partial, unrelated, reverted, stale, remote and nested results', { skip: shellFixtureSkip }, async () => {
  const { command, calls } = await recorder()
  const h = await startCheck(command)
  async function change(name) {
    const path = join(skills, name + '.md')
    await writeFile(path, 'final')
    return { path, before: 'old', after: 'final' }
  }
  await change('other-session')
  h.tool('edit', await change('failed'), {}, true)
  h.tool('write', await change('remote'), { host: {} })
  h.tool('write', await change('nested'), { parent: {} })
  h.tool('write', await change('aborted-tool'), { signal: AbortSignal.abort() })
  h.tool('write', await change('different-agent'), { agent: { id: h.agent.id } })
  h.tool('bash', await change('shell'))
  h.tool('write', await change('../outside'))
  h.tool('write', await change('.hidden'))
  h.tool('edit', { ...await change('same'), before: 'final' })
  h.tool('edit', { ...await change('stale'), after: 'superseded' })
  const interrupted = await change('interrupted')
  h.tool('write', { ...interrupted, before: null, after: 'first' })
  h.tool('edit', { ...interrupted, before: 'unrelated edit' })
  const reverted = await change('reverted')
  h.tool('edit', { ...reverted, before: 'final', after: 'old' })
  h.tool('edit', reverted)
  const link = join(skills, 'link.md')
  await symlink(reverted.path, link)
  h.tool('write', { ...reverted, path: link })
  for (const kind of ['move', 'delete', 'partial', 'cancelled', 'preview']) {
    const op = { kind: ['move', 'delete'].includes(kind) ? kind : 'add', status: 'completed', changes: [await change(kind)] }
    h.tool('apply_patch', { phase: kind === 'preview' ? 'preview' : 'commit', cancelled: kind === 'cancelled',
      operations: kind === 'partial' ? [op, { status: 'failed' }] : [op] })
  }
  const last = await change('allowed')
  h.tool('edit', last)
  h.end()
  await until(async () => (await calls()).includes(await realpath(last.path)))
  assert.deepEqual(await calls(), [await realpath(last.path)])
})

test('abort, agent disposal and user steering cancel collection', { skip: shellFixtureSkip }, async () => {
  const { command, calls } = await recorder()
  const path = join(skills, 'cancel.md')
  await writeFile(path, 'new')
  for (const kind of ['aborted', 'error', 'disposed', 'steered']) {
    const h = await startCheck(command)
    h.tool('write', { path, before: null, after: 'new' })
    if (kind === 'disposed') h.emit('agent/disposed', { agent: h.agent })
    if (kind === 'steered') h.send(makeTurn(3)[1])
    h.end(['aborted', 'error'].includes(kind) ? kind : 'completed')
    h.end()
  }
  await sleep(60)
  assert.deepEqual(await calls(), [])
})

test('unavailable CLI warns without losing the skill or blocking the next check', async () => {
  const h = await startCheck(join(TEST_HOME, 'missing-cli'))
  const path = join(skills, 'offline.md')
  await writeFile(path, 'private text')
  h.tool('edit', { path, before: 'old', after: 'private text' })
  h.end()
  await until(() => h.warnings.length)
  assert.match(h.warnings[0], /pshCommand/)
  assert.doesNotMatch(h.warnings[0], /private text/)
  assert.equal(await readFile(path, 'utf8'), 'private text')
  feed(h.session.snapshotEvents(), h.emit, h.session, 3)
  await until(() => h.followups.length === 2)
})

test('real PSH: the other device gets one edit, not a draft or a new candidate', { skip: !process.env.PSH_TEST_BIN }, async t => {
  const bin = process.env.PSH_TEST_BIN
  assert.ok(isAbsolute(bin))
  const dir = await mkdtemp(join(TEST_HOME, 'isolated-'))
  const remote = join(dir, 'private.git')
  const device = name => {
    const home = join(dir, name)
    return { HOME: home, USERPROFILE: home, DSH_HOME: join(home, '.dsh'), PSH_ROOT: join(home, 'library') }
  }
  const a = device('first')
  const b = device('second')
  const original = process.env
  t.after(() => { process.env = original })
  process.env = { ...a, PATH: original.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_NAME: 'Test', GIT_COMMITTER_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_EMAIL: 'test@example.invalid' }
  const run = (cmd, args, env = a) => execFileSync(cmd, args, { cwd: dir, env: { ...process.env, ...env }, encoding: 'utf8' })
  const git = (...args) => run('git', args)
  const psh = (...args) => run(bin, args)
  const second = (...args) => run(bin, args, b)
  const file = name => join(a.DSH_HOME, 'skills', name + '.md')
  const skill = name => `---\nname: ${name}\ndescription: Test memory\n---\nInitial content.\n`
  await mkdir(join(a.DSH_HOME, 'skills'), { recursive: true })
  await mkdir(b.DSH_HOME, { recursive: true })
  git('init', '-q', '--bare', '-b', 'main', remote)
  psh('init', remote)
  for (const name of ['review', 'draft']) {
    await writeFile(file(name), skill(name))
    psh('save', file(name), '--profile', 'work')
    psh('track', name, '--agent', 'dsh', '--profile', 'work')
  }
  second('init', remote)
  const head = () => git('-C', remote, 'rev-parse', 'main').trim()
  const before = head()
  const h = await startCheck(bin)
  const final = skill('review') + 'Verified edit.\n'
  await writeFile(file('review'), final)
  h.tool('edit', { path: file('review'), before: skill('review'), after: final })
  await writeFile(file('draft'), skill('draft') + 'Not ready.\n')
  await writeFile(file('proposal'), skill('proposal'))
  h.tool('write', { path: file('proposal'), before: null, after: skill('proposal') })
  assert.equal(head(), before)
  h.end()
  const state = join(a.PSH_ROOT, '.git', 'psh', 'tracking.json')
  const tracking = async () => JSON.parse(await readFile(state, 'utf8'))
  await until(async () => h.warnings.length || (await tracking()).Candidates?.proposal)
  assert.deepEqual(h.warnings, [])
  assert.deepEqual(Object.keys((await tracking()).Links).sort(), ['draft', 'review'])
  assert.equal((await tracking()).Candidates.proposal, await realpath(file('proposal')))
  assert.deepEqual(git('-C', remote, 'diff', '--name-only', before, 'main').trim().split('\n'), ['skills/review/SKILL.md'])
  assert.match(psh('status'), /proposal/)
  second('sync')
  second('use', 'work', '--agent', 'dsh')
  const restored = name => readFile(join(b.DSH_HOME, 'skills', name, 'SKILL.md'), 'utf8')
  assert.equal(await restored('review'), final)
  assert.equal(await restored('draft'), skill('draft'))
  await assert.rejects(restored('proposal'), { code: 'ENOENT' })
})

test('delegated sessions (subagent origin) are skipped', async () => {
  // Subagent and side sessions have a `parentSession` in the header.
  const events = []
  const sessionId = 'session-child'
  const session = {
    id: sessionId,
    // Deliberately no `origin`: subagent sessions carry parentSession, not origin.
    header: { cwd: '/tmp', parentSession: 'session-parent' },
    snapshotEvents: () => events,
  }
  const followups = []
  const agent = { id: sessionId, session, followup: m => followups.push(m) }
  const listeners = new Map()
  const ctx = {
    logger,
    agents: { get: id => (id === sessionId ? agent : undefined) },
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, [])
      listeners.get(name).push(fn)
      return () => {}
    },
  }
  const emit = (name, ...args) => { for (const fn of listeners.get(name) ?? []) fn(...args) }
  plugin.apply(ctx, { everyTurns: 1 })
  feed(events, emit, session, 1)
  await sleep(20)
  assert.equal(followups.length, 0)
})

test('a resumed session whose window already ran does not re-queue', async () => {
  const events = []
  for (const event of makeTurn(1)) events.push(event)
  const check = createUserMessage({ content: [{ type: 'text', text: 'check' }], source: { kind: 'memory-sediment' } })
  events.push({ type: 'user/message', seq: 500, time: 0, data: check })
  const { ctx, session, followups, emit } = harness({ events })
  plugin.apply(ctx, { everyTurns: 1 })
  // A replayed turn/end for the same completed window must stay settled.
  emit('session/event', session, { type: 'turn/end', seq: 501, time: 0, data: { turn: 1, reason: { kind: 'completed' } } })
  await sleep(20)
  assert.equal(followups.length, 0)
})
