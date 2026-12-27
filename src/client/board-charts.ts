import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from 'react'
import type { ActivityEvent, ActivityFile, Telemetry } from '../activity.ts'
import type { BoardSession } from '../dashboard.ts'
import { fileLocation } from '../file-path.ts'
import { defaultBoard } from '../phases.ts'
import type { BoardConfig } from '../phases.ts'
import { elapsed, share, telemetryAt } from './board-data.ts'
import type { SessionView } from './board-data.ts'
import { agentTimeline } from './board-timeline.ts'
import type { Translate } from './models.ts'
export { css } from './board-viz-style.ts'

export const zh = {
  vizGlobal: '全局阶段耗时', vizPhases: '阶段耗时', vizTotal: '累计耗时', vizFiles: '文档与文件占比', vizAllFiles: '全部文件',
  vizDocuments: '文档', vizSource: '源码', vizTests: '测试', vizOther: '其他', vizFile: '1 份', vizFileCount: '{n} 份',
  vizAgents: '代理时间轴', vizElapsed: '历时', vizPeak: '峰值并行', vizScroll: '代理时间轴，左右滚动查看',
  vizUnphased: '运行（未标阶段）', vizIdle: '空闲',
}
export const en: Record<keyof typeof zh, string> = {
  vizGlobal: 'Overall phase time', vizPhases: 'Phase time', vizTotal: 'Total time', vizFiles: 'File breakdown', vizAllFiles: 'All files',
  vizDocuments: 'Docs', vizSource: 'Source', vizTests: 'Tests', vizOther: 'Other', vizFile: '1 file', vizFileCount: '{n} files',
  vizAgents: 'Agent timeline', vizElapsed: 'Elapsed', vizPeak: 'Peak', vizScroll: 'Agent timeline, scroll horizontally',
  vizUnphased: 'Run (no phase)', vizIdle: 'Idle',
}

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

// Use the same palette positions in the trigger, anchor, charts and time axis.
// The full configuration fixes the colors even if a node reports only one of its phases.
const palette = [tones.active, tones.done, 'var(--dsw-alias-state-warn-primary)', 'var(--dsw-alias-state-done-primary)', 'var(--dsw-alias-state-error-primary)']
function phaseColors(data: Pick<Telemetry, 'durations'>, config: BoardConfig = defaultBoard) {
  const names = new Set([...config.phases.map(p => p.name), ...Object.keys(data.durations)])
  const colors = new Map<string, string>()
  for (const name of names) {
    const i = colors.size, base = palette[i % palette.length]
    const next = palette[(i + 1) % palette.length]
    const mix = Math.floor(i / palette.length) * 27 % 100
    colors.set(name, mix ? `color-mix(in srgb, ${next} ${mix}%, ${base})` : base)
  }
  return colors
}

export function phaseTone(name: string, data: Pick<Telemetry, 'durations'>, config?: BoardConfig) {
  return phaseColors(data, config).get(name) ?? tones.muted
}

export function phaseSlices(session: BoardSession, events: ActivityEvent[], now: number) {
  const { activity, config } = session
  // Identity selects the lifetime snapshot. A node may contain the same event via multiple children.
  const data = telemetryAt(activity, events === activity.events ? events : [...new Set(events)], now)
  const colors = phaseColors(activity, config)
  return phaseOrder(data, config).filter(name => data.durations[name] > 0).map(name => ({
    id: name, label: name, value: data.durations[name], color: colors.get(name)!,
  }))
}

const categories = ['vizDocuments', 'vizSource', 'vizTests', 'vizOther'] as const
export function fileSlices(files: ActivityFile[]) {
  const unique = new Map<string, ActivityFile['kind']>()
  for (const file of files) if (file.path) unique.set(fileLocation(file.path).key, file.kind)
  const counts = categories.map(() => 0)
  for (const [path, kind] of unique) {
    const index = /\.(md|mdx|rst|txt|pdf|docx?)$/i.test(path) ? 0 : kind === 'source' ? 1 : kind === 'test' ? 2 : 3
    counts[index]++
  }
  return categories.flatMap((id, i) => counts[i] ? [{ id, value: counts[i], color: palette[i] }] : [])
}

