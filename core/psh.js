/** Notify an already configured PSH link; validate the binary and bytes before invoking PSH. */
import { lstat, open, realpath } from 'node:fs/promises'
import { constants } from 'node:fs'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { homeDir, inspectPsh, memoryPath, localPath } from './policy.js'

export async function notifyPsh(command, path, expected, {
  home = homeDir(), platform = process.platform, env = process.env,
  spawnImpl = spawn, timeoutMs = 120000, detached = false,
} = {}) {
  if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected) || !timeoutMs || timeoutMs <= 0 ||
      await memoryPath(home, path, platform) !== localPath(path, platform)) return false
  let binary
  try {
    binary = await inspectPsh(command, env, platform)
    if (!binary) return false
    if (platform === process.platform && await realpath(binary) !== binary) return false
    if (await realpath(path) !== path) return false
    const st = await lstat(path)
    if (!st.isFile() || st.isSymbolicLink()) return false
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    try {
      const hash = createHash('sha256')
      for await (const bytes of file.createReadStream({ autoClose: false })) hash.update(bytes)
      if (hash.digest('hex') !== expected) return false
    } finally { await file.close() }
  } catch { return false }
  const childEnv = { ...env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never',
    SSH_ASKPASS_REQUIRE: 'never', PSH_NOTIFY_SHA256: expected }
  delete childEnv.GIT_ASKPASS
  delete childEnv.SSH_ASKPASS
  await new Promise((done, fail) => {
    let finished = false
    let timer
    const settle = (error) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      if (error) fail(error)
      else done()
    }
    let child
    try { child = spawnImpl(binary, ['notify', path], { stdio: 'ignore', env: childEnv, windowsHide: true, detached }) }
    catch (error) { settle(error); return }
    if (detached && child?.once) {
      // A host hook must answer before its own timeout: hand the verified bytes
      // to PSH and let it finish in the background. Its result is not observed.
      child.once('error', settle)
      child.once('spawn', () => { child.unref?.(); settle() })
      return
    }
    if (child?.once) {
      child.once('error', settle)
      child.once('close', code => code === 0 ? settle() : settle(new Error('PSH notify failed')))
    } else if (child != null) settle(new Error('Invalid PSH child process'))
    else return // an injected test double may have handled the call synchronously
    timer = setTimeout(() => {
      try { child?.kill?.() } catch {}
      settle(new Error('PSH notification timed out'))
    }, timeoutMs)
    timer.unref?.()
  })
  return true
}

/** Preserve order for writers that share a PSH checkout lock. Failures never roll back local memory. */
export function serialNotifications({ logger, command, notify = notifyPsh, warn = false } = {}) {
  let queue = Promise.resolve()
  return function enqueue(path, expected) {
    queue = queue.then(async () => {
      try {
        const sent = await notify(command, path, expected)
        if (sent === false && warn) logger?.warn?.('PolarMemory: PSH notification skipped; check pshCommand and the skill path.')
      } catch {
        const hint = warn ? 'check psh status and retry notify' : 'check the skill path and PSH status, then retry safely'
        logger?.warn?.(`PolarMemory: PSH notification failed; ${hint}. Local memory was not rolled back.`)
      }
    })
    return queue
  }
}
