import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, symlink, writeFile, chmod, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { buildPrompt, prompt, memoryPath, isDue, thresholds, homeDir, inspectPsh, localPath } from '../core/policy.js'
import { notifyPsh, serialNotifications } from '../core/psh.js'
import { digest } from '../core/policy.js'

test('threshold validation, both triggers, and explicit checked prompt', () => {
  assert.equal(isDue({ turns: 2, toolCalls: 0 }, { everyTurns: 5, toolCallThreshold: 20 }).due, false)
  assert.deepEqual(isDue({ turns: 2, toolCalls: 20 }, { everyTurns: 5, toolCallThreshold: 20 }), { due: true, trigger: '累计工具调用 20 次（阈值 20）' })
  assert.equal(isDue({ turns: 2, toolCalls: 999 }, { everyTurns: 5, toolCallThreshold: 0 }).due, false)
  for (const value of [{ everyTurns: 0 }, { toolCallThreshold: -1 }, { toolCallThreshold: 1.5 }, { everyTurns: 101 }]) {
    assert.throws(() => thresholds(value))
  }
  const text = buildPrompt({ turn: 4, trigger: 'manual', skills: '/skills', memoryNote: '仅看当前上下文', pshNote: '检查摘要' })
  assert.match(text, /4 轮.*manual/s); assert.match(text, /\/skills/); assert.match(text, /仅看当前上下文/); assert.match(text, /检查摘要/)
  assert.doesNotMatch(text, /\{\{[^}]+\}\}/); assert.match(prompt({ turn: 1, trigger: 'x', skills: '/skills' }), /不要向用户长篇解释/)
})

test('clean user paths, home selection and Windows rejection without filesystem access', () => {
  assert.equal(memoryPath('/u', '/u/skills/a.md'), '/u/skills/a.md')
  assert.equal(memoryPath('/u', '/u/skills/a/SKILL.md'), '/u/skills/a/SKILL.md')
  for (const path of ['/u/skills/a.md/x', '/u/skills/../secret.md', '/u/skills/.bad.md', '/u/skills/' + 'a'.repeat(65) + '.md', 'skills/a.md']) {
    assert.equal(memoryPath('/u', path), null)
  }
  assert.equal(memoryPath('C:\\Users\\Demo', 'C:\\Users\\Demo\\skills\\note.md', 'win32'), 'C:\\Users\\Demo\\skills\\note.md')
  assert.equal(memoryPath('C:\\Users\\Demo', 'C:\\Users\\Demo\\skills\\note.md\\x', 'win32'), null)
  assert.equal(homeDir({ DSH_HOME: '/tmp/home' }, 'linux'), '/tmp/home')
  assert.equal(localPath('/tmp/foo', 'darwin'), '/private/tmp/foo')
})

test('discovery does not run scripts in an untrusted PATH or cwd', { skip: process.platform === 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'polar-discovery-'))
  try {
    const untrusted = join(root, 'untrusted'), bin = join(root, 'bin')
    await mkdir(untrusted); await mkdir(bin)
    const fake = join(untrusted, 'psh'); const logged = join(root, 'ran'); const actual = join(bin, 'psh')
    const script = `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(logged)},'ran')\n`
    await writeFile(fake, script, { mode: 0o755 }); await writeFile(actual, script, { mode: 0o755 })
    const env = { PATH: untrusted, PSH_TRUSTED_DIRS: bin }
    assert.equal(await inspectPsh('psh', env), actual); assert.equal(await inspectPsh('../../psh', env), null)
    assert.equal(await inspectPsh('./psh', env), null); assert.equal(await inspectPsh('nonexistent', env), null)
    assert.equal(await inspectPsh(fake), fake, 'explicit absolute executable is allowed')
    assert.equal(await inspectPsh(actual, env), actual)
    await assert.rejects(readFile(logged), { code: 'ENOENT' })
    const data = join(root, 'skills'); await mkdir(data)
    const link = join(data, 'link.md'), target = join(root, 'target.md')
    await writeFile(target, 'unchanged'); await symlink(target, link)
    assert.equal(await notifyPsh(actual, link, digest('unchanged'), { home: root, env }), false)
    assert.equal(await notifyPsh(actual, target, digest('unchanged'), { home: root, env }), false)
    await assert.rejects(readFile(logged), { code: 'ENOENT' })
    await chmod(actual, 0o644); assert.equal(await inspectPsh('psh', env), null)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('validation failure, missing PSH and subprocess timeout do not escape', async () => {
  let called = 0
  const spawnImpl = () => { called += 1; return new EventEmitter() }
  assert.equal(await notifyPsh('/absent/psh', '/tmp/not-a-skill', 'bad', { spawnImpl }), false)
  assert.equal(await notifyPsh('/absent/psh', '/tmp/not-a-skill', digest('x'), { spawnImpl }), false)
  assert.equal(called, 0)
  const warn = []
  const enqueue = serialNotifications({ logger: { warn: msg => warn.push(msg) }, command: '/unused', notify: async (_bin, file) => {
    if (file === '/bad') throw new Error('PSH notify failed')
    return true
  } })
  await enqueue('/bad', 'value'); await enqueue('/good', 'value')
  assert.match(warn[0], /retry/); assert.doesNotMatch(warn[0], /value/)
})
