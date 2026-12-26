import { phases } from './activity.ts'
import type { Telemetry } from './activity.ts'
import type { Content, ReplyCard, Section } from './reply.ts'
import { isTemplate, record } from './templates.ts'

function text(value: unknown, limit: number): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= limit
}
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}
function location(row: Record<string, unknown>) {
  return row.line === undefined || (finite(row.line) && Number.isSafeInteger(row.line) && row.line > 0)
}
export function isTelemetry(value: unknown): value is Telemetry {
  if (!record(value)) return false
  const { counts, durations, warning, passed, failed, pending } = value
  return record(counts) && record(durations) && phases.every(p => finite(counts[p]) && finite(durations[p]))
    && typeof warning === 'boolean' && [passed, failed, pending].every(finite)
}

// The same bounds apply to model input and to cards restored from history.
export function isContent(value: unknown, section: Section): value is Content {
  if (!record(value) || value.kind !== section.kind) return false
  const { limit } = section
  switch (section.kind) {
    case 'summary': return text(value.text, Math.min(limit, 240)) && (value.status === undefined || text(value.status, 24))
    case 'telemetry': return isTelemetry(value.data)
    case 'files': return Array.isArray(value.files) && value.files.length <= 100 && value.files.every(f => record(f)
      && text(f.path, 1024) && location(f) && (f.kind === 'source' || f.kind === 'test' || f.kind === 'config'))
      && value.files.reduce((sum, f) => sum + f.path.length, 0) <= limit
    case 'items': return Array.isArray(value.items) && value.items.length > 0 && value.items.length <= 16
      && value.items.every(row => record(row) && text(row.title, 96) && text(row.text, limit) && location(row)
        && (row.file === undefined ? row.line === undefined : text(row.file, 1024))
        && ['chosen', 'alternatives', 'reason'].every(k => row[k] === undefined || text(row[k], 800))
        && (row.code === undefined || text(row.code, 4000)))
      && value.items.reduce((sum, row) => sum + row.title.length + row.text.length, 0) <= limit
    case 'comparison': return Array.isArray(value.rows) && value.rows.length > 0 && value.rows.length <= 12
      && value.rows.every(row => record(row) && text(row.title, 96) && text(row.text, limit)
        && (row.status === 'recommended' || row.status === 'alternative' || row.status === 'excluded'))
      && value.rows.reduce((sum, row) => sum + row.title.length + row.text.length, 0) <= limit
    case 'metrics': return Array.isArray(value.metrics) && value.metrics.length > 0 && value.metrics.length <= 16
      && value.metrics.every(row => record(row) && text(row.label, 64) && Number.isFinite(row.value)
        && (row.unit === undefined || text(row.unit, 24)))
      && value.metrics.reduce((sum, row) => sum + row.label.length + (row.unit?.length ?? 0), 0) <= limit
  }
}

export function isCard(value: unknown): value is ReplyCard {
  if (!record(value) || !isTemplate(value.template) || !record(value.blocks)) return false
  const { template, blocks } = value
  return template.sections.every(s => Object.hasOwn(blocks, s.id) ? isContent(blocks[s.id], s) : !s.required)
}

export function cardFromMeta(meta: unknown): ReplyCard | undefined {
  return record(meta) && meta.nexusDelivery === 1 && isCard(meta.card) ? meta.card : undefined
}

export const cardText = { cardNoFiles: '无涉及文件', cardRecommended: '推荐', cardAlternative: '备选', cardExcluded: '排除',
  cardPassed: '通过 {n}', cardFailed: '失败 {n}', cardPending: '未确认 {n}', cardNoChecks: '无验证记录' }

export function plainReply(card: ReplyCard, t: (key: keyof typeof cardText) => string = key => cardText[key]) {
  const status = { recommended: 'cardRecommended', alternative: 'cardAlternative', excluded: 'cardExcluded' } as const
  const location = (path: string, line?: number) => line ? path + ':' + line : path
  return card.template.sections.flatMap(({ id, title }) => {
    const b = card.blocks[id]
    if (!b) return []
    const lines = () => {
      switch (b.kind) {
        case 'summary': return [b.status ? '**' + b.status + '**  ' + b.text : b.text]
        case 'items': return b.items.map(r => `- **${r.title}**  ${r.text}${r.file ? ' (' + location(r.file, r.line) + ')' : ''}`)
        case 'files': return b.files.length ? b.files.map(f => '- ' + location(f.path, f.line)) : [t('cardNoFiles')]
        case 'metrics': return b.metrics.map(m => `- ${m.label}  ${m.value}${m.unit ?? ''}`)
        case 'comparison': return b.rows.map(r => `- **${r.title}**  [${t(status[r.status])}] ${r.text}`)
        case 'telemetry': {
          const { passed, failed, pending } = b.data
          if (!passed && !failed && !pending) return [t('cardNoChecks')]
          return [t('cardPassed').replace('{n}', String(passed)), t('cardFailed').replace('{n}', String(failed)),
            t('cardPending').replace('{n}', String(pending))].map(label => '- ' + label)
        }
      }
    }
    const content = lines()
    return content.length ? ['**' + title + '**\n' + content.join('\n')] : []
  }).join('\n\n')
}
