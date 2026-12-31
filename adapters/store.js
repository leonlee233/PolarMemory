/** Local counters only: no conversation text, prompts or timestamps; only skill paths and hashes of one requested pass. */

import { createHash, randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { homedir } from 'node:os'

export const FILE = 'hook-state.json'
export const scopeKey = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)

const fresh = () => ({ version: 1, scopes: {} })
const empty = () => ({ turns: 0, tools: 0, seen: 0, pending: false, request: null, before: {} })
const isCount = value => Number.isSafeInteger(value) && value >= 0
const isPath = value => typeof value === 'string' && value.length <= 4096 && isAbsolute(value)
const isId = value => typeof value === 'string' && /^[A-Za-z0-9._-]{1,180}$/.test(value) && !/^(\.|\.\.)$/.test(value)

function validate(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.version !== 1 || !data.scopes || typeof data.scopes !== 'object' || Array.isArray(data.scopes) || Object.keys(data).some(k => !['version', 'scopes'].includes(k))) throw new Error('Invalid PolarMemory state')
  for (const [key, s] of Object.entries(data.scopes)) {
    // A previous revision stored a writes list; the snapshot replaced it.
    if (s && typeof s === 'object' && !Array.isArray(s) && 'writes' in s) delete s.writes
    if (!/^[a-f0-9]{32}$/.test(key) || !s || typeof s !== 'object' || Array.isArray(s) || Object.keys(s).some(k => !['turns', 'tools', 'seen', 'pending', 'request', 'before'].includes(k)) || !isCount(s.turns) || s.turns > 100000 || !isCount(s.tools) || s.tools > 100000 || !isCount(s.seen) || s.seen > 10000 || typeof s.pending !== 'boolean' || (s.request !== null && typeof s.request !== 'string')) throw new Error('Invalid PolarMemory counter')
    // State written before notifications existed has no snapshot.
    const before = s.before ?? {}
    if (!before || typeof before !== 'object' || Array.isArray(before) || Object.keys(before).length > 64 || Object.entries(before).some(([p, hash]) => !isPath(p) || !/^[a-f0-9]{64}$/.test(hash))) throw new Error('Invalid PolarMemory counter')
    s.before = before
  }
  return data
}

const normalized = (p, platform) => {
  const full = resolve(p)
  return platform === 'darwin' ? full.replace(/^\/(var|tmp)\//, '/private/$1/') : full
}
async function safeDir(path, created, platform) {
  const full = normalized(path, platform)
  try { await lstat(full) } catch (e) { if (e.code !== 'ENOENT' || !created) throw e; await mkdir(full, {mode: 0o700, recursive: true}); return }
  const info = await lstat(full)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('State directory is not a private regular directory')
  // Temporary roots can legitimately resolve to another directory. Reject
  // symlink state directories themselves; persistent HOME aliases need review.
}

export async function loadState(home, platform = process.platform) {
  home = normalized(home, platform)
  await safeDir(home, true, platform)
  let text
  try {
    const stateFile = join(home, FILE)
    const st = await lstat(stateFile)
    if (!st.isFile() || st.size > 2_000_000) throw new Error('Invalid PolarMemory state file')
    text = await readFile(stateFile, 'utf8')
  } catch (e) { if (e.code === 'ENOENT') return fresh(); throw e }
  return validate(JSON.parse(text))
}

/** A new check starts while an earlier Stop is pending, aborts or has not closed. */
export async function saveState(home, data, platform = process.platform) {
  home = normalized(home, platform)
  validate(data)
  await safeDir(home, true, platform)
  const temp = join(home, `.state-${randomUUID()}.tmp`)
  const file = await open(temp, 'wx', 0o600)
  try { await file.writeFile(JSON.stringify(data)); await file.sync(); await chmod(temp, 0o600) } finally { await file.close() }
  try { await rename(temp, join(home, FILE)) } catch (e) { await unlink(temp).catch(() => {}); throw e }
}

export async function locked(home, operation, platform = process.platform) {
  home = normalized(home, platform)
  await safeDir(home, true, platform)
  const path = join(home, 'hook.lock')
  const deadline = Date.now() + 2500
  for (;;) {
    let fd
    try { fd = await open(path, 'wx', 0o600) } catch (e) { if (e.code !== 'EEXIST' || Date.now() >= deadline) throw new Error('PolarMemory state is busy'); await new Promise(r => setTimeout(r, 25)); continue }
    try {
      await fd.writeFile(JSON.stringify({ pid: process.pid }))
      await fd.close()
      return await operation()
    } finally { await fd.close().catch(() => {}); await unlink(path).catch(() => {}) }
  }
}
export { empty, isId }
