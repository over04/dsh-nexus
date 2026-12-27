// Run with compat exec --offline, using a local Playwright installation.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtempDisposable, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

assert(process.env.DSH_CLI && process.env.DSH_HOME && process.env.npm_config_offline === 'true', 'Run with compat exec --offline')
const limitsOnly = process.argv.includes('--limit')
const cardsOnly = process.argv.includes('--cards')
const phasesOnly = process.argv.includes('--phases')
const boardOnly = process.argv.includes('--board')
const reportedPhase = '复核结果'
const reportName = 'Fixture task report'
const goalTitle = 'Fixture board goal'
const taskTitle = '检查任务看板在窄栏中的标题、状态与耗时是否仍可完整查看'.repeat(3)
const boardPhases = ['调研', '执行']
const previewDir = process.argv.find(arg => arg.startsWith('--preview-dir='))?.slice('--preview-dir='.length)
assert(!previewDir || isAbsolute(previewDir), '--preview-dir must be an absolute directory')
const width = Number(process.argv.find(arg => arg.startsWith('--width='))?.split('=')[1])
const [playwrightPath, executablePath] = process.argv.slice(2).filter(arg => !arg.startsWith('--'))
assert(playwrightPath, 'Supply the absolute Playwright package path and optionally the Chromium executable')
if (boardOnly && !width) {
  // Tab counts aggregate past sessions, so each viewport needs an independent host and task history.
  for (const viewportWidth of [1280, 390]) {
    const child = spawn(process.execPath, [...process.argv.slice(1), `--width=${viewportWidth}`], { stdio: 'inherit' })
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) })
    assert.equal(code, 0, `Task board smoke failed at ${viewportWidth}px`)
  }
  process.exit(0)
}
const { chromium } = createRequire(import.meta.url)(playwrightPath)
const requireHost = createRequire(process.env.DSH_CLI)
const { version } = requireHost('@deepseek-ai/dsh/package.json')
await using tmp = await mkdtempDisposable(join(process.env.DSH_HOME, '..', 'nexus-browser-'))
const env = { ...process.env, DSH_HOME: join(tmp.path, 'dsh'), DSH_AGENTS_HOME: join(tmp.path, 'agents') }
const fixture = join(tmp.path, 'fixture')
await mkdir(fixture)
const files = [join(tmp.path, 'review', 'draft', 'result.txt'), join(tmp.path, 'review', 'final', 'result.txt')]
if (boardOnly) {
  for (const path of files) {
    await mkdir(new URL('.', pathToFileURL(path)), { recursive: true })
    await writeFile(path, 'Original fixture text')
  }
}
const provider = 'nexus-offline'
const llm = pathToFileURL(requireHost.resolve('@deepseek-ai/dsh-llm')).href
await writeFile(join(fixture, 'package.json'), JSON.stringify({ name: 'nexus-browser-fixture', version: '1.0.0', type: 'module', main: './index.js', exports: { '.': './index.js' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
await writeFile(join(fixture, 'cordis.patch.yml'), JSON.stringify([
  { id: 'agent-default-model', config: { provider, model: 'alpha' } },
  { insert: [{ id: 'nexus-browser-fixture', name: 'nexus-browser-fixture' }] },
]))

// Only model decisions are scripted: commands still pass through the real host and its live feed.
async function scenario(request, step, fixture, waitForRelease) {
  const tools = new Set(request.tools?.map(tool => tool.name))
  if (!tools.has('nexus_tasks')) return
  const call = (name, args) => ({ type: 'tool-call', id: `fixture-${request.sessionId}-${step}`, name, arguments: JSON.stringify(args) })
  const tasks = args => call('nexus_tasks', args)
  const goalId = request.sessionId + ':1'
  if (fixture.boardOnly && !tools.has('subagent')) {
    const [draft, final] = fixture.files
    switch (step) {
      case 0: return tasks({ action: 'update', phase: fixture.boardPhases[0] })
      case 1:
        await waitForRelease()
        return tasks({ action: 'update', phase: fixture.boardPhases[1] })
      case 2: return call('write', { file_path: draft, content: 'Browser fixture draft' })
      case 3: return call('write', { file_path: final, content: 'Browser fixture final' })
      case 4: return call('write', { file_path: draft, content: 'Browser fixture draft updated' })
      default: return
    }
  }
  if (step === 0) return tasks({ action: 'create', kind: 'goal', title: fixture.goalTitle, revision: 0 })
  if (fixture.boardOnly) {
    const id = request.sessionId + ':2'
    switch (step) {
      case 1: return tasks({ action: 'create', parentId: goalId, title: fixture.taskTitle, revision: 1 })
      case 2: return call('subagent', { name: 'fixture-review', task_id: id, description: 'Review browser fixtures', prompt: 'Update the two disposable review files.' })
      default: return
    }
  }
  if (step !== 1) return
  if (fixture.phasesOnly) return tasks({ action: 'update', id: goalId, version: 1, phase: fixture.reportedPhase })
  const catalog = request.messages.filter(message => message.source?.kind === 'runtime-context').at(-1)?.source.sections
    .find(section => section.name === 'nexus:catalog')?.text
  const report = catalog && JSON.parse(catalog.split('\n').at(-1)).cards.find(card => card.name === fixture.reportName)
  assert(report, 'Missing configured browser report card')
  return call('nexus_card', { action: 'publish', taskId: goalId, cardId: report.id, summary: 'Fixture published update' })
}

async function verifyBoard({ page, board, click, viewport, viewportRun }) {
  const tabs = name => board.getByRole('tab', { name, exact: true })
  const snapshot = name => previewDir && board.screenshot({ path: join(previewDir, `${viewport.width}-${name}.png`) })
  const session = board.locator('.nx-session[data-current=true]')
  const task = session.locator(`.nx-task-name[title="${taskTitle}"]`)
  const branch = session.locator('.nx-branch-toggle').first()
  const detail = board.locator('.nx-task-detail')
  const back = board.locator('.nx-detail-back')
  const history = detail.locator('.nx-history-list > li')
  const agentView = board.locator('.nx-explorer-agents')
  const worker = agentView.locator('.nx-explorer-agent').filter({ hasText: 'fixture-review' })
  const more = agentView.getByLabel('More actions: fixture-review')
  const fileView = board.locator('.nx-explorer-files')
  const fileRows = fileView.locator('.nx-explorer-file')
  const fileSearch = fileView.getByRole('searchbox', { name: 'Search files' })
  const fileMode = name => fileView.getByRole('button', { name, exact: true })
  if (viewport.width >= 900) {
    const overview = page.locator('dialog.nexus-board-dialog:modal')
    await click(board.locator('.nx-zoom'))
    await overview.getByRole('tab', { name: 'Tasks', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await overview.waitFor({ state: 'hidden' })
  }
  for (const [name, count] of [['Tasks', 2], ['Agents', 2], ['Files', 0]]) {
    await tabs(name).waitFor()
    assert.equal(await tabs(name).locator('.nx-tab-count').innerText(), String(count))
  }
  await tabs('Tasks').press('ArrowRight')
  await worker.waitFor()
  await click(more)
  await agentView.getByRole('button', { name: 'Stop', exact: true }).waitFor()
  await click(agentView.getByRole('button', { name: taskTitle, exact: true }))
  await detail.waitFor()
  await click(back)
  await worker.waitFor()
  assert.equal(await tabs('Agents').getAttribute('aria-selected'), 'true')
  await snapshot('agents')
  await click(tabs('Tasks'))
  await click(branch)
  await task.waitFor({ state: 'hidden' })
  await click(branch)
  await task.waitFor()
  assert.equal(await session.locator('.nx-task progress').count(), 1)
  assert.equal(await session.locator('.nx-goal progress').count(), 1)
  const layout = await task.evaluate(el => {
    const title = el.querySelector('.nx-task-title'), time = el.querySelector('.nx-task-time')
    const text = document.createRange()
    text.selectNodeContents(time)
    return { writing: getComputedStyle(time).writingMode, lines: text.getClientRects().length,
      clipped: title.clientWidth < title.scrollWidth, fits: el.scrollWidth <= el.clientWidth + 1 }
  })
  assert.deepEqual(layout, { writing: 'horizontal-tb', lines: 1, clipped: true, fits: true })
  await snapshot('tasks')
  const search = board.locator('.nx-search input')
  await search.fill('耗时是否')
  await click(task)
  await history.filter({ hasText: 'Started 调研' }).waitFor()
  assert.deepEqual(await detail.locator('.nx-phase-step-name').allTextContents(), boardPhases)
  await writeFile(join(tmp.path, 'release-' + viewportRun), '')
  const transition = history.filter({ hasText: 'Changed phase from 调研 to 执行' })
  await transition.waitFor()
  await click(transition.locator('summary').first())
  await transition.locator('.nx-history-revision').filter({ hasText: 'v4' }).waitFor()
  await snapshot('detail')
  await click(back)
  await detail.waitFor({ state: 'hidden' })
  assert.equal(await search.inputValue(), '耗时是否')
  assert(await task.evaluate(el => document.activeElement === el))
  await search.clear()
  await click(tabs('Files'))
  await click(fileMode('List'))
  await fileRows.nth(1).waitFor()
  assert.equal(await fileRows.count(), 2)
  assert.equal(await tabs('Files').locator('.nx-tab-count').innerText(), '2')
  assert(!(await fileView.innerText()).includes(tmp.path))
  await fileSearch.fill('draft/result.txt')
  const draft = fileRows.filter({ hasText: 'result.txt' })
  const changes = draft.getByText('Changes (2)', { exact: true })
  await click(changes)
  assert.equal(await draft.locator('.nx-explorer-file-history li').count(), 2)
  assert.equal(await fileRows.count(), 1)
  await fileSearch.clear()
  await click(fileMode('Folders'))
  await fileView.locator('.nx-explorer-group').first().waitFor()
  await snapshot('files')
  await fileSearch.fill('draft/result.txt')
  await click(fileView.getByRole('button', { name: 'Open file: result.txt' }))
  await page.getByText('Browser fixture draft updated', { exact: true }).waitFor()
  if (!await board.isVisible()) await click(page.locator('.nexus-board-trigger'))
  await click(tabs('Agents'))
  await click(worker)
  await page.getByRole('paragraph').filter({ hasText: /^Fixture worker finished$/ }).waitFor()
}

await writeFile(join(fixture, 'index.js'), [
  `import { LlmAdapter } from ${JSON.stringify(llm)}` ,
  'import assert from "node:assert/strict"',
  'import { existsSync } from "node:fs"',
  'import { watch } from "node:fs/promises"',
  'import { join } from "node:path"',
  'export const inject = ["llm"]',
  `const provider = ${JSON.stringify(provider)}` ,
  `const input = ${JSON.stringify({ boardOnly, phasesOnly, goalTitle, taskTitle, reportedPhase, boardPhases, reportName, files })}`,
  `const directory = ${JSON.stringify(tmp.path)}`,
  scenario.toString(),
  'let workerCount = 0',
  'async function waitForRelease() {',
  '  const target = join(directory, `release-${++workerCount}`)',
  '  if (existsSync(target)) return',
  '  for await (const event of watch(directory, { signal: AbortSignal.timeout(30000) })) {',
  '    if (existsSync(target)) return',
  '  }',
  '}',
  'class Offline extends LlmAdapter {',
  '  async listModels() { return [{ provider, id: "alpha", name: "Fixture Alpha" }, { provider, id: "beta", name: "Fixture Beta" }] }',
  '  async resolveModel(_, id) { return { provider, id, name: id, reasoning: { efforts: [{ id: "high", name: "High" }], defaultEffort: "high" } } }',
  '  steps = new Map()',
  '  async *stream(request) {',
  '    const step = this.steps.get(request.sessionId) ?? 0',
  '    const block = await scenario(request, step, input, waitForRelease)',
  '    if (block) {',
  '      this.steps.set(request.sessionId, step + 1)',
  '      yield { type: "block-start", index: 0, blockType: block.type }',
  '      yield { type: "tool-call-delta", index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }',
  '      yield { type: "block-end", index: 0, block }',
  '      yield { type: "finish", reason: { kind: "tool-calls" } }',
  '      return',
  '    }',
  '    const text = input.boardOnly && request.tools?.some(t => t.name === "nexus_tasks") && !request.tools.some(t => t.name === "subagent")',
  '      ? "Fixture worker finished" : "Nexus browser fixture OK"',
  '    yield { type: "block-start", index: 0, blockType: "text" }',
  '    yield { type: "text-delta", index: 0, text }',
  '    yield { type: "block-end", index: 0, block: { type: "text", text } }',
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
  let firstVisit = true
  let viewportRun = 0
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    if (width && width !== viewport.width) continue
    viewportRun++
    const page = await browser.newPage({ viewport, locale: 'en', colorScheme: viewport.width > 500 ? 'light' : 'dark', hasTouch: viewport.width < 500 })
    const failures = []
    page.setDefaultTimeout(7_000)
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort())
    page.on('pageerror', error => failures.push(error.message))
    page.on('console', message => { if (/slot entry crashed/i.test(message.text())) failures.push(message.text()) })
    const click = (locator, options) => viewport.width < 500 ? locator.tap(options) : locator.click(options)
    try {
      await page.goto(url)
      const preset = page.getByRole('button', { name: /agent preset|standard|标准/i }).first()
      const preview = page.getByRole('button', { name: 'Continue', exact: true })
      if (firstVisit) { await click(preview); firstVisit = false }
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
      assert.deepEqual(await tabs.getByRole('tab').allTextContents(), ['Dispatch', 'Task board', 'Cards'])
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
      const dialog = page.locator('dialog.nexus-dialog[open]')
      if (!cardsOnly && !phasesOnly && !boardOnly) {
        await click(region.locator('.nexus-add'))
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
      }
      await click(tabs.getByRole('tab', { name: 'Task board' }))
      const boardSettings = region.locator('.nexus-board-settings')
      const phase = phasesOnly ? '需求核对' : `Fixture phase ${viewport.width}`
      const descriptionText = phasesOnly ? '核对需求和交付边界。' : 'Inspect the fixture'
      const addPhase = boardSettings.getByRole('button', { name: 'Add phase' })
      await addPhase.waitFor()
      const phaseName = dialog.getByLabel('Phase name')
      const savePhase = dialog.getByRole('button', { name: 'Save', exact: true })
      const leaveSettings = async () => {
        await click(region.locator('.nexus-config-heading button').first())
        await page.locator('.nexus-gear').waitFor()
      }
      const board = page.locator(viewport.width >= 900 ? '.nexus-board-pane' : 'dialog.nexus-board-dialog[open]')
      const goal = board.locator(`.nx-session[data-current=true] .nx-task-name[title="${goalTitle}"]`)
      const detail = board.locator('.nx-task-detail')
      const addConfiguredPhase = async (name, info) => {
        await click(addPhase)
        await phaseName.fill(name)
        assert.equal(await dialog.locator('input,textarea').count(), 2)
        await dialog.getByLabel('Description').fill(info)
        await click(savePhase)
        await dialog.waitFor({ state: 'hidden' })
        await boardSettings.getByText(name, { exact: true }).waitFor()
      }
      const openFixture = async () => {
        await leaveSettings()
        const editor = page.locator('[contenteditable=true]').first()
        await editor.fill('Check the Nexus browser fixture')
        await editor.press('Enter')
        await page.getByRole('paragraph').filter({ hasText: /^Nexus browser fixture OK$/ }).waitFor()
        await page.locator('.nexus-gear').waitFor()
        await click(page.locator(boardOnly ? '.nexus-board-anchor' : '.nexus-board-trigger'))
        await goal.waitFor()
      }
      if (boardOnly) {
        for (const name of boardPhases) {
          if (!await boardSettings.getByText(name, { exact: true }).isVisible()) await addConfiguredPhase(name, name + '阶段')
        }
        await openFixture()
        await verifyBoard({ page, board, click, viewport, viewportRun })
        assert.deepEqual(failures, [])
        console.log(`DSH ${version}: Chromium ${viewport.width}px: compact tasks, live phase changes, detail and return, agents and files OK`)
        continue
      }
      if (phasesOnly) {
        assert.equal(await boardSettings.locator('.nexus-phase-row').count(), 0)
        assert.deepEqual(await boardSettings.getByRole('heading').allTextContents(), ['Execution phases'])
        assert.equal(await boardSettings.locator('details,input,textarea,[role=switch],.nexus-alert-row,hr,[role=separator]').count(), 0)
        assert.equal(await boardSettings.locator('.nexus-phase-list').evaluate(el => getComputedStyle(el).borderBottomWidth), '0px')
      }
      await addConfiguredPhase(phase, descriptionText)
      if (phasesOnly) {
        if (previewDir) await boardSettings.screenshot({ path: join(previewDir, `${viewport.width}-phase-settings.png`) })
        await click(addPhase)
        await phaseName.fill(`  ${phase}  `)
        await dialog.getByLabel('Description').fill('不同介绍不能复用名称。')
        await dialog.getByRole('alert').filter({ hasText: 'Phase name already exists' }).waitFor()
        assert(await savePhase.isDisabled())
        assert.equal(await phaseName.getAttribute('aria-invalid'), 'true')
        await click(dialog.getByRole('button', { name: 'Cancel', exact: true }))
        await click(boardSettings.getByRole('button', { name: `Edit phase · ${phase}` }))
        assert.equal(await phaseName.inputValue(), phase)
        assert.equal(await dialog.getByLabel('Description').inputValue(), descriptionText)
        await phaseName.fill(reportedPhase)
        const [save] = await Promise.all([page.waitForResponse(response => response.request().method() === 'POST'
          && new URL(response.url()).pathname === '/api/nexus/dispatch'), click(savePhase)])
        assert.equal(save.status(), 200)
        assert.deepEqual(save.request().postDataJSON().board, { phases: [{ name: reportedPhase, description: descriptionText }] })
        await dialog.waitFor({ state: 'hidden' })
        await boardSettings.getByText(reportedPhase, { exact: true }).waitFor()
        assert.equal(await boardSettings.getByText(phase, { exact: true }).count(), 0)
        await openFixture()
        await click(board.locator('.nx-filter-toggle'))
        const phaseFilter = board.getByRole('combobox', { name: 'Phase', exact: true })
        await phaseFilter.selectOption(reportedPhase)
        await goal.waitFor()
        await phaseFilter.selectOption('')
        const timeline = board.locator('.nx-session[data-current=true] .nx-session-timeline')
        await click(timeline.locator('summary'))
        await timeline.getByRole('img', { name: /Concurrent agents 1/ }).waitFor()
        assert(await timeline.locator('.nx-time-axis span').count() >= 2)
        assert.doesNotMatch(await timeline.innerText(), /compress|collapsed idle/i)
        const sessionHistory = board.locator('.nx-history-session')
        await click(sessionHistory.locator('summary'))
        await sessionHistory.locator('.nx-history-session-events').getByText(new RegExp(reportedPhase)).first().waitFor()
        await click(goal)
        const label = detail.locator('.nx-phase-step-name').filter({ hasText: reportedPhase })
        await label.waitFor()
        const colors = await label.evaluate(el => ({
          text: getComputedStyle(el).color, dot: getComputedStyle(el.querySelector('.nx-dot')).color,
        }))
        assert.notEqual(colors.dot, colors.text)
        await click(board.locator('.nx-detail-back'))
        if (viewport.width < 900) {
          await page.keyboard.press('Escape')
          await board.waitFor({ state: 'hidden' })
        }
        await click(page.locator('.nexus-gear'))
        await click(tabs.getByRole('tab', { name: 'Task board' }))
        await click(boardSettings.getByRole('button', { name: `Manage phase · ${reportedPhase}` }))
        await click(page.getByRole('menuitem', { name: 'Delete', exact: true }))
        await click(dialog.getByRole('button', { name: 'Delete', exact: true }))
        await dialog.waitFor({ state: 'hidden' })
        assert.equal(await boardSettings.locator('.nexus-phase-row').count(), 0)
        await leaveSettings()
        if (!await board.isVisible()) await click(page.locator('.nexus-board-trigger'))
        await goal.waitFor()
        await click(goal)
        await detail.locator('.nx-history-task').waitFor()
        assert.equal(await detail.locator('.nx-phase-steps').count(), 0)
        assert.deepEqual(failures, [])
        console.log(`DSH ${version}: Chromium ${viewport.width}px: phases-only settings, Chinese name, duplicate, rename, report, real timeline, filtering and clear OK`)
        continue
      }
      await click(tabs.getByRole('tab', { name: 'Cards' }))
      const templates = region.locator('.nexus-template-settings')
      const empty = templates.getByText('No cards yet', { exact: true })
      const tiles = templates.locator('.nxs-tile')
      const newCard = async mode => {
        await click(templates.getByRole('button', { name: 'New card', exact: true }))
        await click(page.getByRole('menuitem', { name: mode + ' card', exact: true }))
      }
      await empty.waitFor()
      assert.equal(await tiles.count(), 0)
      assert.equal(await templates.locator('[data-moment]').count(), 0)
      await newCard('Interactive')
      const popup = page.locator('dialog.nexus-template-manager:modal')
      const studio = popup.locator('.nxs-studio')
      await studio.waitFor()
      const cardName = studio.getByLabel('Card name', { exact: true })
      const intro = studio.getByLabel('Description', { exact: true })
      assert(await cardName.evaluate(input => document.activeElement === input))
      const bounds = await popup.evaluate(element => {
        const { left, top, right, bottom } = element.getBoundingClientRect()
        const header = element.querySelector('.nxs-header')
        return { left, top, right: innerWidth - right, bottom: innerHeight - bottom,
          fits: header.scrollWidth <= header.clientWidth + 1 && element.scrollWidth <= element.clientWidth + 1,
          onTop: [...header.querySelectorAll('button')].every(button => {
            const r = button.getBoundingClientRect()
            return !r.width || button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          }) }
      })
      assert(Math.min(bounds.left, bounds.top, bounds.bottom, bounds.right) >= 8 && bounds.fits && bounds.onTop, JSON.stringify(bounds))
      assert.equal(await studio.getByText(/Preview timing|Usage timing|Active preset/).count(), 0)
      const templateName = `Fixture decision ${viewport.width}`
      await cardName.fill(templateName)
      await intro.fill('')
      const saveCard = studio.locator('.nxs-operations .nexus-save')
      assert(await saveCard.isDisabled())
      const description = `Clarify scope ${viewport.width}`
      await intro.fill(description)
      await page.keyboard.press('Escape')
      const confirm = popup.locator('dialog:modal')
      await click(confirm.getByRole('button', { name: 'Cancel', exact: true }))
      assert.equal(await intro.inputValue(), description)
      await click(studio.locator('.nxs-header').getByRole('button', { name: 'Schema', exact: true }))
      const schema = studio.locator('.nxs-schema textarea')
      const draft = JSON.parse(await schema.inputValue())
      assert.equal(draft.mode, 'interactive')
      assert.equal(draft.description, description)
      assert(draft.ui.some(node => node.type === 'choices'))
      await schema.fill('{')
      assert(await studio.locator('.nxs-operations .nexus-save').isDisabled())
      await schema.fill(JSON.stringify(draft))
      await click(studio.locator('.nxs-operations').getByRole('button', { name: 'Preview', exact: true }))
      await studio.locator('[data-mode=preview] [data-component=choices]').waitFor()
      await page.keyboard.press('Escape')
      await studio.locator('[data-mode=schema]').waitFor()
      await click(saveCard)
      await popup.waitFor({ state: 'hidden' })
      await templates.getByText(templateName, { exact: true }).waitFor()
      await templates.getByText(description, { exact: true }).waitFor()
      await templates.getByRole('button', { name: 'Edit card · ' + templateName }).waitFor()
      assert.equal(await tiles.count(), 1)
      await newCard('Display')
      await cardName.fill(reportName)
      await intro.fill('Show a published task update')
      await click(studio.locator('.nxs-header').getByRole('button', { name: 'Schema', exact: true }))
      const report = JSON.parse(await schema.inputValue())
      assert.equal(report.mode, 'display')
      report.sections = []
      report.ui = [{ id: 'note', type: 'text', bind: 'summary' }]
      await schema.fill(JSON.stringify(report))
      await click(saveCard)
      await popup.waitFor({ state: 'hidden' })
      await templates.getByText(reportName, { exact: true }).waitFor()
      assert.equal(await tiles.count(), 2)
      await click(tabs.getByRole('tab', { name: 'Task board' }))
      await boardSettings.getByText(phase, { exact: true }).waitFor()
      await openFixture()
      const search = board.locator('.nx-search input')
      await search.fill('unmatched-branch')
      await goal.waitFor({ state: 'hidden' })
      await search.fill('Fixture board goal')
      await goal.waitFor()
      await click(goal)
      await board.locator('.nx-detail .nexus-reply').getByText('Fixture published update').waitFor()
      if (viewport.width < 900) {
        await page.keyboard.press('Escape')
        await board.waitFor({ state: 'hidden' })
      }
      await click(page.locator('.nexus-gear'))
      await click(tabs.getByRole('tab', { name: 'Cards' }))
      for (const name of [templateName, reportName]) {
        await click(templates.getByRole('button', { name: 'Manage card · ' + name }))
        await click(page.getByRole('menuitem', { name: 'Delete card', exact: true }))
        await click(dialog.getByRole('button', { name: 'Delete', exact: true }))
        await templates.getByText(name, { exact: true }).waitFor({ state: 'hidden' })
      }
      await empty.waitFor()
      assert.equal(await tiles.count(), 0)
      assert.deepEqual(failures, [])
      console.log(`DSH ${version}: Chromium ${viewport.width}px: phase, empty cards, modal ${JSON.stringify(bounds)}, schema, preview, save, publish and delete OK`)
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
