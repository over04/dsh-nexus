import type { Content, Primitive, ReplyCard, Section, Template } from '../reply.ts'
import { sectionLimits } from '../templates.ts'
import type { Translate } from './models.ts'

export const labels = {
  summary: 'tplSummary', items: 'tplItems', files: 'tplFileGroup', comparison: 'tplComparison',
  metrics: 'tplMetricGroup', telemetry: 'tplActivity',
} as const

// Template keys must also work over HTTP on a local network.
function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}
function sectionId() { return 'section-' + randomId() }
export function newSection(t: Translate, kind: 'items' | 'summary' = 'items'): Section {
  return { id: sectionId(), kind, title: t(labels[kind]), required: true, limit: kind === 'summary' ? 180 : 400 }
}

export function newTemplate(t: Translate, source?: Template): Template {
  return {
    id: 'custom-' + randomId(),
    name: source ? t('tplCopyName').replace('{name}', () => source.name.slice(0, 54)) : t('tplUntitled'),
    sections: source ? source.sections.map(row => ({ ...row, id: sectionId() })) : [newSection(t, 'summary')],
  }
}

export function moveSection(rows: Section[], from: number, to: number) {
  if (from === to || !rows[from] || !rows[to]) return rows
  const result = rows.slice()
  result.splice(from, 1)
  result.splice(to, 0, rows[from])
  return result
}

export function changeKind(t: Translate, row: Section, kind: Primitive): Section {
  const title = row.title === t(labels[row.kind]) ? t(labels[kind]) : row.title
  const { highlight, ...base } = row
  const { min, max } = sectionLimits(kind)
  return { ...base, title, kind, limit: Math.min(max, Math.max(row.limit, min)) }
}

// Preview data is local to the editor. It is never saved with the template or sent as telemetry.
function sample(t: Translate, { kind, limit }: Section): Content {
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
    case 'telemetry': return { kind, data: { counts: { research: 3, execute: 5, test: 2 },
      durations: { research: 8500, execute: 21000, test: 5500 }, passed: 2, failed: 0, pending: 0, warning: false } }
  }
}

export function previewCard(t: Translate, template: Template): ReplyCard {
  const blocks: Record<string, Content> = {}
  for (const row of template.sections) blocks[row.id] = sample(t, row)
  return { template, blocks }
}
