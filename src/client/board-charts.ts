import type { Activity, ActivityEvent, Telemetry } from '../activity.ts'
import { defaultBoard } from '../phases.ts'
import type { BoardConfig } from '../phases.ts'
import { elapsed, share } from './board-data.ts'
import { concurrency } from './board-timeline.ts'
import type { Translate } from './models.ts'

export const tones = {
  active: 'var(--dsw-alias-state-business-primary)', done: 'var(--dsw-alias-state-success-primary)',
  test: 'var(--dsw-alias-state-warn-primary)', muted: 'var(--dsw-alias-label-secondary)',
}

export function clock(timestamp: number) {
  const d = new Date(timestamp)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
}

export interface PhaseStyle { id: string; name: string; color: string }
export function phasePalette(t: Translate, activity: Activity, config: BoardConfig = defaultBoard) {
  const list = new Map<string, PhaseStyle>()
  const ids = new Set([...config.phases.map(p => p.id), ...Object.keys(activity.phaseNames ?? {}),
    ...Object.keys(activity.counts).filter(id => activity.counts[id])])
  for (const id of ids) {
    const phase = config.phases.find(p => p.id === id)
    const builtin = defaultBoard.phases.find(p => p.id === id)
    const label = activity.phaseNames?.[id] ?? phase?.name ?? id
    const color = activity.phaseColors?.[id] ?? phase?.color ?? tones.muted
    const local = id === 'research' ? t('boardResearch') : id === 'execute' ? t('boardExecute') : t('boardTest')
    const tone = id === 'research' ? tones.active : id === 'execute' ? tones.done : tones.test
    list.set(id, { id, name: builtin?.name === label ? local : label, color: builtin?.color === color ? tone : color })
  }
  return list
}

type Palette = Map<string, PhaseStyle>
interface ChartProps {
  t: Translate; palette: Palette; data: Telemetry; events: ActivityEvent[]; now: number
  idleGapMs: number; phase: string; choosePhase(id: string): void
}

export function createCharts(React: typeof import('react')) {
  const h = React.createElement
  function ring(palette: Palette, data: Telemetry) {
    const total = Object.values(data.durations).reduce((sum, value) => sum + value, 0)
    let offset = 0
    return h('svg', { className: 'nexus-board-ring', 'aria-hidden': true, viewBox: '0 0 100 100', fill: 'none', strokeWidth: 10 },
      h('circle', { cx: 50, cy: 50, r: 44, stroke: 'var(--dsw-alias-border-l2)' }),
      total > 0 && [...palette.values()].map(({ id, color }) => {
        const from = offset, arc = (data.durations[id] ?? 0) * 100 / total
        offset += arc
        return arc > 0 && h('circle', { key: id, cx: 50, cy: 50, r: 44, pathLength: 100, transform: 'rotate(-90 50 50)',
          stroke: color, strokeDasharray: `${arc} ${100 - arc}`, strokeDashoffset: -from })
      }))
  }

  function Summary({ t, palette, data, events, now, idleGapMs, phase, choosePhase }: ChartProps) {
    const total = Object.values(data.durations).reduce((sum, value) => sum + value, 0)
    const timeline = React.useMemo(() => concurrency(events, now, idleGapMs), [events, now, idleGapMs])
    const { bars, breaks, start, end, saved, peak } = timeline
    const description = [t('boardPeak'), peak, clock(start), '–', clock(end)].join(' ')
    return h('div', { className: 'nexus-board-insights' },
      h('div', { className: 'nx-distribution' },
        h('div', { className: 'nx-doughnut' }, ring(palette, data), t('boardWork'), h('strong', null, elapsed(total))),
        h('div', { className: 'nx-legend' }, [...palette.values()].map(item => {
          const time = data.durations[item.id] ?? 0
          return h('button', { type: 'button', key: item.id, className: 'nx-plain', 'aria-pressed': phase === item.id,
            onClick: () => choosePhase(phase === item.id ? '' : item.id) },
          h('span', { className: 'nexus-truncate', title: item.name }, h('i', { className: 'nx-dot', style: { backgroundColor: item.color } }), item.name),
          h('span', null, elapsed(time)), h('span', null, share(time, total)))
        }))),
      peak > 0 && h('div', { className: 'nx-timeline' },
        h('div', { className: 'nx-inline' }, h('strong', null, t('boardTimeline')), h('span', null, t('boardPeak')),
          saved > 0 && h('span', { className: 'nx-pill' }, t('boardSaved').replace('{n}', elapsed(saved)))),
        h('div', { className: 'nx-chart', role: 'img', 'aria-label': description },
          h('span', { className: 'nx-axis-y' }, h('span', null, peak), h('span', null, 0)),
          h('div', { className: 'nx-bars' }, bars.map((bar, index) => {
            if (!bar) return h('span', { key: index })
            const labels = [...bar.phases].map(([id, count]) => `${palette.get(id)?.name ?? id} ${count}`)
            return h('span', { key: index, title: [clock(bar.at), ...labels].join(' · ') },
              [...palette.values()].map(item => {
                const count = bar.phases.get(item.id) ?? 0
                return count > 0 && h('i', { key: item.id, style: { height: `${100 * count / peak}%`, backgroundColor: item.color } })
              }))
          }), breaks.map(gap => h('i', { key: gap.start, className: 'nx-break', style: { left: `${gap.position}%` },
            title: `${clock(gap.start)} – ${clock(gap.end)}` }, '//')))),
        h('div', { className: 'nx-axis-x' }, timeline.ticks.map((at, i) => h('span', { key: i }, clock(at))))))
  }
  return { ring, Summary }
}
