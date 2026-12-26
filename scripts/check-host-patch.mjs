// Check a copy of the shipped DSH client sources; never write into a host, profile or package cache.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { build } from 'esbuild'

assert(process.env.DSH_CLI, 'DSH_CLI must point to the DSH 0.3.0-rc.5 CLI entry')
const host = createRequire(process.env.DSH_CLI)
const patch = readFileSync(new URL('../patches/dsh-0.3.0-rc.5-model-preference.patch', import.meta.url))
const temp = realpathSync(tmpdir())
const cwd = mkdtempSync(join(temp, 'nexus-host-'))
const files = ['model-selection', 'agent-preset']

function copySource(source, destination) {
  mkdirSync(destination, { recursive: true })
  for (const file of readdirSync(source, { withFileTypes: true })) {
    const src = join(source, file.name)
    const dest = join(destination, file.name)
    if (file.isDirectory()) copySource(src, dest)
    else if (file.isFile()) writeFileSync(dest, readFileSync(src))
  }
}

try {
  const entryPoints = {}
  for (const name of files) {
    const manifest = host.resolve('@deepseek-ai/dsh-client-ui-' + name + '/package.json')
    const { version, repository } = host(manifest)
    assert.equal(version, '0.3.0-rc.5')
    assert.equal(repository.directory, 'packages/client/ui-' + name)
    const to = join(cwd, repository.directory, 'src/client')
    copySource(join(dirname(manifest), 'src/client'), to)
    entryPoints[name] = join(to, 'index.ts')
  }
  const apply = (...flags) => execFileSync('git', ['apply', ...flags, '-'], { cwd, input: patch })
  apply('--check', '--whitespace=error')
  apply('--whitespace=error')
  const result = await build({
    entryPoints, bundle: true, write: false, platform: 'browser', format: 'esm', target: 'es2022',
    packages: 'external', jsx: 'automatic', outdir: join(cwd, 'out'), loader: { '.css': 'local-css' },
  })
  const bundle = name => result.outputFiles.find(f => basename(f.path) === name)?.text ?? ''
  assert(bundle('model-selection.js').includes('model.preference'))
  assert(bundle('model-selection.css').includes('anchor(bottom)'))
  assert(bundle('agent-preset.js').includes('conversation.hero.agentPreset.pending'))
  apply('--reverse', '--check')
  console.log('DSH 0.3.0-rc.5: git apply, reverse check and both client entry bundles passed (external packages)')
} finally {
  assert.equal(realpathSync(cwd), cwd)
  assert.equal(dirname(cwd), temp)
  assert(basename(cwd).startsWith('nexus-host-'))
  rmSync(cwd, { recursive: true, force: true })
}
