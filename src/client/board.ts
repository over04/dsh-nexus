import type { KeyboardEvent } from 'react'
import { phases } from '../activity.ts'
import type { Activity, ActivityEvent, ActivityWorker, Phase } from '../activity.ts'
import { duration, durationsAt, eventCount, indexActivity, share, timelineRange } from './board-data.ts'
import type { BoardData, Lane } from './board-data.ts'
import { createPresetMenu, nextRow } from './menu.ts'
import type { Translate } from './models.ts'

export { css } from './board-style.ts'

export const zh = {
  boardTitle: '任务看板', boardLive: '实时看板', boardEvents: '事件明细', boardFiles: '变更文件',
  boardOpen: '查看任务看板', boardActiveCount: '{count} 个子代理运行中', boardView: '查看看板',
  boardWarning: '测试密集', boardStreak: '连续测试', boardDistribution: '事件分布', boardTotal: '总事件',
  boardResearch: '研究', boardExecute: '执行', boardTest: '测试', boardPhase: '阶段',
  boardCount: '次数', boardShare: '占比', boardDuration: '耗时', boardTimeline: '阶段时间线',
  boardSourceFiles: '源码文件', boardTestFiles: '测试文件', boardOtherFiles: '其他文件',
  boardNewCount: '新建 {count} 个', boardNew: '新建', boardEdited: '已修改',
  boardWorkers: '子代理', boardRunning: '运行中', boardCompleted: '已完成', boardAborted: '已停止',
  boardError: '出错', boardLimit: '已达输出上限', boardRefusal: '已拒绝', boardVisit: '切窗',
  boardStop: '停止', boardStopping: '停止中…', boardStopError: '停止失败，请重试',
  boardAllAgents: '全部代理', boardAllPhases: '全部阶段', boardTruncated: '部分记录未显示',
  boardPassed: '通过', boardFailed: '失败', boardUnknown: '结果待确认', boardEmpty: '暂无任务记录',
  boardNoEvents: '暂无事件记录', boardNoMatches: '没有符合筛选条件的事件', boardNoFiles: '暂无文件变更',
}
export const en: Record<keyof typeof zh, string> = {
  boardTitle: 'Task board', boardLive: 'Overview', boardEvents: 'Events', boardFiles: 'Files',
  boardOpen: 'Open task board', boardActiveCount: 'Running workers: {count}', boardView: 'View board',
  boardWarning: 'Frequent testing', boardStreak: 'Repeated tests', boardDistribution: 'Event breakdown', boardTotal: 'Events',
  boardResearch: 'Research', boardExecute: 'Execution', boardTest: 'Testing', boardPhase: 'Phase',
  boardCount: 'Count', boardShare: 'Share', boardDuration: 'Time', boardTimeline: 'Phase timeline',
  boardSourceFiles: 'Source files', boardTestFiles: 'Test files', boardOtherFiles: 'Other files',
  boardNewCount: '{count} new', boardNew: 'New', boardEdited: 'Modified',
  boardWorkers: 'Workers', boardRunning: 'Running', boardCompleted: 'Completed', boardAborted: 'Stopped',
  boardError: 'Error', boardLimit: 'Output limit reached', boardRefusal: 'Refused', boardVisit: 'View',
  boardStop: 'Stop', boardStopping: 'Stopping…', boardStopError: 'Could not stop worker. Try again.',
  boardAllAgents: 'All agents', boardAllPhases: 'All phases', boardTruncated: 'Some records are not shown',
  boardPassed: 'Passed', boardFailed: 'Failed', boardUnknown: 'Unconfirmed', boardEmpty: 'No activity yet',
  boardNoEvents: 'No events yet', boardNoMatches: 'No events match these filters', boardNoFiles: 'No file changes',
}

export interface BoardProps {
  t: Translate; activity: Activity
  open(): void
  stop(id: string): Promise<void>
  visit(id: string): void
  openFile(path: string, line?: number): void
}

const tabs = ['boardLive', 'boardEvents', 'boardFiles'] as const
const phaseLabel = { research: 'boardResearch', execute: 'boardExecute', test: 'boardTest' } as const
const statusLabel = { running: 'boardRunning', completed: 'boardCompleted', aborted: 'boardAborted',
  error: 'boardError', 'max-tokens': 'boardLimit', refusal: 'boardRefusal' } as const
