import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply } from './host-fixture.mjs'
import { assembleCard } from '../src/delivery.ts'
import { isTemplate } from '../src/templates.ts'
import { defaultBoard } from '../src/phases.ts'
import { openStorage } from '../src/storage.ts'
import { activityLimits } from '../src/activity.ts'

const model = { provider: 'provider', model: 'model' }
const custom = { id: 'release-report', name: '交付核对', sections: [
  { id: 'finding', kind: 'summary', title: '验收结论', limit: 134, required: true },
  { id: 'risks', kind: 'items', title: '剩余风险', limit: 376, required: false, highlight: true },
  { id: 'diff', kind: 'files', title: '文件', limit: 640, required: false },
  { id: 'paths', kind: 'comparison', title: '方案', limit: 301, required: false },
  { id: 'numbers', kind: 'metrics', title: '量化结果', limit: 412, required: false },
  { id: 'checks', kind: 'telemetry', title: '验收工作', limit: 470, required: true },
] }
const ready = { id: 'iterations', name: '迭代记录', description: '记录复核轮次', mode: 'display', sections: [],
  ui: [{ id: 'history', type: 'rounds', bind: 'rounds' }] }
const defaults = { preset: 'review', models: [model], dispatchLimit: 9,
  modelSettings: [{ ...model, reasoningEffort: 'high', scenario: '审查' }] }
const book = { revision: 16, defaultId: 'custom', profiles: [
  { id: 'custom', name: '交付配置', ...defaults }, { id: 'extra', name: '其他', preset: 'standard', models: [] },
], templates: [custom, ready] }
const worker = { id: 'child', name: 'reviewer', label: '代码审查', route: model, reasoningEffort: 'high',
  status: 'completed', startedAt: 1200, endedAt: 4800, summary: '审查已结束', truncated: true }
const expected = { ...defaults, profileId: 'custom', revision: 8, dispatchCount: 5, workers: [worker] }
const other = { preset: 'standard', revision: 1, models: [] }
function previous() {
  return { unit: { name: 'dsh_nexus', version: 1 }, global: JSON.stringify(book), tables: { sessions: {
    main: { ...expected, templateId: custom.id, workerModes: { child: 'write' }, workers: [{ ...worker, mode: 'write', isolation: 'worktree',
      cwd: '/workspace/.isolated', worktreeRoot: '/workspace', branch: 'scratch' }] },
    other: { ...other, templateOverride: custom.id, workerModes: { discarded: 'readonly' } },
  } } }
}

// Match storageDomain: version gating precedes parsing, and projected values are not durable until put/set.
function medium(unit) {
  let opened = false
  const state = { raw: JSON.stringify(unit), writes: [], fail: undefined, async open(spec) {
    assert(!opened)
    const snapshot = JSON.parse(state.raw)
    assert.equal(spec.name, snapshot.unit.name)
    const version = snapshot.unit.version
    if (spec.version !== version && !spec.compatibleVersions?.includes(version)) {
      throw Object.assign(new Error('version mismatch'), { code: 'version-mismatch' })
    }
    const views = new Map()
    for (const [name, { valueSchema }] of Object.entries(spec.tables)) {
      const records = Object.entries(snapshot.tables[name] ?? {}).map(([k, row]) => [k, valueSchema.parse(row)])
      views.set(name, new Map(records))
    }
    let global = snapshot.global === null ? spec.global.initial : spec.global.schema.parse(snapshot.global)
    function commit(key) {
      if (state.fail === key) throw new Error('write failed')
      state.writes.push(key)
      snapshot.unit.version = spec.version
      state.raw = JSON.stringify(snapshot)
    }
    opened = true
    return { global: { get: () => global, async set(value) {
      snapshot.global = spec.global.schema.parse(value)
      commit('global-' + spec.version)
      global = snapshot.global
    } },
    table(name) {
      const view = views.get(name)
      return { entries: () => view.entries(), get: key => view.get(key), async put(key, value) {
        const row = spec.tables[name].valueSchema.parse(value)
        ;(snapshot.tables[name] ??= {})[key] = row
        commit(key)
        view.set(key, row)
      } }
    },
    async close() { opened = false },
    }
  } }
  return state
}

