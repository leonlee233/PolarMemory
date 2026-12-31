import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, mkdir, realpath, rm, symlink } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handle } from '../adapters/hooks.js'
import { loadState } from '../adapters/store.js'
import { digest } from '../core/policy.js'

const project = '/tmp/test-project'
const base = { session_id: 'thread-1', cwd: project }
const at = (name, extra = {}) => ({ ...base, hook_event_name: name, ...extra })
const opts = home => ({ home, platform: 'linux', config: {} })

test('both hosts count the same real user turns, skip continuations and independent scopes', async t => {
  const home = await mkdtemp(join(tmpdir(), 'polar-hooks-')); t.after(() => rm(home, { recursive: true, force: true }))
  const o = { ...opts(home), config: { everyTurns: 2 } }
  await handle(at('UserPromptSubmit', { prompt: 'synthetic first' }), 'codex', o)
  assert.equal(await handle(at('Stop'), 'codex', o), null)
  await handle(at('UserPromptSubmit', { prompt: 'synthetic second' }), 'codex', o)
  assert.equal(await handle(at('Stop'), 'claude', o), null)
  await handle(at('UserPromptSubmit', { prompt: 'synthetic third' }), 'codex', o)
  const stop = await handle(at('Stop'), 'codex', o)
  assert.equal(stop.decision, 'block')
  assert.match(stop.reason, /2 轮/)
  assert.match(stop.reason, /不要向用户长篇解释/)
  assert.equal(await handle(at('UserPromptSubmit', { prompt: 'system continuation' }), 'claude', o), null)
  assert.equal(await handle(at('Stop', { stop_hook_active: true }), 'claude', o), null)
  assert.equal(await handle(at('Stop'), 'claude', o), null)
  await handle(at('UserPromptSubmit', { prompt: 'other dir' }), 'claude', { ...o })
  assert.equal(await handle(at('Stop', { cwd: '/tmp/second' }), 'claude', o), null)
})

