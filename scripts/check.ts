import { parse } from 'yaml'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const load = (path: string) => readFileSync(resolve(root, path), 'utf8')
const fail = (rule: string, path: string, detail: string): never => { throw Error(rule + ' ' + path + ': ' + detail) }
const manifest = JSON.parse(load('package.json'))
const lock = JSON.parse(load('package-lock.json'))
for (const field of ['name', 'version'] as const) {
  if (typeof manifest[field] !== 'string' || lock[field] !== manifest[field] || lock.packages?.['']?.[field] !== manifest[field]) {
    fail('DSH001', 'package-lock.json', 'root ' + field + ' must match package.json')
  }
}
if (!manifest.engines?.dsh || lock.packages[''].engines?.dsh !== manifest.engines.dsh) {
  fail('DSH001', 'package-lock.json', 'engines.dsh must match package.json')
}
const { name } = manifest
const patch = manifest.dsh?.bundle?.patch
const skill = 'skills/nexus-card-designer/SKILL.md'
if (!manifest.files.includes(skill)) fail('DSH002', 'package.json', 'missing card design skill in package files')
const required = [patch, manifest.exports['.'], manifest.exports['./client'], manifest.exports['./icon'], './locale/en.json', './locale/zh.json', './' + skill]
for (const file of required) {
  if (typeof file !== 'string' || !file.startsWith('./') || relative(root, resolve(root, file)).split(/[\\/]/).includes('..') || !existsSync(resolve(root, file))) {
    fail('DSH002', 'package.json', 'missing or invalid runtime file: ' + String(file))
  }
}
const [host, preset] = parse(load(patch), {
  customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => value }],
})[0].insert
if (host.id !== name || host.name !== name || preset.id !== 'preset-nexus' ||
    preset.name !== '@deepseek-ai/dsh-agent-preset' || preset.config.id !== 'nexus' ||
    preset.config.plugins.some((row: { name: string }) => row.name === name || row.name.startsWith(name + '/'))) {
  fail('DSH003', patch, 'Nexus code must load only through the managed host entry, not inside a preset')
}
const plugins = preset.config.plugins
const instructions = plugins.find((row: { id: string }) => row.id === 'persona')?.config?.prefix
if (!plugins.some((row: { name: string }) => row.name === '@deepseek-ai/dsh-tool-subagent-control') ||
    typeof instructions !== 'string' || !['nexus_tasks', 'task_id', 'send_message'].every(key => instructions.includes(key))
    || !/before every reply to the user.*description.*available catalog.*plain text only if no card is suitable/is.test(instructions)
    || !/nexus_card with ask.*interactive card.*deliver.*display card/is.test(instructions)) {
  fail('DSH003', patch, 'expected native agent controls and task, decision and delivery instructions')
}
for (const lang of ['zh', 'en']) {
  const meta = JSON.parse(load('locale/' + lang + '.json')).meta
  if (![meta?.title, meta?.description].every(value => typeof value === 'string' && value.trim())) fail('DSH008', lang, 'missing metadata')
}
if (!JSON.parse(load('tsconfig.json')).compilerOptions?.strict) fail('DSH004', 'tsconfig.json', 'enable strict TypeScript')
if (!manifest.scripts?.test) fail('DSH005', 'package.json', 'add npm test')

const documents = ['README.md', 'AGENTS.md', '.agents/development.md', 'docs/compatibility.md']
for (const file of documents) {
  for (const link of load(file).matchAll(/\]\(<?([^\s>)]+)>?\)/g)) {
    const target = link[1].split('#')[0]
    if (!target || /^[a-z]+:/i.test(target) || isAbsolute(target) || !extname(target)) continue
    if (!existsSync(resolve(root, dirname(file), decodeURIComponent(target)))) fail('DSH006', file, 'broken local link: ' + target)
  }
}
if (name !== 'dsh-plugin-template') {
  for (const file of [...required, 'src/index.ts', ...(manifest.dsh?.client ? ['src/client/index.ts'] : [])]) {
    if (/(^|[^a-z0-9._-])dsh-plugin-template(?![a-z0-9._-])/.test(load(file))) {
      fail('DSH007', file, 'leftover template identity')
    }
  }
}
if (process.argv.includes('--tracked')) {
  for (const file of required) execFileSync('git', ['ls-files', '--error-unmatch', '--', ':(literal)' + file.slice(2)], { cwd: root, stdio: 'ignore' })
  execFileSync('git', ['diff', '--exit-code', '--', 'lib/'], { cwd: root, stdio: 'inherit' })
}
console.log('DSH plugin checks passed:', name)