async function start(storageDomain) {
  const ctx = { storageDomain, on() {}, get() {}, provide(key, value) { this[key] = value },
    agents: { list: () => [] },
    sessionProjections: { register: async () => ({}) }, connection: { fetch: { register() {} } },
    effect(setup) { this.close = setup() },
  }
  await apply(ctx)
  return ctx
}

test('复用自定义卡片内容，彻底移除时机和交付预选，重启不重复写入', async () => {
  const state = medium(previous())
  const host = await start(state)
  const raw = state.raw
  const { unit, tables, global } = JSON.parse(raw)
  assert.equal(unit.version, 3)
  assert.deepEqual(tables.sessions, { main: expected, other })
  assert.doesNotMatch(raw, /workerModes|isolation|worktreeRoot|templateBindings|templateId|templateOverride|scratch|readonly/)
  const library = JSON.parse(global)
  const [converted] = library.templates
  assert.deepEqual(library, { ...book, templates: [converted, ready] })
  const { description, mode, ui, ...saved } = converted
  assert.equal(description, custom.name)
  assert.deepEqual(saved, custom)
  assert.equal(converted.mode, 'display')
  assert(isTemplate(converted))
  assert.deepEqual(converted.ui.map(n => n.title), custom.sections.map(s => s.title))
  assert.deepEqual(converted.ui.map(n => n.type), ['row', 'list', 'files', 'table', 'metrics', 'group'])
  assert.equal(converted.ui[1].style.tone, 'warning')
  assert.deepEqual(converted.ui.flatMap(n => (n.children ?? [n]).map(view => view.bind)), [
    'blocks.finding.text', 'blocks.finding.status', 'blocks.risks', 'blocks.diff', 'blocks.paths', 'blocks.numbers',
    'blocks.checks', 'blocks.checks',
  ])
  assert.deepEqual(host.nexusDispatch.budget('main'), { used: 5, limit: 9 })
  assert.match(host.nexusDispatch.catalog('other'), /release-report/)
  const card = assembleCard(converted, { sections: [{ id: 'finding', text: '已核对' }] },
     { counts: {}, durations: {}, passed: 3, failed: 0, pending: 0, events: [], files: [], workers: [] })
  assert.equal(card.blocks.finding.text, '已核对')
  assert.equal(card.blocks.checks.data.passed, 3)
  await host.close()
  state.writes.length = 0
  const restarted = await start(state)
  assert.equal(restarted.nexusDispatch.catalog('main'), host.nexusDispatch.catalog('main'))
  assert.deepEqual(restarted.nexusDispatch.budget('main'), { used: 5, limit: 9 })
  await restarted.close()
  assert.equal(state.raw, raw)
  assert.deepEqual(state.writes, [])
})

function conflictingTemplates() {
  const unit = previous()
  const templates = [
    { ...custom, id: 'progress', name: '任务进度' },
    { ...custom, id: 'decision', name: '确认记录' },
    { ...custom, id: 'custom-progress', name: '任务进度（自定义）' },
    { ...custom, id: 'my-log', name: '轮次小结' },
  ]
  const profiles = [
    { ...book.profiles[0], id: 'progress', templateId: 'progress',
      templateBindings: { progress: 'progress', round: 'round', decision: 'decision', final: 'progress' } },
    { ...book.profiles[1], templateId: 'decision' },
    { ...book.profiles[1], id: 'third', name: '第三项', templateBindings: { final: 'progress' } },
  ]
  unit.global = JSON.stringify({ ...book, defaultId: 'progress', profiles, templates })
  Object.assign(unit.tables.sessions.main, { profileId: 'progress', templateId: 'progress',
    templateBindings: { final: 'progress', progress: 'progress', decision: 'decision' }, templateOverride: 'decision' })
  unit.tables.sessions.other.templateOverride = 'progress'
  unit.tables.sessions.unconfigured = { preset: 'review', revision: 0, models: [], templateId: 'brief',
    templateBindings: { final: 'brief', progress: 'progress', decision: 'decision' } }
  return unit
}