const fileLabel = { source: 'boardSourceFiles', test: 'boardTestFiles', other: 'boardOtherFiles' } as const
const outcomeLabel = { passed: 'boardPassed', failed: 'boardFailed', unknown: 'boardUnknown' } as const
const tones = { research: 'var(--dsw-alias-state-business-primary)', execute: 'var(--dsw-alias-state-success-primary)',
  test: 'var(--dsw-alias-state-warn-primary)', error: 'var(--dsw-alias-state-error-primary)' }

function clock(timestamp: number) {
  const date = new Date(timestamp)
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
}

function laneName(lane: Lane, t: Translate) { return lane.coordinator ? t('coordinator') : lane.worker?.name ?? lane.id }
function detail({ current, worker }: Lane) { return current?.label || current?.tool || worker?.label }

export function createBoard(React: typeof import('react')) {
  const h = React.createElement
  const Menu = createPresetMenu(React)
  function badge(text: string, color?: string) {
    return h('span', { className: 'nexus-board-badge', style: { color } }, text)
  }
  function phaseBadge(t: Translate, phase: Phase) { return badge(t(phaseLabel[phase]), tones[phase]) }
  function status(t: Translate, lane: Lane) {
    if (lane.current) return phaseBadge(t, lane.current.phase)
    const state = lane.worker?.status ?? 'running'
    return badge(t(statusLabel[state]), state === 'completed' ? tones.execute : state === 'running' ? tones.research
      : state !== 'aborted' ? tones.error : undefined)
  }
  function dot(color: string) {
    return h('span', { className: 'nexus-board-dot', style: { backgroundColor: color }, 'aria-hidden': true })
  }
  function empty(text: string) { return h('div', { className: 'nexus-board-empty' }, text) }
  function ring(activity: Activity) {
    const total = eventCount(activity)
    let offset = 0
    return h('svg', { className: 'nexus-board-ring', 'aria-hidden': true, viewBox: '0 0 100 100', fill: 'none', strokeWidth: 13 },
      h('circle', { cx: 50, cy: 50, r: 43, stroke: 'var(--dsw-alias-border-l3)' }),
      total > 0 && phases.map(phase => {
        const arc = 100 * activity.counts[phase] / total, from = offset
        offset += arc
        return arc > 0 && h('circle', { key: phase, cx: 50, cy: 50, r: 43, pathLength: 100, transform: 'rotate(-90 50 50)',
          stroke: tones[phase], strokeDasharray: `${arc} ${100 - arc}`, strokeDashoffset: -from })
      }))
  }

  function Trigger({ activity, t, open }: BoardProps) {
    const running = activity.workers.filter(worker => worker.status === 'running').length
    const active = running > 0 || activity.events.some(event => event.end === undefined)
    const label = [t('boardOpen'), t('boardActiveCount').replace('{count}', String(running)),
      activity.warning && t('boardWarning')].filter(Boolean).join('\n')
    return h('button', { type: 'button', className: 'nexus-action nexus-board-trigger', onClick: open,
      'data-warning': activity.warning, 'aria-label': label, title: label }, ring(activity),
      dot(activity.warning ? tones.test : active ? tones.execute : 'var(--dsw-alias-label-tertiary)'), running)
  }

  function Anchor({ activity, t, open }: BoardProps) {
    const lines = React.useId()
    const { active } = React.useMemo(() => indexActivity(activity), [activity])
    if (!active.length) return null
    const total = eventCount(activity)
    const labels = phases.map(phase => `${t(phaseLabel[phase])} ${share(activity.counts[phase], total)}`)
    return h('button', { type: 'button', className: 'nexus-board-anchor', onClick: open, 'aria-describedby': lines,
      'aria-label': [t('boardView'), activity.warning && t('boardWarning'), ...(total ? labels : [])].filter(Boolean).join(', ') },
      h('span', { className: 'nexus-board-row' }, h('strong', null, t('boardLive')),
        activity.warning && badge(t('boardWarning'), tones.test),
        h('span', { className: 'nexus-board-more' }, t('boardView'), h('span', { 'aria-hidden': true }, ' ↗'))),
      total ? h('span', { className: 'nexus-board-strip', role: 'img', 'aria-label': labels.join(', ') },
        phases.map((phase, i) => h('span', { key: phase, title: labels[i],
          style: { flex: activity.counts[phase], backgroundColor: tones[phase] } })))
        : h('progress', { className: 'nexus-board-strip', 'aria-label': t('boardRunning') }),
      h('span', { id: lines, className: 'nexus-board-lines' }, active.map(lane => h('span', { key: lane.id, className: 'nexus-board-row' },
        h('span', { className: 'nexus-truncate nexus-board-name' }, laneName(lane, t)), status(t, lane),
        h('span', { className: 'nexus-truncate nexus-board-detail', title: detail(lane) }, detail(lane))))))
  }

  function distribution(t: Translate, activity: Activity, data: BoardData, now: number) {
    const total = eventCount(activity)
    const durations = durationsAt(activity, data.live, now)
    return h('section', null,
      h('div', { className: 'nexus-board-row' }, h('h4', null, t('boardDistribution')),
        activity.warning && badge(t('boardWarning'), tones.test)),
      total ? h('div', { className: 'nexus-board-distribution' },
        h('div', { className: 'nexus-board-total' }, ring(activity), h('strong', null, total), h('span', null, t('boardTotal'))),
        h('table', { 'aria-label': t('boardDistribution') },
          h('thead', null, h('tr', null, (['boardPhase', 'boardCount', 'boardShare', 'boardDuration'] as const)
            .map(key => h('th', { key, scope: 'col' }, t(key))))),
          h('tbody', null, phases.map(phase => h('tr', { key: phase },
            h('th', { scope: 'row' }, dot(tones[phase]), t(phaseLabel[phase])),
            h('td', null, activity.counts[phase]), h('td', null, share(activity.counts[phase], total)),
            h('td', null, duration(durations[phase]))))))) : empty(t('boardNoEvents')),
      h('div', { className: 'nexus-board-metrics' }, (['source', 'test'] as const).map(kind => {
        const files = data.groups[kind]
        const count = files.filter(file => file.created).length
        return h('div', { key: kind }, h('span', null, dot(kind === 'test' ? tones.test : tones.research), t(fileLabel[kind])),
          h('div', { className: 'nexus-board-row' }, h('strong', null, files.length),
            kind === 'test' && badge(t('boardNewCount').replace('{count}', String(count)), count ? tones.test : undefined)))
      })))
  }

  function timeline(t: Translate, data: BoardData, now: number) {
    const range = timelineRange(data.lanes, now)
    if (!range || !data.ordered.length) return null
    return h('section', null,
      h('div', { className: 'nexus-board-row' }, h('h4', null, t('boardTimeline')),
        data.streaks.size > 0 && badge(t('boardStreak'), tones.error)),
      h('div', { className: 'nexus-board-lanes' },
        h('div', { className: 'nexus-board-axis', 'aria-label': t('boardDuration') },
          (range.span ? [0, .5, 1] : [0]).map(p => h('span', { key: p }, duration(range.span * p)))),
        data.lanes.map(lane => h(React.Fragment, { key: lane.id },
          h('span', { className: 'nexus-truncate', title: laneName(lane, t) }, laneName(lane, t)),
          h('div', { className: 'nexus-board-track' }, lane.events.map((event, i) => {
            const end = event.end ?? now
            const start = range.position(event.start), width = Math.max(0, range.position(end) - start)
            const repeated = data.streaks.has(event)
            const label = [clock(event.start), t(phaseLabel[event.phase]), event.label || event.tool, duration(end - event.start),
              repeated && t('boardStreak')].filter(Boolean).join('\n')
            return h('span', { key: i, role: 'img', 'aria-label': label, title: label,
              style: { left: `min(${start}%, 100% - 2px)`, width: width + '%', backgroundColor: repeated ? tones.error : tones[event.phase] } })
          }))))))
  }

  function workerCard(t: Translate, lane: Lane, worker: ActivityWorker, now: number, visit: BoardProps['visit'],
    requestStop: () => void, state?: 'busy' | 'failed') {
    const running = worker.status === 'running'
    const end = running ? now : worker.endedAt
    const busy = state === 'busy'
    const text = detail(lane)
    return h('div', { key: worker.id, className: 'nexus-board-worker' },
      h('div', { className: 'nexus-board-copy' },
        h('div', { className: 'nexus-board-row' },
          h('strong', { className: 'nexus-truncate', title: worker.name }, worker.name), status(t, lane),
          end !== undefined && h('span', { className: 'nexus-board-detail' }, duration(end - worker.startedAt))),
        text && h('div', { className: 'nexus-truncate nexus-board-detail', title: text }, text),
        running && state === 'failed' && h('div', { role: 'alert', className: 'nexus-field-error' }, t('boardStopError'))),
      h('div', { className: 'nexus-board-actions' },
        h('button', { type: 'button', className: 'nexus-action', 'aria-label': `${t('boardVisit')} ${worker.name}`,
          onClick: () => visit(worker.id) }, t('boardVisit')),
        running && h('button', { type: 'button', className: 'nexus-action nexus-danger', 'aria-busy': busy, 'aria-disabled': busy,
          'aria-label': `${t(busy ? 'boardStopping' : 'boardStop')} ${worker.name}`,
          onClick: () => { if (!busy) requestStop() } }, t(busy ? 'boardStopping' : 'boardStop'))))
  }

  const EventRow = React.memo(function EventRow({ t, event, name, now }: {
    t: Translate; event: ActivityEvent; name: string; now: number
  }) {
    const outcome = event.outcome === 'passed' && !event.verification ? undefined : event.outcome
    return h('li', null,
      h('div', { className: 'nexus-board-row' },
        h('span', { className: 'nexus-board-detail' }, clock(event.start)),
        h('strong', { className: 'nexus-truncate', title: name }, name), phaseBadge(t, event.phase),
        event.end === undefined ? badge(t('boardRunning'), tones.research)
          : outcome && badge(t(outcomeLabel[outcome]), outcome === 'passed' ? tones.execute : outcome === 'failed' ? tones.error : undefined),
        h('span', { className: 'nexus-board-detail' }, duration(now - event.start))),
      h('div', { className: 'nexus-board-event' },
        event.tool !== event.label && h('span', { className: 'nexus-board-detail' }, event.tool), event.label))
  })

  function Events({ t, data, now, visible }: {
    t: Translate; data: BoardData; now: number; visible: boolean
  }) {
    const [agent, selectAgent] = React.useState('')
    const [phase, selectPhase] = React.useState('')
    if (!visible) return null
    if (!data.ordered.length) return empty(t('boardNoEvents'))
    const agentItems = [{ id: '', name: t('boardAllAgents') }, ...data.lanes.map(lane => ({ id: lane.id, name: laneName(lane, t) }))]
    const phaseItems = [{ id: '', name: t('boardAllPhases') }, ...phases.map(id => ({ id, name: t(phaseLabel[id]) }))]
    const selected = data.byId.get(agent)
    const rows = (selected?.events ?? data.ordered).filter(event => !phase || event.phase === phase)
    function filter(items: { id: string; name: string }[], current: string, choose: (id: string) => void) {
      const value = items.find(item => item.id === current) ?? items[0]
      return h(Menu, { label: value.name, busy: false, items, current: value.id, choose },
        h('span', { className: 'nexus-truncate' }, value.name))
    }
    return h(React.Fragment, null,
      h('div', { className: 'nexus-board-filters' }, filter(agentItems, agent, selectAgent), filter(phaseItems, phase, selectPhase)),
      rows.length ? h('ol', { className: 'nexus-board-events' }, rows.map((event, i) => h(EventRow, {
        key: i, t, event, name: laneName(data.byId.get(event.agentId)!, t), now: event.end ?? now,
      }))) : empty(t('boardNoMatches')))
  }

  function files(t: Translate, data: BoardData, openFile: BoardProps['openFile']) {
    return (['source', 'test', 'other'] as const).map(kind => {
      const group = data.groups[kind]
      if (!group.length) return null
      const tone = kind === 'test' ? tones.test : kind === 'source' ? tones.research : 'var(--dsw-alias-label-tertiary)'
      return h('section', { key: kind },
        h('h4', null, dot(tone), t(fileLabel[kind]), badge(String(group.length))),
        group.map(({ path, created }) => {
          const offset = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1
          return h('button', { type: 'button', key: path, className: 'nexus-item nexus-board-file', title: path,
            onClick: () => openFile(path) },
            h('span', { className: 'nexus-board-copy' },
              h('strong', null, path.slice(offset)),
              offset > 0 && h('span', { className: 'nexus-board-detail' }, path.slice(0, offset))),
            badge(t(created ? 'boardNew' : 'boardEdited'), created ? tone : undefined), h('span', { 'aria-hidden': true }, '↗'))
        }))
    })
  }

  function Board({ activity, t, stop, visit, openFile }: BoardProps) {
    const id = React.useId()
    const [tab, select] = React.useState(0)
    const data = React.useMemo(() => indexActivity(activity), [activity])
    const [now, setNow] = React.useState(Date.now)
    const ticking = (tab === 0 && data.active.length > 0) || (tab !== 2 && data.live.length > 0)
    React.useEffect(() => {
      if (!ticking) return
      const tick = () => setNow(Date.now())
      tick()
      const timer = window.setInterval(tick, 1000)
      return () => window.clearInterval(timer)
    }, [ticking])

    // Keep stop requests scoped to a worker run, including across tab switches.
    const [actions, setActions] = React.useState<Record<string, 'busy' | 'failed' | undefined>>({})
    async function requestStop(worker: ActivityWorker, key: string) {
      if (actions[key] === 'busy') return
      setActions(previous => ({ ...previous, [key]: 'busy' }))
      try {
        await stop(worker.id)
        setActions(previous => ({ ...previous, [key]: undefined }))
      } catch {
        setActions(previous => ({ ...previous, [key]: 'failed' }))
      }
    }

    function overview() {
      if (!data.lanes.length && !activity.files.length && !eventCount(activity)) return empty(t('boardEmpty'))
      return h(React.Fragment, null,
        distribution(t, activity, data, now), timeline(t, data, now),
        activity.workers.length > 0 && h('section', null,
          h('h4', null, t('boardWorkers'), badge(String(activity.workers.length))),
          data.lanes.map(lane => {
            const { worker } = lane
            if (!worker) return null
            const key = `${worker.id}:${worker.startedAt}`
            return workerCard(t, lane, worker, now, visit, () => { void requestStop(worker, key) }, actions[key])
          })))
    }

    function moveTab(event: KeyboardEvent<HTMLButtonElement>) {
      if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
      const key = event.key === 'ArrowRight' ? 'ArrowDown' : event.key === 'ArrowLeft' ? 'ArrowUp'
        : event.key === 'Home' || event.key === 'End' ? event.key : ''
      const next = nextRow(key, tab, tabs.length)
      if (next === undefined) return
      event.preventDefault(); event.stopPropagation()
      select(next)
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus()
    }

    return h('div', { className: 'nexus-board' },
      h('div', { className: 'nexus-board-tabs', role: 'tablist', 'aria-label': t('boardTitle') },
        h('span', { 'aria-hidden': true, style: { transform: `translateX(${tab * 100}%)` } }),
        tabs.map((label, i) => h('button', { type: 'button', key: label, className: 'nexus-action', role: 'tab',
          'data-modal-autofocus': i === tab ? true : undefined,
          id: id + label, 'aria-controls': id + label + '-panel', 'aria-selected': i === tab, tabIndex: i === tab ? 0 : -1,
          onClick: () => select(i), onKeyDown: moveTab }, t(label)))),
      tabs.map((label, i) => h('div', { key: label, role: 'tabpanel', tabIndex: 0, hidden: i !== tab,
        id: id + label + '-panel', 'aria-labelledby': id + label },
        i === tab && activity.truncated && h('div', { className: 'nexus-board-detail nexus-board-notice' }, t('boardTruncated')),
        i === 0 && tab === 0 && overview(),
        i === 1 && h(Events, { t, data, now, visible: tab === 1 }),
        i === 2 && tab === 2 && (activity.files.length ? files(t, data, openFile) : empty(t('boardNoFiles'))))))
  }

  return { Trigger, Anchor, Board }
}
