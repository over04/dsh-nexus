// Exercise DSH’s real bundle registry without starting a server or opening a user session.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { presetText } from '../src/client/locale.ts'

assert(process.env.DSH_CLI, 'Run with dsh-plugin-tools compat exec --offline')
const host = createRequire(process.env.DSH_CLI)
const load = name => import(pathToFileURL(host.resolve('@deepseek-ai/' + name)))
const { Context } = await load('cordis')
const { default: Loader } = await load('cordis-plugin-loader')
const { default: modules } = await load('dsh-client-modules')
const { version } = host('@deepseek-ai/dsh/package.json')
const { presetDisplayText } = await load('dsh-agent-preset-registry/display')
const shipped = host('@deepseek-ai/dsh-web-app/package.json').dsh.bundle.patch
const translate = key => 'DSH:' + key
for (const id of ['standard', 'ptc', 'minimal', 'cordis', 'chat']) {
  if (!shipped.includes('./presets/' + id + '.patch.yml')) continue
  const expected = presetDisplayText({ id }, translate)
  assert.deepEqual(presetText({ id }, translate), { id, ...expected })
}
const ctx = new Context()
try {
  await ctx.plugin(Loader, { baseUrl: import.meta.url })
  await ctx.loader.root.update([{ id: 'dsh-nexus', name: 'dsh-nexus' }])
  await ctx.plugin(modules)
  const row = ctx.clientModules.graph().entries.find(item => item.id === 'dsh-nexus')
  assert(row, 'Nexus is missing from the client graph')
  assert.deepEqual(row.inject, [
    '@deepseek-ai/dsh-client-ui-conversation',
    '@deepseek-ai/dsh-client-ui-model-selection',
  ])
  const resource = await ctx.clientModules.fetchBundle(new Request(new URL(row.url, 'http://localhost/')))
  assert.equal(resource.status, 200)
  const body = await resource.text()
  assert(body.includes('window.__ModuleLoader__.load('))
  assert(body.includes('conversation.hero.options'))
  assert(body.includes('conversation.session.header.utilities'))
  assert(body.includes('conversation.input.model.options'))
  assert.doesNotMatch(body, /model\.preference|agentPreset\.pending|nexus-model-id|保存未确认|nexus-model-feature|label-dimmed/)
  assert(body.includes('reportFailure') && body.includes('useDocumentPortal') && body.includes('nexus-model-toast'))
  assert(body.includes('nexus-model-copy') && body.includes('nexus-model-tick') && body.includes('--dsw-alias-label-primary'))
  assert(body.includes('modelDirectories') && body.includes('conversation.input.model.pane') && body.includes('openPane'))
  assert(body.includes('searchbox') && body.includes('nexus-model-cell') && body.includes('nexus-model-value'))
  assert(!body.includes('menuitemcheckbox') && body.includes('dsw-icon-chevron-right-outline-regular'))
  assert(body.includes('nexus-model-state') && body.includes('nexus-model-switch') && body.includes('nexus-details-back'))
  assert(body.includes('nexus-scenario') && body.includes('textarea') && body.includes('modelSettings'))
  assert(!body.includes('暂无已授权的子代理模型') && !body.includes('contextMenus'))
  assert(body.includes('settings.agentPreset') && body.includes('nexus-preset-description'))
  assert(body.includes('nexus-badge') && body.includes('followParent'))
  assert(body.includes('dsw-icon-check-outline-regular') && body.includes('--dsw-specific-menu'))
  assert.doesNotMatch(body, /nexus-models|nexus-popover|effortLow|\.selectModel\(|\.selectModelByUser\(|\.select\(/)
  assert.doesNotMatch(body, /["'](?:select|option|optgroup|dialog|datalist)["']|\b(?:alert|confirm|prompt|showPicker|showModal)\s*\(/)
  console.log(`DSH ${version}: Nexus ${row.rev} served; hero/header/model slots, locked badge, effort and theme styles present`)
} finally {
  await ctx.fiber.dispose()
}