test('旧卡片保留原有标识和名称，废弃绑定移除且迁移中断后结果一致', async () => {
  let complete
  for (const fail of [undefined, 'other', 'global-2', 'global-3']) {
    const original = conflictingTemplates()
    const state = medium(original)
    if (fail) {
      state.fail = fail
      await assert.rejects(start(state), /write failed/)
      assert(JSON.parse(state.raw).unit.version < 3)
      state.fail = undefined
    }
    const host = await start(state)
    const { global, tables: { sessions } } = JSON.parse(state.raw)
    const { templates, profiles, defaultId } = JSON.parse(global)
    assert.equal(defaultId, 'progress')
    assert.equal(profiles[0].id, 'progress')
    assert.doesNotMatch(global, /templateId|templateOverride|templateBindings/)
    assert.deepEqual(templates.map(({ id, name }) => ({ id, name })),
      JSON.parse(original.global).templates.map(({ id, name }) => ({ id, name })))
    for (const row of templates) assert.deepEqual(row.sections, custom.sections)
    assert.equal(sessions.main.profileId, 'progress')
    assert.doesNotMatch(JSON.stringify(sessions), /templateId|templateOverride|templateBindings/)
    assert.deepEqual(sessions.unconfigured, { preset: 'review', revision: 0, models: [] })
    await host.close()
    complete ??= state.raw
    assert.equal(state.raw, complete)
  }
})

test('未来版本、异常记录或模板不覆盖原文，新版本不再接收旧格式', async () => {
  const invalid = [
    unit => { unit.unit.version = 4 },
    unit => { unit.unit.version = 3; unit.global = '' },
    unit => { unit.unit.version = 3; unit.tables.sessions = { main: expected } },
    unit => { unit.tables.sessions.other.models = 'invalid' },
    unit => { unit.tables.sessions.main.workers[0].status = 'unknown' },
    unit => { unit.global = '{' },
    unit => { unit.global = '[1,2]' },
    unit => { unit.global = JSON.stringify({ ...book, defaultId: 'missing' }) },
    unit => { unit.global = JSON.stringify({ ...book, templates: [{ ...custom, sections: [] }] }) },
    unit => { unit.global = JSON.stringify({ ...book, templates: [{ ...custom, mode: 'future' }] }) },
    unit => { unit.global = JSON.stringify({ ...book, templates: [custom,
      { ...custom, id: 'progress', name: '副本' }, { ...custom, id: 'progress', name: '副本二' }] }) },
    unit => { unit.global = JSON.stringify({ ...book, templates: [custom, { ...custom, id: 'another', name: custom.name }] }) },
  ]
  for (const corrupt of invalid) {
    const unit = previous()
    corrupt(unit)
    const state = medium(unit)
    await assert.rejects(start(state), String(corrupt))
    assert.equal(state.raw, JSON.stringify(unit))
    assert.deepEqual(state.writes, [])
  }
})

test('会话写入或版本标记中断后保留可恢复格式，下次启动继续转换', async () => {
  for (const key of ['other', 'global-3']) {
    const state = medium(previous())
    state.fail = key
    await assert.rejects(start(state), /write failed/)
    assert(JSON.parse(state.raw).unit.version < 3)
    state.fail = undefined
    const host = await start(state)
    assert.equal(JSON.parse(state.raw).unit.version, 3)
    assert.deepEqual(JSON.parse(state.raw).tables.sessions, { main: expected, other })
    assert.deepEqual(JSON.parse(JSON.parse(state.raw).global).templates[0].sections, custom.sections)
    await host.close()
  }
})

