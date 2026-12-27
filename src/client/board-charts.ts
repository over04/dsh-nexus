import type { SyntheticEvent } from 'react'
import type { ActivityEvent, Telemetry } from '../activity.ts'
import { defaultBoard, phaseColor } from '../phases.ts'
import type { BoardConfig } from '../phases.ts'
import { concurrency } from './board-timeline.ts'
import type { Translate } from './models.ts'

export const tones = {
  active: 'var(--dsw-alias-state-business-primary)', done: 'var(--dsw-alias-state-success-primary)',
  muted: 'var(--dsw-alias-label-secondary)',
}

export function clock(timestamp: number) {
  const d = new Date(timestamp)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
}

export function phaseOrder(data: Pick<Telemetry, 'counts'>, config: BoardConfig = defaultBoard) {
  if (!config.phases.length) return []
  const names = new Set([...config.phases.map(p => p.name), ...Object.keys(data.counts)])
  return [...names].filter(name => data.counts[name] > 0)
}

export function createCharts(React: typeof import('react')) {
  const h = React.createElement
  function ring(phases: string[], data: Pick<Telemetry, 'durations'>) {
    if (!phases.length) return null
    const total = Object.values(data.durations).reduce((sum, value) => sum + value, 0)
    let offset = 0
    return h('svg', { className: 'nexus-board-ring', 'aria-hidden': true, viewBox: '0 0 100 100', fill: 'none', strokeWidth: 10 },
      h('circle', { cx: 50, cy: 50, r: 44, stroke: 'var(--dsw-alias-border-l2)' }),
      total > 0 && phases.map(name => {
        const from = offset, arc = (data.durations[name] ?? 0) * 100 / total
        offset += arc
        return arc > 0 && h('circle', { key: name, cx: 50, cy: 50, r: 44, pathLength: 100, transform: 'rotate(-90 50 50)',
          stroke: phaseColor(name), strokeDasharray: `${arc} ${100 - arc}`, strokeDashoffset: -from })
      }))
  }

  type TimelineProps = { t: Translate; events: ActivityEvent[]; now: number }
  function TimelineBody({ t, events, now }: TimelineProps) {
    const { bars, ticks, start, end, peak } = React.useMemo(() => concurrency(events, now), [events, now])
    if (!peak) return null
    const points = bars.map((bar, i) => {
      const active = bar && [...bar.phases.values()].reduce((sum, count) => sum + count, 0)
      return `${(i * 100 / Math.max(1, bars.length - 1)).toFixed(2)},${(24 - 22 * (active ?? 0) / peak).toFixed(2)}`
    }).join(' ')
    const label = `${t('boardPeak')} ${peak} · ${clock(start)} – ${clock(end)}`
    return h('div', { className: 'nx-time-chart' },
      h('svg', { viewBox: '0 0 100 26', preserveAspectRatio: 'none', role: 'img', 'aria-label': label },
        h('polyline', { points, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, vectorEffect: 'non-scaling-stroke' })),
      h('div', { className: 'nx-time-axis', 'aria-hidden': true }, ticks.map((time, i) => h('span', { key: i }, clock(time)))),
      h('p', null, t('boardPeak'), ' ', peak))
  }

  function Timeline(props: TimelineProps) {
    const [open, setOpen] = React.useState(false)
    if (!props.events.some(event => event.phase)) return null
    return h('details', { className: 'nx-session-timeline', onToggle: (e: SyntheticEvent<HTMLDetailsElement>) => setOpen(e.currentTarget.open) },
      h('summary', null, props.t('boardTimeline')), open && h(TimelineBody, props))
  }
  return { ring, Timeline }
}
