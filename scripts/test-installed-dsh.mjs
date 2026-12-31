#!/usr/bin/env node
/**
 * Run the package's behavior tests against the installed DSH runtime's SDK.
 * Requires a clean package copy (production files, package.json and test files)
 * without development node_modules. Creates copies in a private temp directory;
 * never uses the caller's DSH_HOME or changes the profile.
 * Run in a clean package copy without development node_modules:
 *   ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/test-installed-dsh.mjs <clean-package-dir>
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const source = realpathSync(resolve(process.argv[2] ?? ''))
const install = process.env.DSH_INSTALL_DIR
assert.ok(install, 'DSH_INSTALL_DIR must identify the installed @deepseek-ai/dsh directory')
assert.equal(existsSync(join(source, 'node_modules')), false, 'run in a clean packaged worktree without development node_modules')
assert.deepEqual(readdirSafe(source), ['LICENSE', 'README.md', 'README.zh-CN.md', 'adapters', 'core', 'docs', 'hooks', 'index.js', 'locale', 'package.json', 'package-lock.json', 'scripts', 'test'].sort(), 'expected the documented isolated copy inputs')
assert.ok(existsSync(join(source, 'test/plugin.test.mjs')), 'missing package test input')
const nodeModules = resolve(install, '..')
const packages = {
  'dsh-llm': resolve(nodeModules, 'dsh-llm'),
  schemastery: resolve(nodeModules, 'schemastery'),
}
const versions = {}
for (const [key, dir] of Object.entries(packages)) {
  versions[key] = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version
}
assert.match(versions['dsh-llm'], /^0\.4\.0-rc\.\d+$/, 'expected an installed DSH 0.4 SDK')
assert.equal(versions.schemastery, '3.21.0', 'expected the installed DSH Schemastery version')

const root = mkdtempSync(join(tmpdir(), 'polar-dsh-runtime-'), { mode: 0o700 })
let keepOutput = false

function copyTree(from, to) {
  // The installed DSH is inside Electron's ASAR. Copy regular bytes rather
  // than handing ASAR-internal paths to cpSync, which may rewrite them.
  const info = lstatSync(from)
  assert.equal(info.isSymbolicLink(), false, `unexpected symlink in installed SDK: ${from}`)
  if (info.isDirectory()) {
    mkdirSync(to, { recursive: true, mode: 0o700 })
    for (const name of readdirSync(from)) copyTree(join(from, name), join(to, name))
  } else {
    writeFileSync(to, readFileSync(from), { mode: 0o600, flag: 'wx' })
  }
}

try {
  const target = join(root, 'plugin')
  assert.equal(dirname(realpathSync(root)), realpathSync(tmpdir()))
  mkdirSync(target, { recursive: true, mode: 0o700 })
  for (const name of readdirSafe(source)) copyTree(join(source, name), join(target, name))
  const modules = join(target, 'node_modules', '@deepseek-ai')
  mkdirSync(modules, { recursive: true })
  const queue = ['dsh-llm', 'schemastery']
  const copied = new Set()
  for (let i = 0; i < queue.length; i++) {
    const name = queue[i]
    if (copied.has(name)) continue
    const dir = packages[name] ?? resolve(nodeModules, name)
    const metadata = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    assert.equal(metadata.name, `@deepseek-ai/${name}`)
    if (versions[name]) assert.equal(metadata.version, versions[name])
    copyTree(dir, join(modules, name))
    copied.add(name)
    for (const child of Object.keys({ ...metadata.dependencies, ...metadata.peerDependencies })) {
      if (child.startsWith('@deepseek-ai/') && !copied.has(child.slice('@deepseek-ai/'.length))) {
        queue.push(child.slice('@deepseek-ai/'.length))
      }
    }
  }
  const env = { HOME: root, USERPROFILE: root, DSH_HOME: join(root, 'unused-home'),
    TMPDIR: root, TMP: root, TEMP: root, PATH: process.env.PATH ?? '/usr/bin:/bin',
    ELECTRON_RUN_AS_NODE: '1' }
  const result = spawnSync(process.execPath, ['--test', 'test/plugin.test.mjs'], {
    cwd: target, env, encoding: 'utf8', timeout: 120000,
  })
  writeFileSync(join(root, 'output.txt'), result.stdout ?? '',
    { mode: 0o600, flag: 'wx' })
  assert.equal(result.status, 0, `test process exited ${result.status}; output: ${result.stdout}\n${result.stderr}`)
  assert.match(result.stdout, /ℹ tests 18\b/)
  assert.match(result.stdout, /ℹ pass 17\b/)
  assert.match(result.stdout, /ℹ fail 0\b/)
  assert.match(result.stdout, /ℹ skipped 1\b/)
  console.log(`Verified PolarMemory behavior tests against installed DSH ${versions['dsh-llm']} / Schemastery ${versions.schemastery}`)
  console.log(result.stdout.trim())
  console.log(`No-profile output retained for inspection: ${root}`)
  keepOutput = true
} finally {
  if (!keepOutput) rmSync(root, { recursive: true, force: true })
}

function readdirSafe(dir) {
  // A directory-only listing, without reading the contents of any matching file.
  return readdirSync(dir).filter(name => !name.startsWith('.'))
}
