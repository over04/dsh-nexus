import type { Telemetry } from '../activity.ts'
import type { PhaseDefinition } from '../phases.ts'
import type { CardNode, CardType, Content, Primitive, ReplyCard, Section, Template } from '../reply.ts'
import { bindingsFor, eventFor, isContainer, isControl, isTemplate } from '../templates.ts'
import type { Translate } from './models.ts'
import { outline } from './studio-model.ts'

export const labels = {
  summary: 'tplSummary', items: 'tplItems', files: 'tplFileGroup', comparison: 'tplComparison',
  metrics: 'tplMetricGroup', telemetry: 'tplActivity',
} as const
export const components = {
  stack: 'tplStack', row: 'tplRow', grid: 'tplGrid', group: 'tplGroup', fold: 'tplFold', divider: 'tplDivider',
  heading: 'tplHeading', text: 'tplText', badge: 'tplBadge', stat: 'tplStat', metrics: 'tplMetricGroup', list: 'tplList',
  table: 'tplTable', chart: 'tplChart', ring: 'tplRing', files: 'tplFilesChanged', phases: 'tplPhases', checks: 'tplChecks',
  rounds: 'tplRounds', tasks: 'tplTasks', agents: 'tplAgents', progress: 'tplTaskProgress', input: 'tplInput',
  textarea: 'tplTextarea', checkbox: 'tplCheckbox', select: 'tplSelect', choices: 'tplChoices', multi: 'tplMulti', submit: 'tplSubmit',
} as const satisfies Record<CardType, string>

// Crypto.randomUUID is unavailable when the client is served over a local network without TLS.
function randomId(prefix: string) {
  return prefix + '-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('')
}
export function newSection(t: Translate, kind: Primitive = 'items'): Section {
  return { id: randomId('section'), kind, title: t(labels[kind]), required: true, limit: kind === 'summary' ? 180 : 400 }
}

function copyNodes(rows: CardNode[], ids: Map<string, string>): CardNode[] {
  const relink = (path: string) => path.replace(/^blocks\.([^.]+)/, (match, key: string) => ids.has(key) ? 'blocks.' + ids.get(key) : match)
  return rows.map(row => {
    const node = { ...row, id: randomId('node') }
    if (row.bind) node.bind = relink(row.bind)
    if (row.when) node.when = { ...row.when, bind: relink(row.when.bind) }
    if (row.children) node.children = copyNodes(row.children, ids)
    return node
  })
}

export function newTemplate(t: Translate, source?: Template, mode: Template['mode'] = 'display'): Template {
  const id = randomId('custom')
  const name = source ? t('tplCopyName').replace('{name}', () => source.name.slice(0, 54)) : t('tplUntitled')
  if (source) {
    const sections = source.sections.map(row => ({ ...row, id: randomId('section') }))
    const ids = new Map(source.sections.map((row, i) => [row.id, sections[i].id]))
    return { id, name, description: source.description, mode: source.mode, sections, ui: copyNodes(structuredClone(source.ui), ids) }
  }
  if (mode === 'interactive') return { id, name, description: '', mode, sections: [], ui: [
    { id: randomId('node'), type: 'heading', bind: 'question' },
    { id: randomId('node'), type: 'choices', bind: 'options', event: 'select', required: true },
    { id: randomId('node'), type: 'submit', event: 'confirm' },
  ] }
  const summary = newSection(t, 'summary')
  return { id, name, description: '', mode, sections: [summary],
    ui: [{ id: randomId('node'), type: 'heading', bind: 'blocks.' + summary.id + '.text' }] }
}

export function nextField(template: Template, type: CardType) {
  const used = new Set(outline(template.ui).map(({ node }) => node.field))
  let index = 1
  while (used.has(type + '-' + index)) index++
  return type + '-' + index
}
export function isChoice(type: CardType) { return type === 'choices' || type === 'select' || type === 'multi' }

