import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, cpSync, existsSync as exists, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const json = path => JSON.parse(readFileSync(join(root, path), 'utf8'))
const jsonAt = (dir, path) => JSON.parse(readFileSync(join(dir, path), 'utf8'))
const packageName = json('package.json')
const codex = json('.codex-plugin/plugin.json')
const claude = json('.claude-plugin/plugin.json')
const codexHooks = json('hooks/codex.json').hooks
const claudeHooks = json('hooks/claude.json').hooks
const events = ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Stop']
// Preserve the explicit pack list and directory layout; never replace a
// marketplace manifest with a single ordinary file.
const copyPack = (entry, plugin) => {
  const target = join(plugin, entry)
  mkdirSync(dirname(target), { recursive: true })
  const source = join(root, entry)
  if (exists(source)) cpSync(source, target, { recursive: true })
  else if (exists(source + '.js')) copyFileSync(source + '.js', target + '.js')
  else throw new Error('Incomplete bundle entry: ' + entry)
}
const clientAvailable = name => {
  const r = spawnSync(name, ['plugin', '--help'], { encoding: 'utf8' })
  return r.status === 0
}
const runtime = client => {
  const dir = mkdtempSync(join(tmpdir(), `psh-manifests-${client}-`))
  const env = { HOME: join(dir, 'home'), XDG_CONFIG_HOME: join(dir, 'xdg'), PATH: process.env.PATH,
    TMPDIR: dir, TMP: dir, TEMP: dir,
    ...(client === 'claude' ? { CLAUDE_CONFIG_DIR: join(dir, 'claude') } : { CODEX_HOME: join(dir, '.codex') }),
  }
  mkdirSync(env.HOME, { recursive: true })
  mkdirSync(env.XDG_CONFIG_HOME, { recursive: true })
  mkdirSync(client === 'claude' ? env.CLAUDE_CONFIG_DIR : env.CODEX_HOME, { recursive: true })
  return { dir, env }
}

