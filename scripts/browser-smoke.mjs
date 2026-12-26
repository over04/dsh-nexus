// Run with compat exec --offline, using a local Playwright installation.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtempDisposable, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

assert(process.env.DSH_CLI && process.env.DSH_HOME && process.env.npm_config_offline === 'true', 'Run with compat exec --offline')
const limitsOnly = process.argv.includes('--limit')
const [playwrightPath, executablePath] = process.argv.slice(2).filter(arg => arg !== '--limit')
assert(playwrightPath, 'Supply the absolute Playwright package path and optionally the Chromium executable')
const { chromium } = createRequire(import.meta.url)(playwrightPath)
const requireHost = createRequire(process.env.DSH_CLI)
const { version } = requireHost('@deepseek-ai/dsh/package.json')
await using tmp = await mkdtempDisposable(join(process.env.DSH_HOME, '..', 'nexus-browser-'))
const env = { ...process.env, DSH_HOME: join(tmp.path, 'dsh'), DSH_AGENTS_HOME: join(tmp.path, 'agents') }
const fixture = join(tmp.path, 'fixture')
await mkdir(fixture)
const provider = 'nexus-offline'
const llm = pathToFileURL(requireHost.resolve('@deepseek-ai/dsh-llm')).href
await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'nexus-browser-fixture', version: '1.0.0', type: 'module', main: './index.js', exports: { '.': './index.js' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
await writeFile(join(fixture, 'cordis.patch.yml'), JSON.stringify([
  { id: 'agent-default-model', config: { provider, model: 'alpha' } },
  { insert: [{ id: 'nexus-browser-fixture', name: 'nexus-browser-fixture' }] },
]))
await writeFile(join(fixture, 'index.js'), [
  `import { LlmAdapter } from ${JSON.stringify(llm)}` ,
  'export const inject = ["llm"]',
  `const provider = ${JSON.stringify(provider)}` ,
  'class Offline extends LlmAdapter {',
  '  async listModels() { return [{ provider, id: "alpha", name: "Fixture Alpha" }, { provider, id: "beta", name: "Fixture Beta" }] }',
  '  async resolveModel(_, id) { return { provider, id, name: id, reasoning: { efforts: [{ id: "high", name: "High" }], defaultEffort: "high" } } }',
  '  goals = new Set()',
  '  async *stream(request) {',
  '    if (request.tools?.some(t => t.name === "nexus_tasks") && !this.goals.has(request.sessionId)) {',
  '      this.goals.add(request.sessionId)',
  '      const block = { type: "tool-call", id: "fixture-goal", name: "nexus_tasks",',
  '        arguments: JSON.stringify({ action: "create", kind: "goal", title: "Fixture board goal", revision: 0 }) }',
  '      yield { type: "block-start", index: 0, blockType: block.type }',
  '      yield { type: "tool-call-delta", index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }',
  '      yield { type: "block-end", index: 0, block }',
  '      yield { type: "finish", reason: { kind: "tool-calls" } }',
  '      return',
  '    }',
  '    yield { type: "block-start", index: 0, blockType: "text" }',
  '    yield { type: "text-delta", index: 0, text: "Nexus browser fixture OK" }',
  '    yield { type: "block-end", index: 0, block: { type: "text", text: "Nexus browser fixture OK" } }',
  '    yield { type: "finish", reason: { kind: "stop" } }',
  '  }',
  '}',
  'export function apply(ctx) {',
  '  ctx.llm.registerAdapter([provider], new Offline())',
  '}',
].join('\n'))
const root = fileURLToPath(new URL('../', import.meta.url))
for (const target of [root, fixture]) await promisify(execFile)(process.execPath, [process.env.DSH_CLI, 'plugin', '--profile', 'web', 'add', target, '--offline', '--ignore-scripts', '--config.manage-package-manager-versions=false'], { cwd: tmp.path, env, timeout: 30_000 })
const child = spawn(process.execPath, [process.env.DSH_CLI, 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'], { cwd: tmp.path, env, stdio: ['ignore', 'pipe', 'pipe'] })
const startup = Promise.withResolvers()
const closed = new Promise(resolve => child.once('close', resolve))
child.on('error', error => startup.reject(error))
let log = ''
for (const pipe of [child.stdout, child.stderr]) pipe.on('data', data => {
  log = (log + data).slice(-16_384)
  const url = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+/)?.[0]
  if (url) startup.resolve(url)
})
closed.then(code => startup.reject(new Error(`Web stopped: ${code}`)))
let browser
try {
  const url = await Promise.race([startup.promise, delay(20_000, undefined, { ref: false }).then(() => { throw new Error('Web startup timeout') })])
  browser = await chromium.launch({ executablePath })
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport, locale: 'en', colorScheme: viewport.width > 500 ? 'light' : 'dark', hasTouch: viewport.width < 500 })
    const failures = []
    page.setDefaultTimeout(7_000)
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort())
    page.on('pageerror', error => failures.push(error.message))
    const click = (locator, options) => viewport.width < 500 ? locator.tap(options) : locator.click(options)
    try {
      await page.goto(url)
      const preset = page.getByRole('button', { name: /agent preset|standard|标准/i }).first()
      const preview = page.getByRole('button', { name: 'Continue', exact: true })
      if (viewport.width > 500) await click(preview)
      // The native preset menu can close once while the client adopts the first Session.
      for (let attempt = 0; ; attempt++) {
        if (await page.locator('.nexus-preset').first().isVisible()) break
        if (await preset.getAttribute('aria-expanded') !== 'true') await click(preset)
        try {
          await click(page.getByText('Nexus', { exact: true }).first(), { timeout: 2000 })
          break
        } catch (error) {
          if (attempt === 2 || error.name !== 'TimeoutError') throw error
        }
      }
      await click(page.locator('.nexus-preset').first())
      await page.locator('.nexus-menu[role=menu]').waitFor({ state: 'visible' })
      await page.keyboard.press('Escape')
      await page.locator('.nexus-menu[role=menu]').waitFor({ state: 'hidden' })
      await click(page.locator('.nexus-gear'))
      const region = page.locator('.nexus-config')
      await region.waitFor({ state: 'visible' })
      const tabs = region.locator('.nexus-settings-tabs')
      await tabs.getByRole('tab', { name: 'Dispatch', selected: true }).waitFor()
      assert.deepEqual(await tabs.getByRole('tab').allTextContents(), ['Dispatch', 'Task board', 'Card templates'])
      if (limitsOnly) {
        const open = () => click(region.locator('.nexus-limit-trigger'))
        await open()
        const form = region.locator('dialog.nexus-limit[open]')
        const input = form.getByRole('textbox', { name: 'Session dispatch limit' })
        const save = form.getByRole('button', { name: 'Save' })
        const hint = form.locator('.nexus-caption, .nexus-field-error')
        await input.waitFor()
        assert.equal(await form.getByRole('heading').innerText(), 'Session dispatch limit')
        assert.equal(await input.getAttribute('aria-describedby'), null)
        await input.fill('-1')
        assert.equal(await hint.innerText(), 'Enter a non-negative integer')
        assert.equal(await input.getAttribute('aria-describedby'), await hint.getAttribute('id'))
        assert(await save.isDisabled())
        await input.fill('0')
        assert.equal(await hint.innerText(), 'Session and preset')
        assert(await form.evaluate(el => el.scrollWidth <= el.clientWidth))
        await click(save)
        await save.waitFor({ state: 'hidden' })
        await open()
        assert.equal(await input.inputValue(), '0')
        assert.equal(await hint.count(), 0)
        await click(form.getByRole('button', { name: 'Set unlimited' }))
        await click(save)
        await save.waitFor({ state: 'hidden' })
        await open()
        assert.equal(await input.inputValue(), '')
        assert.equal(await input.getAttribute('aria-describedby'), null)
        assert.deepEqual(failures, [])
        console.log(`DSH ${version}: ${viewport.width}px, compact dispatch limit, validation, save zero and clear OK`)
        continue
      }
      await click(region.locator('.nexus-add'))
      const dialog = page.locator('dialog.nexus-dialog[open]')
      await dialog.getByRole('listbox').waitFor()
      assert.equal(await dialog.locator('select,option,optgroup,datalist').count(), 0)
      for (const name of [/Fixture Alpha/, /Fixture Beta/]) {
        const option = dialog.getByRole('option', { name })
        await option.waitFor()
        const change = async selected => {
          const [response] = await Promise.all([page.waitForResponse(response => response.request().method() === 'POST'
            && new URL(response.url()).pathname === '/api/nexus/dispatch'), click(option)])
          assert.equal(response.status(), 200)
          await dialog.getByRole('option', { name, selected }).waitFor()
          await page.locator('dialog.nexus-dialog[open]:not([aria-busy=true])').waitFor()
        }
        if (await option.getAttribute('aria-selected') === 'true') await change(false)
        await change(true)
      }
      if (viewport.width < 500) await click(dialog.getByRole('button', { name: 'Done', exact: true }))
      else await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await region.locator('.nexus-map').getByText('Fixture Alpha', { exact: true }).waitFor()
      await region.locator('.nexus-map').getByText('Fixture Beta', { exact: true }).waitFor()
      await click(tabs.getByRole('tab', { name: 'Task board' }))
      const boardSettings = region.locator('.nexus-board-settings')
      await boardSettings.getByRole('switch').first().waitFor()
      const phase = `Fixture phase ${viewport.width}`
      await click(boardSettings.getByRole('button', { name: 'Add phase' }))
      await dialog.getByLabel('Phase name').fill(phase)
      await dialog.getByLabel('Tool names').fill('fixture_inspect')
      await click(dialog.getByRole('button', { name: 'Save', exact: true }))
      await dialog.waitFor({ state: 'hidden' })
      await boardSettings.getByText(phase, { exact: true }).waitFor()
      await click(tabs.getByRole('tab', { name: 'Card templates' }))
      const templates = region.locator('.nexus-template-settings')
      for (const moment of ['decision', 'final']) await templates.locator(`[data-moment=${moment}]`).waitFor()
      await click(templates.getByRole('button', { name: 'Edit a copy · Choose a plan' }))
      const studio = dialog.locator('.nxs-studio')
      const templateName = `Fixture decision ${viewport.width}`
      await studio.getByLabel('Template name').fill(templateName)
      await click(studio.locator('.nxs-header').getByRole('button', { name: 'Schema', exact: true }))
      const schema = studio.locator('.nxs-schema textarea')
      const draft = JSON.parse(await schema.inputValue())
      assert.equal(draft.mode, 'interactive')
      assert(draft.ui.some(node => node.type === 'choices'))
      await schema.fill('{')
      assert(await studio.locator('.nxs-operations .nexus-save').isDisabled())
      await schema.fill(JSON.stringify(draft))
      await click(studio.locator('.nxs-operations').getByRole('button', { name: 'Preview', exact: true }))
      await studio.locator('[data-mode=preview] [data-component=choices]').waitFor()
      await click(studio.locator('.nxs-operations .nexus-save'))
      await dialog.waitFor({ state: 'hidden' })
      await templates.getByText(templateName, { exact: true }).waitFor()
      await click(tabs.getByRole('tab', { name: 'Task board' }))
      await boardSettings.getByText(phase, { exact: true }).waitFor()
      await click(region.locator('.nexus-config-heading button').first())
      await page.locator('.nexus-gear').waitFor()
      const editor = page.locator('[contenteditable=true]').first()
      await editor.fill('Check the Nexus browser fixture')
      await editor.press('Enter')
      await page.getByRole('paragraph').filter({ hasText: /^Nexus browser fixture OK$/ }).waitFor()
      await page.locator('.nexus-gear').waitFor()
      await click(page.locator('.nexus-board-trigger'))
      const board = page.locator(viewport.width >= 900 ? '.nexus-board-pane' : 'dialog.nexus-board-dialog[open]')
      const goal = board.locator('.nx-session[data-current=true] .nx-task-name[title="Fixture board goal"]')
      await goal.waitFor()
      const search = board.locator('.nx-search input')
      await search.fill('unmatched-branch')
      await goal.waitFor({ state: 'hidden' })
      await search.fill('Fixture board goal')
      await goal.waitFor()
      await click(goal)
      await board.locator('.nx-detail .nexus-reply').first().waitFor()
      assert.deepEqual(failures, [])
      console.log(`DSH ${version}: Chromium ${viewport.width}px: preset menu, model selection, phase save, card schema/preview, real task turn and board search OK`)
    } catch (error) {
      throw new Error(`${error.message}\nVisible text: ${(await page.locator('body').innerText()).slice(0, 1500)}\nClient errors: ${failures.join('; ')}`, { cause: error })
    } finally { await page.close() }
  }
} catch (error) {
  throw new Error(`${error.message}\n${log.replace(/(token=)[^&\s]+/g, '$1[redacted]').slice(-3000)}`, { cause: error })
} finally {
  await browser?.close()
  if (child.exitCode === null) child.kill()
  await Promise.race([closed, delay(1000, undefined, { ref: false })])
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  await closed
}