export function newNode(t: Translate, template: Template, type: CardType): CardNode {
  const node: CardNode = { id: randomId('node'), type }
  const label = t(components[type])
  if (isContainer(type)) {
    node.children = []
    if (type === 'grid') node.style = { columns: 2 }
    if (type === 'fold' || type === 'group') node.title = label
  } else if (isControl(type)) {
    node.title = type === 'submit' ? t('tplConfirm') : label
    node.event = eventFor(type)
    if (type !== 'submit') {
      const extra = type === 'multi' || type === 'textarea' || outline(template.ui).some(({ node: n }) => n.event === node.event && !n.field)
      if (extra) node.field = nextField(template, type)
      if (isChoice(type)) {
        node.bind = 'options'
        if (!extra) node.required = true
      } else if (!extra) node.bind = type === 'checkbox' ? 'checked' : 'note'
    }
  } else if (type === 'heading' || type === 'text' || type === 'badge') node.text = label
  else if (type !== 'divider') {
    node.title = label
    const sources = bindingsFor(template, type)
    node.bind = sources.includes(type) ? type : sources[0]
  }
  return node
}

export function duplicateNode(template: Template, node: CardNode) {
  const [copy] = copyNodes([structuredClone(node)], new Map())
  const scope = { ...template, ui: [...template.ui, copy] }
  for (const { node: child } of outline([copy])) {
    if (!isControl(child.type) || child.type === 'submit') continue
    child.field = nextField(scope, child.type)
    if (!isChoice(child.type)) delete child.bind
  }
  return copy
}

export function setRole(template: Template, node: CardNode, extra: boolean): CardNode {
  const { field, bind, options, ...base } = node
  if (extra) return { ...base, field: field ?? nextField(template, node.type),
    ...(isChoice(node.type) ? options ? { options } : { bind: 'options' } : {}) }
  if (isChoice(node.type)) return { ...base, bind: 'options', required: true }
  return { ...base, bind: node.type === 'checkbox' ? 'checked' : 'note' }
}

export function canInsert(template: Template, type: CardType) {
  if (isControl(type)) return template.mode === 'interactive' && (type !== 'submit' || !outline(template.ui).some(e => e.node.type === 'submit'))
  return type === 'divider' || isContainer(type) || !!bindingsFor(template, type).length
}

export function bindingName(t: Translate, template: Template, path: string) {
  const fields: Record<string, Parameters<Translate>[0]> = {
    title: 'tplHeading', text: 'tplText', status: 'tplStatus', summary: 'tplSummary', count: 'tplCount', reason: 'tplReason',
    progress: 'tplTaskProgress', metrics: 'tplMetricGroup', files: 'tplFilesChanged', phases: 'tplPhases', rounds: 'tplRounds',
    tasks: 'tplTasks', agents: 'tplAgents', question: 'tplQuestion', context: 'tplContextField', taskId: 'tplId',
    options: 'tplOptionsField', note: 'tplNote', checked: 'tplCheckField', index: 'tplIndex', passed: 'tplPassed',
    failed: 'tplFailed', pending: 'tplPending', warning: 'tplWarn',
  }
  const parts = path.split('.')
  const section = parts[0] === 'blocks' && template.sections.find(row => row.id === parts[1])
  const key = fields[parts[parts.length - 1]]
  if (section) return section.title + (parts.length > 2 && key ? ' › ' + t(key) : '')
  return key ? t(key) : path
}

export function templateIssue(template: Template) {
  if (!template.name.trim()) return 'tplMissingName'
  if (!template.description.trim()) return 'tplMissingDescription'
  if (isTemplate({ ...template })) return
  const entries = outline(template.ui)
  if (template.mode === 'interactive') {
    const fields = entries.flatMap(({ node }) => node.field !== undefined ? [node.field] : [])
    if (fields.length > 16) return 'tplTooMany'
    if (new Set(fields).size !== fields.length || fields.some(key => !/^[a-z][a-z0-9-]{0,47}$/.test(key))) return 'tplBadField'
    if (entries.some(({ node }) => node.when && outline([node]).some(e => isControl(e.node.type)))) return 'tplTriggerHidden'
    if (entries.filter(({ node }) => node.bind === 'options' && !node.field && isChoice(node.type)).length !== 1
      || entries.filter(({ node }) => node.type === 'submit').length !== 1) return 'tplBadChoice'
    if (entries.some(({ node: n }) => n.options && (n.options.length > 12 || n.options.length !== new Set(n.options).size
      || n.options.some(opt => !opt.trim() || opt.trim() !== opt || opt.length > 80)))) return 'tplBadOptions'
  }
  return 'tplInvalid'
}