interface DonutProps {
  t: Translate; view: SessionView; events: ActivityEvent[]; now: number; global?: boolean
  phase?: string; onPhase?(phase: string): void
}
interface TimelineProps {
  t: Translate; view: SessionView; now: number; phase: string; openAgent(id: string): void; openTask(taskId: string): void
}
interface ChartProps extends Pick<DonutProps, 'phase' | 'onPhase'> {
  kind: 'global' | 'node' | 'files'; title: string; totalLabel: string; extra?: ReactNode
  parts: ReturnType<typeof phaseSlices>; format(value: number): string
}

const pie = 'M10 3a9 9 0 1 0 11 11H10V3ZM14 2.5V10h7.5A9.3 9.3 0 0 0 14 2.5Z'
const lanes = 'M3 3v17h18M7 6h7m-4 5h10M7 16h5'

export function createCharts(React: typeof import('react')) {
  const h = React.createElement
  function ring(phases: string[], data: Pick<Telemetry, 'durations'>, config?: BoardConfig) {
    if (!phases.length) return null
    const colors = phaseColors(data, config)
    const total = Object.values(data.durations).reduce((sum, value) => sum + value, 0)
    let offset = 0
    return h('svg', { className: 'nexus-board-ring', 'aria-hidden': true, viewBox: '0 0 100 100', fill: 'none', strokeWidth: 10 },
      h('circle', { cx: 50, cy: 50, r: 44, stroke: 'var(--dsw-alias-border-l2)' }),
      total > 0 && phases.map(name => {
        const from = offset, arc = (data.durations[name] ?? 0) * 100 / total
        offset += arc
        return arc > 0 && h('circle', { key: name, cx: 50, cy: 50, r: 44, pathLength: 100, transform: 'rotate(-90 50 50)',
          stroke: colors.get(name), strokeDasharray: `${arc} ${100 - arc}`, strokeDashoffset: -from })
      }))
  }

  function heading(path: string, title: string, ...extra: ReactNode[]) {
    return h('div', { className: 'nx-viz-heading' }, h('h3', null,
      h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.65,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: path })), title), ...extra)
  }

  function Chart({ kind, title, totalLabel, parts, format, extra, phase, onPhase }: ChartProps) {
    const [local, select] = React.useState('')
    const [preview, show] = React.useState('')
    const selected = phase ?? local
    const current = parts.find(row => row.id === preview) ?? parts.find(row => row.id === selected)
    const total = parts.reduce((sum, part) => sum + part.value, 0)
    const value = format(current?.value ?? total)
    function actions(id: string) {
      return {
        onPointerEnter: (e: PointerEvent) => { if (e.pointerType !== 'touch') show(id) },
        onPointerLeave: () => show(''),
        onClick: () => { show(''); (onPhase ?? select)(selected === id ? '' : id) },
      }
    }
    let offset = 0
    const slices = parts.map(part => {
      const ratio = part.value * 100 / total, gap = part.value === total ? 0 : Math.min(1.05, ratio * .12)
      const from = offset + gap / 2
      offset += ratio
      return { ...part, ratio, gap, from, lit: current?.id === part.id }
    })
    return h('section', { className: 'nx-viz', 'data-chart': kind, 'aria-label': title }, heading(pie, title, extra),
      h('div', { className: 'nx-viz-split' },
        h('div', { className: 'nx-viz-dial' },
          h('svg', { viewBox: '0 0 120 120', 'aria-hidden': true }, slices.map(({ id, ratio, gap, from, color, lit }) =>
            h('circle', { key: id, 'data-slice': id, 'data-lit': lit, 'data-dim': !!current && !lit, ...actions(id),
              cx: 60, cy: 60, r: 48.5, fill: 'none', stroke: color, strokeWidth: 18, pathLength: 100,
              strokeDasharray: `${ratio - gap} ${100 - ratio + gap}`, strokeDashoffset: -from }))),
          h('div', { className: 'nx-viz-readout' }, h('b', { 'data-long': value.length > 6 }, value), h('small', null, current?.label ?? totalLabel))),
        h('div', { className: 'nx-viz-key' }, slices.map(({ id, label, value, color, ratio, lit }) =>
          h('button', { type: 'button', key: id, title: label, 'data-phase': kind === 'files' ? undefined : id,
            'aria-pressed': selected === id, 'data-lit': lit, ...actions(id), onFocus: () => show(id), onBlur: () => show(''),
            style: { '--nx-viz-tone': color, '--nx-viz-share': ratio + '%' } as CSSProperties },
          h('i'), h('span', null, label), h('em'), h('time', null, format(value)), h('strong', null, share(value, total)))))))
  }

  function Donut({ t, view, events, now, global, phase, onPhase }: DonutProps) {
    const parts = phaseSlices(view.session, events, now)
    if (!parts.length) return null
    return h(Chart, { kind: global ? 'global' : 'node', parts, format: elapsed, phase, onPhase,
      title: t(global ? 'vizGlobal' : 'vizPhases'), totalLabel: t('vizTotal'),
      extra: global && view.total > 0 && h('small', null, t('boardCompleted'), h('b', null, `${view.done} / ${view.total}`)) })
  }

  function FilePie({ t, files }: { t: Translate; files: ActivityFile[] }) {
    const parts = fileSlices(files).map(row => ({ ...row, label: t(row.id) }))
    if (!parts.length) return null
    return h(Chart, { kind: 'files', title: t('vizFiles'), totalLabel: t('vizAllFiles'), parts,
      format: n => n === 1 ? t('vizFile') : t('vizFileCount').replace('{n}', String(n)) })
  }

  function Timeline({ t, view, now, phase, openAgent, openTask }: TimelineProps) {
    const timeline = React.useMemo(() => agentTimeline(view.session, now, view.runs), [view.session, view.runs, now])
    const drag = React.useRef<{ id: number; start: number; offset: number } | null>(null)
    const moved = React.useRef(false)
    const [dragging, setDragging] = React.useState(false)
    if (!timeline) return null
    const { root, rows, start, end, step, width, peak, ticks } = timeline
    const colors = phaseColors(view.session.activity, view.session.config)
    const span = end - start
    const inset = step < 1000 || span >= 86400000 ? 40 : step < 60000 ? 28 : 19
    const percent = (ms: number) => `${100 * ms / Math.max(1, span)}%`
    const address = (id: string) => id === root ? view.session.id : id
    function tick(time: number) {
      const date = new Date(time)
      if (step < 1000) return `${clock(time)}.${String(date.getMilliseconds()).padStart(3, '0')}`
      const short = clock(time).slice(0, 5)
      if (span >= 86400000) return `${date.getMonth() + 1}/${date.getDate()} ${short}`
      return step < 60000 ? clock(time) : short
    }
    function down(e: PointerEvent<HTMLDivElement>) {
      moved.current = false
      const el = e.currentTarget
      if (e.pointerType !== 'mouse' || e.button !== 0 || e.clientY >= el.getBoundingClientRect().top + el.clientHeight) return
      drag.current = { id: e.pointerId, start: e.clientX, offset: el.scrollLeft }
    }
    function finish(e: PointerEvent<HTMLDivElement>) {
      if (drag.current?.id !== e.pointerId) return
      drag.current = null
      setDragging(false)
    }
    function move(e: PointerEvent<HTMLDivElement>) {
      const point = drag.current
      if (point?.id !== e.pointerId) return
      if (!(e.buttons & 1)) return finish(e)
      const dx = e.clientX - point.start
      if (!moved.current) {
        if (Math.abs(dx) < 4) return
        e.currentTarget.setPointerCapture(e.pointerId)
        moved.current = true
        setDragging(true)
      }
      e.currentTarget.scrollLeft = point.offset - dx
    }
    function scrollKey(e: KeyboardEvent<HTMLDivElement>) {
      const el = e.currentTarget
      const offset = e.key === 'ArrowLeft' ? el.scrollLeft - 78 : e.key === 'ArrowRight' ? el.scrollLeft + 78
        : e.key === 'Home' ? 0 : e.key === 'End' ? el.scrollWidth : undefined
      if (offset === undefined) return
      e.preventDefault()
      el.scrollLeft = offset
    }
    function guard(e: MouseEvent) {
      if (moved.current && e.detail) { e.preventDefault(); e.stopPropagation() }
      moved.current = false
    }
    const title = t('vizAgents')
    const unphased = t('vizUnphased')
    return h('section', { className: 'nx-viz-time', 'aria-label': title },
      heading(lanes, title, h('small', null, t('vizElapsed'), h('b', null, elapsed(span))), h('small', null, t('vizPeak'), h('b', null, peak))),
      rows.some(row => row.bars.some(bar => !bar.phase)) && h('div', { className: 'nx-viz-legend' },
        h('i', { 'aria-hidden': true }), unphased, h('i', { 'aria-hidden': true }), t('vizIdle')),
      h('div', { className: 'nx-viz-tracks' },
        h('div', { className: 'nx-viz-names' }, rows.map(({ id, live }) =>
          h('button', { type: 'button', key: id, 'data-agent-id': id, 'data-main': id === root, 'data-live': live,
            title: live ? `${view.name(id)} · ${t('boardRunning')}` : view.name(id), 'aria-haspopup': 'dialog',
            onClick: () => openAgent(address(id)) }, view.name(id)))),
        h('div', { className: 'nx-viz-scroll', role: 'region', tabIndex: 0, 'aria-label': t('vizScroll'), 'data-dragging': dragging,
          onPointerDown: down, onPointerMove: move, onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish,
          onClickCapture: guard, onKeyDown: scrollKey },
        h('div', { className: 'nx-viz-sheet', style: { width, '--nx-viz-inset': `${inset}px`,
          '--nx-viz-step': span ? percent(step) : '100%' } as CSSProperties },
          h('div', { className: 'nx-viz-grid' }, rows.map(({ id, bars }) =>
            h('div', { key: id, className: 'nx-viz-lane', 'data-agent-id': id }, bars.map((bar, i) => {
              const { taskId, phase: name, start: from, end: to } = bar
              const label = [view.name(id), bar.label, name ?? unphased, `${clock(from)}–${clock(to)}`, elapsed(to - from)].filter(Boolean).join(' · ')
              return h('button', { type: 'button', className: 'nx-viz-bar', key: `${from}:${i}`, 'data-task-id': taskId,
                'data-phase': name, 'data-dim': !!phase && phase !== name, 'aria-label': label, title: label, 'aria-haspopup': 'dialog',
                'data-before': bars[i - 1]?.end === from && bars[i - 1]?.taskId === taskId,
                'data-after': bars[i + 1]?.start === to && bars[i + 1]?.taskId === taskId,
                style: { left: percent(from - start), width: percent(to - from) },
                onClick: () => taskId ? openTask(taskId) : openAgent(address(id)) },
              h('i', { style: name ? { backgroundColor: colors.get(name) ?? tones.active } : undefined }))
            })))),
          h('div', { className: 'nx-viz-axis', 'aria-hidden': true }, ticks.map(at =>
            h('span', { key: at, style: { left: percent(at - start) } }, tick(at))))))))
  }
  return { ring, Donut, Timeline, FilePie }
}
