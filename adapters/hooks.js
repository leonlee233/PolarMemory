#!/usr/bin/env node
/** PolarMemory hooks: a single library per event, with host-specific input names. */
import { readFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import { digest, memoryPath, prompt } from '../core/policy.js'
import { notifyPsh } from '../core/psh.js'
import { scopeKey, loadState, saveState, locked, empty } from './store.js'

const MAX_INPUT = 2_000_000
const WRITE_TOOLS = new Set(['write', 'edit', 'multiedit', 'notebookedit'])
const thresholds = config => ({
  everyTurns: config.everyTurns ?? 5,
  toolCallThreshold: config.toolCallThreshold ?? 20,
})
const log = (message, error) => process.stderr.write(`PolarMemory: ${message}${error ? `; check hook setup or retry later` : ''}\n`)
const hostOf = (input, host) => !host || !['codex', 'claude'].includes(host) ? new Error('Use codex or claude adapter') : null
/** Only a successful write-tool path the host reports, resolved under this host's skills root. */
const writtenSkill = (event, root, platform) => {
  const name = typeof event.tool_name === 'string' ? event.tool_name.toLowerCase() : ''
  const path = event.tool_input?.file_path ?? event.tool_input?.filePath
  return WRITE_TOOLS.has(name) && typeof path === 'string' ? memoryPath(root, path, platform) : null
}
/** PSH re-reads the file and pins these bytes; a later edit makes it refuse. */
async function notifyWritten(notify, command, path, options) {
  try { await notify(command, path, digest(await readFile(path)), { ...options, detached: true }) }
  catch (error) { log('PSH notification failed', error) }
}
const dispatch = event => {
  const name = event?.hook_event_name ?? event?.hookEventName
  if (Object.hasOwn({Stop:'Stop', UserPromptSubmit:'Prompt', PostToolUse:'Tool', SessionStart:'Lifecycle', SessionEnd:'Lifecycle'}, name)) {
    return ({Stop:'Stop', UserPromptSubmit:'Prompt', PostToolUse:'Tool', SessionStart:'Lifecycle', SessionEnd:'Lifecycle'})[name]
  }
  return 'Unknown'
}

/** JSON-only response is emitted only for a requested pass; ordinary Stop is silent. */
async function handle(event, host, { home, platform = process.platform, config = {}, env = process.env, notify = notifyPsh } = {}) {
  const badHost = hostOf(event, host)
  if (badHost) throw badHost
  if (event && typeof event === 'object' && Object.hasOwn(event, 'stop_hook_active') && typeof event.stop_hook_active !== 'boolean') throw new Error('Invalid stop continuation marker')
  if (event && typeof event === 'object' && Object.hasOwn(event, 'stopHookActive') && typeof event.stopHookActive !== 'boolean') throw new Error('Invalid stop continuation marker')
  const cfg = thresholds(config)
  if (!Number.isInteger(cfg.everyTurns) || cfg.everyTurns < 1 || cfg.everyTurns > 100 || !Number.isInteger(cfg.toolCallThreshold) || cfg.toolCallThreshold < 0 || cfg.toolCallThreshold > 10000) throw new Error('Invalid memory thresholds')
  if (!event || typeof event !== 'object' || Array.isArray(event) || !event.session_id && !event.sessionId) throw new Error('Missing hook session ID')
  const id = event.session_id ?? event.sessionId
  if (typeof id !== 'string' || /[\u0000-\u001f/\\]/.test(id) || id.length > 180) throw new Error('Invalid hook session ID')
  const cwd = event.cwd ?? home
  if (!isAbsolute(cwd)) throw new Error('Hook working directory is not absolute')
  const subagent = event.agent_id ?? event.agentId ?? event.parent_session_id
  if (subagent) return null // Catch-all task/subagent stops do not sediment. No file counts for delegated sessions.
  const stateHome = join(home, '.local', 'share', 'polar-memory')
  const root = join(home, host === 'codex' ? '.agents' : '.claude')
  const notifyEnabled = config.notifyPsh === true
  const key = scopeKey(host, id, cwd)
  const kind = dispatch(event)
  return locked(stateHome, async () => {
    // Apply before an observation, not only inside the lock which can mean
    // a state-recording path was reused, not that a tool succeeded.
    const db = await loadState(stateHome, platform)
    let s = db.scopes[key]
    const request = event.turn_id != null ? String(event.turn_id) : event.turnId != null ? String(event.turnId) : null
    const triggeredPass = Boolean(s?.pending && (event.stop_hook_active || event.stopHookActive) && (s.request === null || s.request === request))
    if (kind === 'Prompt') {
      if (s?.pending) return null
      if (!s) s = db.scopes[key] = empty()
      s.turns += 1
      await saveState(stateHome, db)
      return null
    }
    if (kind === 'Tool') {
      // Only count completed tool events belonging to a window opened by a real prompt.
      if (s && !event.is_error && !event.isError && !event.tool_response?.isError && !event.tool_result?.is_error) {
        if (s.seen < 10000) { s.seen += 1; s.tools += 1 }
        const written = s.pending ? writtenSkill(event, root, platform) : null
        if (written && !s.writes.includes(written) && s.writes.length < 32) s.writes.push(written)
        db.scopes[key] = s
        await saveState(stateHome, db)
      }
      return null
    }
    if (kind === 'Lifecycle') {
      // Session start/end are boundary signals, not proof of execution.
      // Retain counts until an explicit continuation close can clear them.
      return null
    }
    if (kind !== 'Stop') return null
    if (triggeredPass) {
      if (!s?.pending) return null
      // A confirmed same-turn continuation closes the requested window.
      const writes = notifyEnabled ? s.writes : []
      db.scopes[key] = empty()
      await saveState(stateHome, db)
      for (const path of writes) await notifyWritten(notify, config.pshCommand ?? 'psh', path, { home: root, platform, env })
      return null
    }
    if (!s || !(s.turns > 0 || s.tools > 0) || (s.pending && s.request !== request)) return null
    if (s.pending) {
      // An unmatched Stop cannot open a second check or block forever.
      s.pending = false
      s.writes = []
      await saveState(stateHome, db)
      return null
    }
    const byTurns = s.turns >= cfg.everyTurns
    const byTools = cfg.toolCallThreshold > 0 && s.tools >= cfg.toolCallThreshold
    if (!byTurns && !byTools) {
      await saveState(stateHome, db)
      return null
    }
    const reasons = []
    if (byTurns) reasons.push(`每 ${cfg.everyTurns} 轮检查一次`)
    if (byTools) reasons.push(`累计工具调用 ${s.tools} 次（阈值 ${cfg.toolCallThreshold}）`)
    const trigger = reasons.join('；')
    const note = '仅依据当前会话可见的上下文；不要扫描其他会话、全量历史或另存对话副本。'
    const text = prompt({turn: Math.max(1, s.turns), trigger, skills: join(root, 'skills'), transcriptNote: note, notifyPsh: notifyEnabled})
    s.turns = 0
    s.tools = 0
    s.pending = true
    s.request = request
    s.seen = 1 // Reserve one observation for the requested pass. Actual echoed stops don't increment.
    await saveState(stateHome, db)
    return { decision: 'block', reason: text }
  }, platform)
}

async function main() {
  const host = process.argv[2]
  let event
  try {
    const chunks = []
    let length = 0
    for await (const chunk of process.stdin) {
      const bytes = Buffer.from(chunk)
      length += bytes.length
      if (length > MAX_INPUT) throw new Error('Hook input too large')
      chunks.push(bytes)
    }
    event = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch { log('Invalid hook input'); process.exitCode = 2; return }
  try {
    const config = { notifyPsh: process.env.POLAR_MEMORY_NOTIFY_PSH === '1', pshCommand: process.env.POLAR_MEMORY_PSH_COMMAND || 'psh' }
    const home = resolve((process.platform === 'win32' ? process.env.USERPROFILE : process.env.HOME) ?? homedir())
    const result = await handle(event, host, {home, platform: process.platform, config})
    // For events that only collect counts, silence avoids an unintended chain of passes.
    if (result) process.stdout.write(JSON.stringify(result) + '\n')
  } catch (error) { log('Memory hook could not run', error); process.exitCode = 1 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main()
}
export { handle, thresholds, dispatch }