// Preview data is local to the editor. It is never saved with the template or sent as telemetry.
function sample(t: Translate, { kind, limit }: Section, telemetry: Telemetry): Content {
  // Reserve a character for the description when a title shares its block's budget.
  function take(text: string, reserve = 0) {
    const value = text.slice(0, Math.max(0, limit - reserve)).trim()
    limit -= value.length
    return value
  }
  switch (kind) {
    case 'summary': return { kind, text: take(t('tplExampleSummary')), status: t('done') }
    case 'items': return { kind, items: [{ title: take(t('tplExampleTitle'), 1), text: take(t('tplExampleText')), file: 'src/export.ts', line: 24 }] }
    case 'files': {
      const files = [{ kind: 'source', path: 'src/export.ts' }, { kind: 'test', path: 'tests/export.test.ts' },
        { kind: 'config', path: 'export.json' }] as const
      return { kind, files: files.filter(file => {
        if (file.path.length > limit) return false
        limit -= file.path.length
        return true
      }) }
    }
    case 'comparison': {
      const result: Content = { kind, rows: [{ title: take(t('tplExampleDate'), 1), text: take(t('tplExampleRecent')), status: 'recommended' }] }
      if (limit >= 2) result.rows.push({ title: take(t('tplExampleName'), 1), text: take(t('tplExampleLookup')), status: 'alternative' })
      return result
    }
    case 'metrics': {
      const metrics = [{ label: take(t('tplExampleRecords')), value: 24 }]
      if (limit) metrics.push({ label: take(t('tplExampleGroups')), value: 3 })
      return { kind, metrics }
    }
    case 'telemetry': return { kind, data: telemetry }
  }
}

function sampleTelemetry(phases: PhaseDefinition[] = []): Telemetry {
  return { counts: Object.fromEntries(phases.map(({ name }) => [name, 1])),
    durations: Object.fromEntries(phases.map(({ name }, i) => [name, (i + 1) * 60_000])),
    passed: 4, failed: 0, pending: 0, warning: false }
}

export function previewCard(t: Translate, template: Template, telemetry = sampleTelemetry()): ReplyCard {
  const blocks: Record<string, Content> = {}
  for (const row of template.sections) blocks[row.id] = sample(t, row, telemetry)
  return { template, blocks }
}

export function previewData(t: Translate, template: Template, phases?: PhaseDefinition[]) {
  const telemetry = sampleTelemetry(phases)
  const title = t('cardSampleTitle'), status = t('cardRunning'), summary = t('cardSampleTask')
  return {
    title, summary, status, count: 2, reason: t('cardSampleContext'), progress: 60,
    metrics: [{ label: t('tplFiles'), value: 3 }, { label: t('cardVerification'), value: 4 }],
    files: [{ path: 'src/profiles.ts', kind: 'source' }, { path: 'tests/settings.test.ts', kind: 'test' }],
    phases: telemetry, blocks: previewCard(t, template, telemetry).blocks,
    rounds: [{ turn: 2, title, summary, status, version: 2, duration: '12:00' }],
    tasks: [{ title: summary, status, turn: 2, version: 1 }], agents: [{ name: t('cardSampleAgent'), label: summary, status }],
    question: t('cardSampleQuestion'), context: t('cardSampleContext'), options: [
      { label: t('cardSamplePause'), description: t('cardSamplePauseDetail'), impact: [], recommended: true },
      { label: t('cardSampleDefault'), description: t('cardSampleDefaultDetail'), impact: [] },
    ],
  }
}