test('only completed observed tools count and either threshold can trigger', async t => {
  const home = await mkdtemp(join(tmpdir(), 'polar-hooks-')); t.after(() => rm(home, { recursive: true, force: true }))
  const o = { ...opts(home), config: { everyTurns: 9, toolCallThreshold: 2 } }
  await handle(at('UserPromptSubmit'), 'codex', o)
  await handle(at('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'echo synthetic' } }), 'codex', o)
  assert.equal(await handle(at('Stop'), 'codex', o), null)
  await handle(at('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'echo synthetic' }, is_error: true }), 'codex', o)
  assert.equal(await handle(at('Stop'), 'codex', o), null)
  await handle(at('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'echo synthetic' } }), 'codex', o)
  assert.match((await handle(at('Stop'), 'codex', o)).reason, /累计工具调用 2 次/)
  assert.equal(await handle(at('PostToolUse', { tool_name: 'Bash', tool_input: {} }), 'codex', o), null)
  assert.equal(await handle(at('Stop', { stop_hook_active: true }), 'codex', o), null)
  const db = await loadState(join(home, '.local/share/polar-memory'))
  assert.deepEqual(Object.values(db.scopes)[0].tools, 0)
})

test('hung or interrupted memory pass cannot permanently block Stop', async t => {
  const home = await mkdtemp(join(tmpdir(), 'polar-hooks-')); t.after(() => rm(home, { recursive: true, force: true }))
  const o = { ...opts(home), config: { everyTurns: 1 } }
  await handle(at('UserPromptSubmit'), 'claude', o)
  assert.equal((await handle(at('Stop'), 'claude', o)).decision, 'block')
  assert.equal(await handle(at('Stop', { stop_hook_active: true }), 'claude', o), null)
  assert.equal(await handle(at('Stop'), 'claude', o), null)
  await handle(at('UserPromptSubmit'), 'claude', o)
  assert.equal((await handle(at('Stop'), 'claude', o)).decision, 'block')
  assert.equal(await handle(at('Stop'), 'claude', o), null)
  assert.equal(await handle(at('Stop', { stop_hook_active: true }), 'claude', o), null)
})

test('corrupt state fails closed and never clears counters', async t => {
  const home = await mkdtemp(join(tmpdir(), 'polar-hooks-')); t.after(() => rm(home, { recursive: true, force: true }))
  const state = join(home, '.local/share/polar-memory'); await mkdir(state, { recursive: true })
  await writeFile(join(state, 'hook-state.json'), '{"version":1,"scopes":{"fake"')
  await assert.rejects(handle(at('Stop'), 'codex', opts(home)))
  assert.equal(await readFile(join(state, 'hook-state.json'), 'utf8'), '{"version":1,"scopes":{"fake"')
})

test('state symlink fails safe without modifying target and invalid threshold is rejected', async t => {
  const home = await mkdtemp(join(tmpdir(), 'polar-hooks-')); t.after(() => rm(home, { recursive: true, force: true }))
  const o = { ...opts(home), config: { everyTurns: 1 } }
  await handle(at('UserPromptSubmit'), 'claude', o)
  await handle(at('Stop'), 'claude', o)
  await assert.rejects(handle(at('PostToolUse'), 'claude', { ...o, config: { everyTurns: 0 } }))
  const linkedHome = await mkdtemp(join(tmpdir(), 'polar-linked-'))
  const state = join(linkedHome, '.local/share'); await mkdir(state, { recursive: true })
  await mkdir(join(home, '.target'))
  await symlink(join(home, '.target'), state + '/polar-memory')
  t.after(() => rm(linkedHome, { recursive: true, force: true }))
  await assert.rejects(handle(at('Stop'), 'claude', { ...o, home: linkedHome }))
})

test('unknown tools are counted without creating a file notification', async t => {
  const home = await mkdtemp(join(tmpdir(), 'polar-hooks-')); t.after(() => rm(home, { recursive: true, force: true }))
  const o = opts(home)
  await handle(at('UserPromptSubmit'), 'codex', o)
  await handle(at('PostToolUse', { tool_name: 'apply_patch', tool_input: { patch: 'not used by notification logic' } }), 'codex', o)
  await handle(at('Stop'), 'codex', o); await handle(at('Stop', { stop_hook_active: true }), 'codex', o)
  assert.equal(await handle(at('SubagentStop', { agent_id: 'a' }), 'claude', o), null)
  assert.equal(await handle(at('UserPromptSubmit'), 'claude', { ...o, config: { everyTurns: 101 } }).catch(e => e.message), 'Invalid memory thresholds')
})

test('boundary events do not clear counters before a verified continuation', async t => {
  const home = await mkdtemp(join(tmpdir(), 'polar-hooks-')); t.after(() => rm(home, { recursive: true, force: true }))
  const o = { ...opts(home), config: { everyTurns: 1 } }
  await handle(at('UserPromptSubmit'), 'claude', o); await handle(at('Stop'), 'claude', o)
  assert.equal(await handle(at('SessionEnd'), 'claude', o), null)
  assert.equal(await handle(at('Stop', { stop_hook_active: true }), 'claude', o), null)
  await handle(at('SessionEnd'), 'claude', o)
  assert.equal(await handle(at('Stop'), 'claude', o), null)
  await handle(at('UserPromptSubmit'), 'claude', o)
  assert.equal((await handle(at('SessionStart', { source: 'compact' }), 'claude', o)), null)
  assert.equal((await handle(at('Stop'), 'claude', o)).decision, 'block')
  assert.equal(await handle(at('Stop', { stop_hook_active: true }), 'claude', o), null)
  await handle(at('SessionStart', { source: 'startup' }), 'claude', o)
  await handle(at('SessionEnd'), 'claude', o)
  assert.equal(await handle(at('Stop'), 'claude', o), null)
})

test('malformed Stop markers are refused before changing stored counters', async t => {
  const home = await mkdtemp(join(tmpdir(), 'polar-hooks-')); t.after(() => rm(home, { recursive: true, force: true }))
  const o = { ...opts(home), config: { everyTurns: 1 } }
  await handle(at('UserPromptSubmit'), 'codex', o)
  const before = await readFile(join(home, '.local/share/polar-memory/hook-state.json'), 'utf8')
  for (const [event, host] of [['Stop', 'codex'], ['Stop', 'claude'], ['UnknownEvent', 'claude']]) {
    await assert.rejects(handle(at(event, { stop_hook_active: 'true' }), host, o))
    assert.equal(await readFile(join(home, '.local/share/polar-memory/hook-state.json'), 'utf8'), before)
  }
  assert.equal((await handle(at('Stop'), 'codex', o)).decision, 'block')
})

test('a late Stop after the memory pass and an interrupted independent prompt do not loop', async t => {
  const home = await mkdtemp(join(tmpdir(), 'polar-hooks-')); t.after(() => rm(home, { recursive: true, force: true }))
  const o = { ...opts(home), config: { everyTurns: 1 } }
  await handle(at('UserPromptSubmit'), 'codex', o)
  assert.equal((await handle(at('Stop'), 'codex', o)).decision, 'block')
  assert.equal(await handle(at('UserPromptSubmit'), 'codex', o), null)
  assert.equal(await handle(at('Stop'), 'codex', o), null)
  await handle(at('Stop', { stop_hook_active: true }), 'codex', o)
  await handle(at('UserPromptSubmit'), 'codex', o)
  assert.equal((await handle(at('Stop'), 'codex', o)).decision, 'block')
  const entry = fileURLToPath(new URL('../adapters/hooks.js', import.meta.url))
  const call = (name, extra = {}) => spawnSync(process.execPath, [entry, 'codex'], {
    input: JSON.stringify({ ...base, ...extra, hook_event_name: name }), encoding: 'utf8',
    // The CLI reads USERPROFILE on Windows; never fall back to the real profile.
    env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH },
  })
  assert.equal(call('Stop', { stop_hook_active: true }).stdout, '')
  const after = JSON.parse(await readFile(join(home, '.local/share/polar-memory/hook-state.json'), 'utf8'))
  assert.deepEqual(Object.values(after.scopes), [{ turns: 0, tools: 0, seen: 0, pending: false, request: null, writes: [] }])
  for (let i = 0; i < 4; i++) {
    call('UserPromptSubmit'); assert.equal(call('Stop').stdout, '')
  }
  call('UserPromptSubmit'); assert.equal(JSON.parse(call('Stop').stdout).decision, 'block')
  assert.equal(call('Stop', { stop_hook_active: true }).stdout, '')
})

test('a confirmed pass notifies PSH once per host-reported skill write, and only when enabled', async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'polar-hooks-')))
  t.after(() => rm(home, { recursive: true, force: true }))
  const calls = []
  const notify = async (...args) => { calls.push(args) }
  const file = join(home, '.agents', 'skills', 'lesson.md')
  await mkdir(join(home, '.agents', 'skills'), { recursive: true })
  await writeFile(file, 'first')
  const o = { home, platform: process.platform, config: { everyTurns: 1, notifyPsh: true, pshCommand: '/trusted/psh' }, notify }
  await handle(at('UserPromptSubmit'), 'codex', o)
  assert.equal((await handle(at('Stop'), 'codex', o)).decision, 'block')
  // Reads, shell commands, paths outside the skills root and failed writes are not evidence.
  await handle(at('PostToolUse', { tool_name: 'Read', tool_input: { file_path: file } }), 'codex', o)
  await handle(at('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'echo synthetic' } }), 'codex', o)
  await handle(at('PostToolUse', { tool_name: 'Write', tool_input: { file_path: join(home, 'outside.md') } }), 'codex', o)
  await handle(at('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: file }, tool_response: { isError: true } }), 'codex', o)
  assert.deepEqual(calls, [], 'nothing is notified before the pass is confirmed')
  await writeFile(file, 'second')
  await handle(at('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: file } }), 'codex', o)
  await handle(at('Stop', { stop_hook_active: true }), 'codex', o)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].slice(0, 3), ['/trusted/psh', file, digest('second')])
  assert.equal(calls[0][3].detached, true)
  assert.equal(calls[0][3].home, join(home, '.agents'))
  // Default configuration never notifies.
  const other = join(home, '.claude', 'skills', 'lesson.md')
  await mkdir(join(home, '.claude', 'skills'), { recursive: true })
  await writeFile(other, 'first')
  const off = { home, platform: process.platform, config: { everyTurns: 1 }, notify }
  await handle(at('UserPromptSubmit', { cwd: '/tmp/other' }), 'claude', off)
  assert.equal((await handle(at('Stop', { cwd: '/tmp/other' }), 'claude', off)).decision, 'block')
  await handle(at('PostToolUse', { cwd: '/tmp/other', tool_name: 'Write', tool_input: { file_path: other } }), 'claude', off)
  await handle(at('Stop', { cwd: '/tmp/other', stop_hook_active: true }), 'claude', off)
  assert.equal(calls.length, 1)
})
