import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, mkdir, rm, symlink } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handle } from '../adapters/hooks.js'
import { loadState } from '../adapters/store.js'

const project = '/tmp/test-project'
const base = { session_id: 'thread-1', cwd: project }
const at = (name, extra = {}) => ({ ...base, hook_event_name: name, ...extra })
const opts = home => ({ home, platform: 'linux', config: {} })

test('both hosts count the same real user turns, skip continuations and independent scopes', async t => {
  const home = await mkdtemp(join(tmpdir(), 'polar-hooks-')); t.after(() => rm(home, { recursive: true, force: true }))
  const o = { ...opts(home), config: { everyTurns: 2 } }
  await handle(at('UserPromptSubmit', { prompt: 'synthetic first' }), 'codex', o)
  assert.equal(await handle(at('Stop'), 'codex', o), null)
  await handle(at('UserPromptSubmit', { prompt: 'synthetic second' }), 'claude', o)
  assert.equal(await handle(at('Stop'), 'claude', o), null)
  await handle(at('UserPromptSubmit', { prompt: 'synthetic third' }), 'claude', o)
  const stop = await handle(at('Stop'), 'claude', o)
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