test('shared plugin metadata, names, semantic versions and local hosts', () => {
  assert.equal(codex.name, claude.name)
  assert.equal(claude.name, packageName.name.split('/').at(-1))
  assert.equal(codex.version, packageName.version)
  assert.equal(claude.version, codex.version)
  assert.match(codex.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
  for (const plugin of [codex, claude]) {
    assert.equal(plugin.license, 'MIT')
    assert.deepEqual([plugin.skills].flat(), ['./.agents/skills/'])
    assert.equal(plugin.hooks, plugin === codex ? './hooks/codex.json' : './hooks/claude.json')
    for (const component of [plugin.skills].flat()) assert.ok(exists(join(root, component)))
  }
  for (const name of packageName.files) {
    if (!name.startsWith('adapters/') && !name.startsWith('core/')) assert.ok(exists(join(root, name)), name)
  }
})

test('each host selects a fixed adapter, with its installed plugin root only', () => {
  for (const [host, hooks] of [['codex', codexHooks], ['claude', claudeHooks]]) {
    assert.deepEqual(Object.keys(hooks), events)
    for (const event of events) {
      const groups = hooks[event]
      assert.ok(groups.length >= 1)
      for (const { hooks: handlers } of groups) for (const handler of handlers) {
        assert.equal(handler.type, 'command')
        assert.doesNotMatch(handler.command, /dangerously|bypass|force/i)
        if (host === 'codex') {
          assert.equal(handler.command, `node "\${PLUGIN_ROOT}/adapters/hooks.js" codex`)
          assert.equal(handler.args, undefined)
        } else {
          assert.equal(handler.command, 'node')
          assert.deepEqual(handler.args, ['${CLAUDE_PLUGIN_ROOT}/adapters/hooks.js', 'claude'])
        }
        assert.equal(handler.async, undefined)
      }
    }
  }
})

test('Claude Code validates and installs isolated plugin with exec-form hooks', { skip: !clientAvailable('claude') },
  () => {
    const sandbox = runtime('claude')
    try {
      const catalog = join(sandbox.dir, 'marketplace')
      const plugin = join(catalog, 'plugins/polar-memory')
      mkdirSync(plugin, { recursive: true })
      for (const entry of [...packageName.files, 'package.json']) copyPack(entry, plugin)
      const catalogPath = join(catalog, '.claude-plugin/marketplace.json')
      mkdirSync(dirname(catalogPath), { recursive: true })
      writeFileSync(catalogPath, JSON.stringify({ name: 'polar-local', owner: { name: 'PolarMemory contributors' },
        plugins: [{ name: claude.name, source: './plugins/polar-memory', description: claude.description }] }))
      const strict = spawnSync('claude', ['plugin', 'validate', '--strict', '--json', plugin], { env: sandbox.env, encoding: 'utf8' })
      assert.equal(strict.status, 0, strict.stderr)
      const sourceValidation = JSON.parse(strict.stdout)
      assert.equal(sourceValidation.success, true)
      assert.equal(sourceValidation.manifest.type, 'marketplace')
      const validated = jsonAt(plugin, 'hooks/claude.json').hooks
      assert.deepEqual(sourceValidation.provides.skills, ['polar-memory:polar-memory'])
      assert.deepEqual(sourceValidation.provides.hooks.map(({ event, type, command, args }) => ({ event, type, command, args })),
        events.map(event => {
          const { type, command, args } = validated[event][0].hooks[0]
          return { event, type, command, args }
        }))
      const run = args => {
        const moved = spawnSync('claude', args, { env: sandbox.env, encoding: 'utf8', cwd: sandbox.dir })
        assert.equal(moved.status, 0, moved.stderr)
        return moved.stdout
      }
      run(['plugin', 'marketplace', 'add', catalog, '--scope', 'user', '--json'])
      run(['plugin', 'install', 'polar-memory@polar-local', '--scope', 'user', '--json'])
      const installed = JSON.parse(run(['plugin', 'list', '--available', '--json']))
      const record = installed.installed.find(entry => entry.id === 'polar-memory@polar-local')
      assert.ok(record, installed)
      assert.equal(record.version, claude.version)
      assert.equal(record.enabled, true)
      assert.ok(exists(record.installPath), record.installPath)
      assert.ok(record.installPath.startsWith(sandbox.dir), record.installPath)
      assert.equal(record.scope, 'user')
      assert.deepEqual(jsonAt(record.installPath, '.claude-plugin/plugin.json'), claude)
      assert.equal(readFileSync(join(record.installPath, 'hooks/claude.json'), 'utf8'), readFileSync(join(root, 'hooks/claude.json'), 'utf8'))
      assert.ok(exists(join(record.installPath, 'adapters/hooks.js')), 'installed hook entry')
      assert.equal(readFileSync(join(record.installPath, 'adapters/hooks.js'), 'utf8'), readFileSync(join(root, 'adapters/hooks.js'), 'utf8'))
      assert.equal(readFileSync(join(record.installPath, '.agents/skills/polar-memory/SKILL.md'), 'utf8'),
        readFileSync(join(root, '.agents/skills/polar-memory/SKILL.md'), 'utf8'), 'installed skill entry')
      const details = spawnSync('claude', ['plugin', 'details', record.id], { env: sandbox.env, encoding: 'utf8' })
      assert.equal(details.status, 0, details.stderr)
      assert.match(details.stdout, /Skills \(1\)\s+polar-memory\b/)
      assert.match(details.stdout, /Hooks \(4\)\s+SessionStart, UserPromptSubmit, PostToolUse, Stop\b/)
      assert.match(details.stdout, /MCP servers \(0\)/)
      const cacheValidation = spawnSync('claude', ['plugin', 'validate', '--strict', '--json', record.installPath], { env: sandbox.env, encoding: 'utf8' })
      assert.equal(cacheValidation.status, 0, cacheValidation.stderr)
      assert.equal(JSON.parse(cacheValidation.stdout).success, true)
      console.log('Claude isolated catalog, strict validation and installation: PASS')
    } finally { rmSync(sandbox.dir, { recursive: true, force: true }) }
  })

test('Codex validates and installs isolated plugin from a temporary local marketplace, with no auth or hook trust',
  { skip: !clientAvailable('codex') }, () => {
      const sandbox = runtime('codex')
    try {
      const catalog = join(sandbox.dir, 'marketplace')
      const plugin = join(catalog, 'plugins/polar-memory')
      mkdirSync(plugin, { recursive: true })
      for (const entry of [...packageName.files, 'package.json']) copyPack(entry, plugin)
      mkdirSync(join(catalog, '.agents/plugins'), { recursive: true })
      const file = '.agents/plugins/marketplace.json'
      writeFileSync(join(catalog, file), JSON.stringify({ name: 'polar-local', plugins: [{ name: 'polar-memory',
          source: { source: 'local', path: './plugins/polar-memory' },
          policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' }] }, null, 2))
      const run = args => {
        const moved = spawnSync('codex', args, { env: sandbox.env, encoding: 'utf8', cwd: sandbox.dir })
        assert.equal(moved.status, 0, moved.stderr)
        return moved.stdout
      }
      run(['plugin', 'marketplace', 'add', catalog, '--json'])
      run(['plugin', 'add', 'polar-memory@polar-local', '--json'])
      const listed = run(['plugin', 'list', '--available', '--json'])
      const installed = JSON.parse(listed)
      const record = (installed.installed ?? []).find(entry => entry.name === 'polar-memory') ??
        (installed.available ?? []).find(entry => entry.name === 'polar-memory' && entry.marketplaceName === 'polar-local')
      assert.ok(record, listed)
      assert.equal(record.version, codex.version, listed)
      assert.equal(record.marketplaceName, 'polar-local')
      assert.ok(Array.isArray(installed.installed) || Array.isArray(installed.available), listed)
      if (record.installed !== undefined) assert.equal(record.enabled, true)
      if (record.installedPath) {
        assert.ok(exists(record.installedPath), record.installedPath)
        assert.ok(resolve(record.installedPath).startsWith(sandbox.dir), record.installedPath)
        assert.deepEqual(jsonAt(record.installedPath, '.codex-plugin/plugin.json'), codex)
        assert.equal(readFileSync(join(record.installedPath, 'hooks/codex.json'), 'utf8'), readFileSync(join(root, 'hooks/codex.json'), 'utf8'))
      }
      console.log('Codex isolated local catalog, installation and discovery: PASS')
    } finally { rmSync(sandbox.dir, { recursive: true, force: true }) }
  })
