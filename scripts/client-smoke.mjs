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
  assert(!body.includes('conversation.input.model.options') && !body.includes('conversation.input.model.pane'))
  assert(body.includes('plugins.bundle.config') && body.includes('pluginNavigation.openBundle('))
  assert(body.includes('layout.selectPanel(null)') && body.includes('dsw-icon-settings-outline-medium'))
  assert(body.includes('nexus-config-heading') && body.includes('dsw-icon-chevron-left-outline-regular'))
  assert(!body.includes('返回会话') && !body.includes('nexus-model-trigger'))
  assert.doesNotMatch(body, /model\.preference|agentPreset\.pending|nexus-model-id|保存未确认|nexus-model-feature|label-dimmed/)
  assert(body.includes('reportFailure') && body.includes('useDocumentPortal') && body.includes('nexus-model-toast'))
  assert(body.includes('nexus-map') && body.includes('nexus-branch') && body.includes('--dsw-alias-label-primary'))
  assert(body.includes('remote.models.catalog()') && body.includes('remote.session.modelCatalog()') && body.includes('view=profiles'))
  assert(body.includes('libraryRevision') && body.includes('profileId') && body.includes('nexus-config-form'))
  assert(body.includes('searchbox') && body.includes('nexus-options') && body.includes('aria-multiselectable'))
  assert(body.includes('nexus-dialog') && body.includes('showModal()') && body.includes('aria-modal'))
  assert(body.includes('dispatchLimit') && body.includes('dispatchCount') && body.includes('nexus-limit-field'))
  assert.doesNotMatch(body, /limitHelp|留空不限|Reusing workers does not count/)
  assert(body.includes('invalidLimit') && body.includes('aria-describedby'))
  assert(body.includes('nexus-scenario') && body.includes('textarea') && body.includes('modelSettings'))
  assert(!body.includes('暂无已授权的子代理模型') && !body.includes('contextMenus'))
  assert(body.includes('settings.agentPreset') && body.includes('nexus-preset-description'))
  assert(!body.includes('nexus-badge') && body.includes('followParent'))
  assert(body.includes('dsw-icon-check-outline-regular') && body.includes('--dsw-alias-bg-layer-2'))
  for (const entry of ['nexus-board-trigger', 'sidebar.right.pane.tab', 'conversation.input.dock', 'conversation.chat.turnTail',
    'nexus-settings-tabs', 'nexus-board-settings', 'nexus-phase-form', 'nexus-template-settings', 'nexus-template-manager',
    'nxs-studio', 'nxs-palette', 'nxs-schema', 'nxs-identity', 'nexus-card-node', 'nexus-decision-reopen', 'nexus-reply-item',
    'nx-session', 'nx-atlas', 'nx-node-intro', 'nx-board-window', 'nx-discussion', 'nx-notes', 'nx-viz-scroll', 'nx-explorer-files',
    'nx-history-task', 'compare=1', 'nexus-delivery']) assert(body.includes(entry), entry)
  assert.doesNotMatch(body, /tool\.call\.toolview|nexus-delivery-note|cardToolMissing|cardToolFailed/)
  assert.doesNotMatch(body, /templateBindings|nexus-template-bar|使用时机|卡片模板|识别规则/)
  assert.doesNotMatch(body, /nexus-alert-(?:row|details)|测试提醒|Test reminders|boardSaved/)
  assert.doesNotMatch(body, /nexus-models|nexus-popover|effortLow|\.selectModel\(|\.selectModelByUser\(|\.select\(/)
  // Card forms and the inspector use native selects. The browser check targets the dispatch picker separately.
  assert.doesNotMatch(body, /(?:createElement|h)\(\s*["'](?:optgroup|datalist)["']|\b(?:alert|confirm|prompt)\s*\(|\.showPicker\s*\(/)
  console.log(`DSH ${version}: Nexus ${row.rev} served; three settings pages, task board, card studio and delivery surfaces present`)
} finally {
  await ctx.fiber.dispose()
}
