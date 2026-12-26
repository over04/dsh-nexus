import type { CardNode } from '../reply.ts'
import { defaultBoard } from '../phases.ts'
import { isTelemetry } from '../card-data.ts'
import { record } from '../templates.ts'
import { duration, elapsed, share } from './board-data.ts'
import type { Translate } from './models.ts'

interface Datum { label: string; value: number; unit?: string; color?: string }
const palette = ['business', 'success', 'warn', 'error'].map(tone => `var(--dsw-alias-state-${tone}-primary)`)
const color = (row: Datum, i: number) => row.color ?? palette[i % palette.length]

export function createGraphics(React: typeof import('react')) {
  const h = React.createElement
  return function graphic(node: CardNode, value: unknown, t: Translate) {
    if (node.type === 'progress') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) return null
      return h('div', { className: 'nexus-card-progress' },
        h('progress', { value, max: 100, 'aria-label': node.title ?? t('cardProgress') }), h('b', null, Math.round(value * 10) / 10 + '%'))
    }
    const data = isTelemetry(value) ? value : undefined
    if (node.type === 'checks') {
      if (!data) return null
      const checks = [['cardPassed', 'passed'], ['cardFailed', 'failed'], ['cardPending', 'pending']] as const
      const badges = checks.flatMap(([key, kind]) => data[kind] ? [h('span', { key, className: 'nexus-reply-badge', 'data-tone': kind },
        t(key).replace('{n}', String(data[kind])))] : [])
      return h('div', { className: 'nexus-reply-checks', role: 'group', 'aria-label': t('cardVerification') },
        badges.length ? badges : t('cardNoChecks'))
    }
    const rows: Datum[] = []
    if (data) {
      const labels = ['cardResearch', 'cardExecute', 'cardTest'] as const
      const order = Object.keys(data.phaseNames ?? data.durations)
      for (const key of new Set([...order, ...Object.keys(data.durations)])) {
        const elapsed = data.durations[key]
        if (elapsed === undefined || !elapsed && (node.hideEmpty || !order.includes(key))) continue
        const index = defaultBoard.phases.findIndex(p => p.id === key)
        const defaults = defaultBoard.phases[index], name = data.phaseNames?.[key]
        const label = defaults && (!name || name === defaults.name) ? t(labels[index]) : name ?? key
        const selected = data.phaseColors?.[key]
        const tone = defaults && (!selected || selected === defaults.color) ? palette[index] : selected
        rows.push({ label, value: elapsed, color: tone })
      }
    } else if (Array.isArray(value)) {
      for (const item of value.slice(0, 100)) {
        if (!record(item) || typeof item.label !== 'string' || typeof item.value !== 'number' || !Number.isFinite(item.value)) continue
        rows.push({ label: item.label, value: item.value, unit: typeof item.unit === 'string' ? item.unit : undefined })
      }
    }
    if (!rows.length) return data ? h('span', { className: 'nexus-card-muted' }, t('cardNoEvents')) : null
    if (node.type === 'metrics') return h('dl', { className: 'nexus-reply-metrics', style: node.style?.columns
      ? { gridTemplateColumns: `repeat(${node.style.columns},minmax(0,1fr))` } : undefined },
      rows.map(({ label, value, unit }, i) => h('div', { key: i }, h('dt', null, label), h('dd', null, value, unit && h('small', null, unit)))))
    const format = data ? node.format === 'short' ? duration : elapsed : (n: number) => String(n)
    const total = rows.reduce((sum, r) => sum + r.value, 0)
    const comparable = Number.isFinite(total) && rows.every(r => r.value >= 0 && r.unit === rows[0].unit)
    const chart = node.type === 'chart' ? 'bars' : node.chart ?? 'ring'
    const ring = chart === 'ring' && comparable && total > 0
    const bars = chart === 'bars' || chart === 'ring' && !comparable
    const sum = comparable && node.showTotal !== false && (data || node.type === 'ring')
    const totalLabel = sum && h('span', { className: 'nexus-card-sum' }, data && t('cardToolTime'), h('b', null, format(total), rows[0].unit))
    const max = Math.max(...rows.map(r => Math.abs(r.value)))
    let offset = 0
    return h('div', { className: 'nexus-card-graph', role: 'group', 'aria-label': node.title ?? (data ? t('cardDuration') : t('tplMetrics')) },
      ring ? h('div', { className: 'nexus-card-ring' },
        h('svg', { viewBox: '0 0 100 100', 'aria-hidden': true }, rows.map((row, i) => {
          if (!row.value) return null
          const at = offset, width = row.value / total * 100
          offset += width
          return h('circle', { key: i, cx: 50, cy: 50, r: 44, fill: 'none', stroke: color(row, i), strokeWidth: 9, pathLength: 100,
            transform: 'rotate(-90 50 50)', strokeDasharray: `${width - Math.min(width / 8, width === 100 ? 0 : .45)} 100`, strokeDashoffset: -at })
        })), totalLabel) : totalLabel,
      h('div', { className: 'nexus-card-legend' }, rows.map((row, i) => h('div', { key: i },
        h('i', { style: { backgroundColor: color(row, i) } }), h('span', null, row.label),
        bars && h('span', { className: 'nexus-card-bar' }, h('span', { style: { width: (max ? Math.abs(row.value) / max * 100 : 0) + '%',
          backgroundColor: color(row, i) } })), h('b', null, format(row.value), row.unit),
        comparable && (!bars || data) && node.showRatio !== false && h('span', { className: 'nexus-card-ratio' }, share(row.value, total))))))
  }
}

export const graphicsCss = [
  '.nexus-card-progress,.nexus-card-graph,.nexus-card-legend>div{display:flex;align-items:center;gap:10px}.nexus-card-progress progress{height:8px;appearance:none;border:0;border-radius:8px;min-width:0;flex:1;background:var(--dsw-alias-bg-module-platform);accent-color:var(--dsw-alias-state-success-primary)}',
  '.nexus-card-progress progress::-webkit-progress-bar{background:transparent}.nexus-card-progress progress::-webkit-progress-value{border-radius:8px;background:var(--dsw-alias-state-success-primary)}',
  '.nexus-card-graph{flex-wrap:wrap;gap:14px 24px}.nexus-card-ring{position:relative;display:grid;place-items:center;width:116px;max-width:100%;margin-inline:auto}.nexus-card-ring svg{display:block;width:100%}.nexus-card-sum{display:grid;text-align:center;font-size:12px;color:var(--dsw-alias-label-secondary)}.nexus-card-ring .nexus-card-sum{position:absolute;max-width:76%}.nexus-card-sum b{font-size:15px}',
  '.nexus-card-legend{display:grid;gap:9px;flex:1 1 175px;min-width:0}.nexus-card-legend i{width:9px;height:9px;flex:none;border-radius:100%}.nexus-card-legend>div>span:nth-child(2){flex:1;min-width:0}.nexus-card-ratio{color:var(--dsw-alias-label-secondary);min-width:4.5em;text-align:end}.nexus-card-bar{flex:2;height:8px;border-radius:6px;background:var(--dsw-alias-bg-module-platform)}.nexus-card-bar>span{display:block;height:100%;border-radius:inherit}',
].join('')