test('只有默认预设或未写入全局值的旧库可直接完成版本标记', async () => {
  for (const global of [null, 'standard', JSON.stringify({ preset: 'review', models: [model] })]) {
    const state = medium({ ...previous(), global, tables: { sessions: {} } })
    const host = await start(state)
    assert.equal(JSON.parse(state.raw).global, global ?? '')
    assert.equal(JSON.parse(state.raw).unit.version, 3)
    await host.close()
  }
})

test('阶段超过普通事件上限时可保存并重新载入，累计值允许高于明细条数', async () => {
  const state = medium({ unit: { name: 'dsh_nexus', version: 3 }, global: '', tables: {} })
  const data = await openStorage(state)
  const events = Array.from({ length: activityLimits.events + 1 }, (_, start) => ({
    agentId: 'main', taskId: 'main:1', label: '检查', tool: 'nexus_tasks', phase: '测试', start, end: start + 1,
  }))
  const snapshot = { counts: { 测试: events.length + 1 }, durations: { 测试: events.length + 1 },
    events, workers: [], files: [], passed: 0, failed: 0, pending: 0 }
  await data.table('activities').put('main', snapshot)
  await data.close()
  const reopened = await openStorage(state)
  assert.deepEqual(reopened.table('activities').get('main'), snapshot)
  await reopened.close()
})

test('删除旧通配规则对任务上报的推断，重启保留独立工具记录', async () => {
  const old = { id: 'audit', name: '核查', color: '#abcdef', tools: ['*'], paths: [], commands: [] }
  const board = { ...defaultBoard, phases: [old], repeatEnabled: true, repeatLimit: 1, streakEnabled: true, streakLimit: 1,
    testShareEnabled: true, testShareLimit: 0.1, idleGapMs: 100, stabilityPatterns: ['*--soak*'] }
  const profile = { ...book.profiles[0], board, templateBindings: { alert: 'round' } }
  const { description, ...view } = ready
  const state = medium({ unit: { name: 'dsh_nexus', version: 2 },
    global: JSON.stringify({ ...book, profiles: [profile], templates: [view] }), tables: {
      sessions: { main: { ...expected, board, templateOverride: 'brief' } },
      activities: { main: { counts: { audit: 2 }, durations: { audit: 60 }, phaseNames: { audit: old.name },
        events: [{ tool: 'nexus_tasks', agentId: 'main', label: 'nexus_tasks', phase: 'audit', start: 0, end: 10 },
          { tool: 'bash', agentId: 'main', label: 'test', phase: 'audit', start: 10, end: 60,
            verification: true, outcome: 'passed', attempt: 'repeat', repeatCount: 3 }],
        workers: [], files: [], warning: true, hints: [{ kind: 'repeat', count: 3, limit: 1 }],
        usage: { toolMs: 50, verificationMs: 50 }, passed: 1, failed: 0, pending: 0 } },
    } })
  const host = await start(state)
  const { tables, global } = JSON.parse(state.raw)
  assert.doesNotMatch(state.raw, /templateBindings|templateOverride|commands|paths|tools|abcdef|repeatEnabled|idleGapMs|stabilityPatterns/)
  const phases = [{ name: '核查', description: '核查' }]
  assert.deepEqual(tables.sessions.main.board, { phases })
  assert.deepEqual(JSON.parse(global).profiles[0].board, { phases })
  assert.deepEqual(tables.activities.main.counts, {})
  assert.deepEqual(tables.activities.main.events, [{ tool: 'bash', agentId: 'main', label: 'test', start: 10, end: 60,
    verification: true, outcome: 'passed' }])
  assert.doesNotMatch(JSON.stringify(tables.activities.main), /"(?:warning|hints|usage|attempt|repeatCount)":/)
  assert.equal(tables.activities.main.passed, 1)
  assert.equal(JSON.parse(global).templates[0].description, ready.name)
  await host.close()
  const raw = state.raw
  const restarted = await start(state)
  await restarted.close()
  assert.equal(state.raw, raw)
})
