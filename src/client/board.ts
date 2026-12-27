import type { ChangeEvent, ReactNode } from 'react'
import type { BoardSession } from '../dashboard.ts'
import { defaultBoard, phaseColor } from '../phases.ts'
import { activePhases, boardSources, elapsed, eventCount, projectSession, sessionTime, telemetryAt } from './board-data.ts'
import type { SessionView } from './board-data.ts'
import { createCharts, phaseOrder, tones } from './board-charts.ts'
import { alertText, createTree } from './board-tree.ts'
import { createPresetMenu } from './menu.ts'
import type { Translate } from './models.ts'

export { zh, en } from './board-copy.ts'
export { css } from './board-style.ts'

export interface BoardProps extends Omit<BoardSession, 'id' | 'title'> {
  t: Translate; sessionId?: string; title?: string; sessions?: BoardSession[]
  expand?(): void; expanded?: boolean; frame?(body: ReactNode): ReactNode
  open(): void
  stop(id: string): Promise<void>
  visit(id: string): void
  visitMain(id: string): void
  openFile(path: string, line?: number): void
}

interface SessionProps {
  t: Translate; view: SessionView; now: number; current: boolean; single: boolean
  sort: string; compress: boolean; follow: boolean; controls?: Pick<BoardProps, 'stop' | 'visit' | 'openFile'>
  phase: string; choosePhase(name: string): void; status: string; chooseStatus(id: string): void
  visitMain(id: string): void
  focus(id: string): void
}

function counts(view: SessionView, t: Translate) {
  const { workers, session, done, total, active } = view
  const running = workers.filter(w => w.status === 'running').length
  const waiting = new Set(session.tasks?.tasks.filter(task => task.status === 'blocked').flatMap(task => task.owners))
  const completed = workers.filter(w => w.status === 'completed' && !waiting.has(w.id)).length
  const blocked = workers.filter(w => waiting.has(w.id) && w.status !== 'running').length
  const finished = !active && (total ? total === done : !!completed && completed === workers.length)
  const working = active || session.tasks?.tasks.some(task => task.status === 'running')
  const status = finished ? t('boardCompleted') : working ? t('boardOngoing') : waiting.size ? t('boardBlocked') : t('boardPending')
  const details = [running && `${running} ${t('boardRunning')}`, blocked && `${blocked} ${t('boardBlocked')}`,
    completed && `${completed} ${t('boardDelivered')}`].filter(Boolean).join(' · ')
  return { status, finished, details }
}

export function createBoard(React: typeof import('react')) {
  const h = React.createElement
  const Menu = createPresetMenu(React)
  const { Summary, ring } = createCharts(React)
  const { Tree, Journal, Notice } = createTree(React)

  function icon(path: string) {
    return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: path }))
  }
  function menu(items: { id: string; name: string }[], selected: string, choose: (id: string) => void) {
    const item = items.find(entry => entry.id === selected) ?? items[0]
    return h(Menu, { current: item.id, label: item.name, busy: false, choose, items }, h('span', { className: 'nexus-truncate' }, item.name))
  }
  function toggle(label: string, checked: boolean, onChange: (value: boolean) => void) {
    return h('button', { type: 'button', role: 'switch', 'aria-checked': checked, className: 'nx-plain nx-switch',
      onClick: () => onChange(!checked) }, label, h('i', { 'aria-hidden': true }))
  }

  function Trigger({ activity, config, t, open }: BoardProps) {
    const running = activity.workers.filter(worker => worker.status === 'running').length
    const active = running || activity.events.some(event => event.end === undefined)
    const title = `${t('boardOpen')} · ${t('boardActiveCount').replace('{n}', String(running))}`
    return h('button', { type: 'button', className: 'nexus-action nexus-board-trigger', onClick: open, 'aria-label': title, title },
      ring(phaseOrder(activity, config), activity), h('i', { className: 'nx-dot', style: { backgroundColor: active ? tones.done : tones.muted } }), running)
  }

  function Anchor({ activity, config, t, open, tasks }: BoardProps) {
    const running = activity.workers.filter(worker => worker.status === 'running')
    const reports = activePhases(activity.events)
    if (!reports.length && !running.length) return null
    return h('button', { type: 'button', className: 'nexus-board-anchor', onClick: open, title: t('boardOpen') },
      ring(phaseOrder(activity, config), activity), h('strong', null, t('boardTitle')),
      running.length > 0 && t('boardActiveCount').replace('{n}', String(running.length)),
      reports.length ? h('span', { className: 'nx-anchor-phases' }, reports.map(({ agentId, taskId, phase, label, start }) => {
        const agent = activity.workers.find(worker => worker.id === agentId)?.name ?? t('coordinator')
        const title = tasks?.tasks.find(task => task.id === taskId)?.title || label
        return h('span', { key: `${agentId}:${taskId}:${start}`, className: 'nexus-truncate', title: `${agent} · ${phase} · ${title}` },
          h('span', { className: 'nx-phase-label' }, h('i', { className: 'nx-dot', style: { backgroundColor: phaseColor(phase) } }), phase), ' · ', reports.length > 1 && `${agent} · `, title)
      })) : h('span', { className: 'nexus-truncate' }, running[0].label),
      icon('M4 12L12 4M5 4H12V11'))
  }

  function Session(props: SessionProps) {
    const { t, view, now, current, single, phase, choosePhase, status, chooseStatus, compress, follow } = props
    const { session, events, rows, files, workers, done, progress, total } = view
    const { activity, config = defaultBoard } = session
    const [expanded, expand] = React.useState<boolean>()
    const auto = single || view.filtered || current
    const open = expanded ?? auto
    React.useEffect(() => { expand(undefined) }, [auto, follow])
    const summary = counts(view, t)
    const { finished } = summary
    const data = open ? telemetryAt(activity, events, now) : activity
    const measured = config.phases.length > 0 && eventCount(data) > 0
    const available = measured || events.length > 0 || workers.length > 0 || rows.length > 0 || files.length > 0
    const hints = view.filtered ? [] : activity.hints ?? []
    const note = (!open && hints[0] && alertText(hints[0], t)) || (!view.filtered && session.tasks?.tasks.filter(task => !!task.note)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]?.note) || events.at(-1)?.label
    const checks = [data.passed && `${data.passed} ${t('boardPassed')}`, data.failed && `${data.failed} ${t('boardFailed')}`,
      data.pending && `${data.pending} ${t('boardUnknown')}`].filter(Boolean).join(' · ')
    const statusMenu = [{ id: '', name: `${t('boardAll')} ${total}` }, { id: 'unfinished', name: t('boardUnfinished') },
      { id: 'running', name: t('boardOngoing') }, { id: 'blocked', name: t('boardBlocked') }, { id: 'completed', name: t('boardDelivered') }]
    const heading = h('button', { type: 'button', className: 'nx-plain nx-session-head', 'aria-expanded': open, onClick: () => expand(!open) },
        h('span', { className: 'nx-session-name' }, h('i', { className: 'nx-angle', 'data-down': open, 'aria-hidden': true }),
          icon('M3 2h10a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 13 12H7l-3 2.5V12H3a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 3 2Z M5 6h6M5 8.5h4'),
          h('strong', { className: 'nexus-truncate', title: session.title }, session.title),
          current && !single && session.title !== t('boardCurrent') && h('span', { className: 'nx-pill' }, t('boardCurrent')),
          available && !session.pendingDecision && h('span', { className: 'nx-pill', style: { color: finished ? tones.done : view.active ? tones.active : undefined } }, summary.status)),
        total > 0 && h('span', { className: 'nx-progress' }, `${done}/${total}`,
          h('progress', { value: progress, max: 100, 'aria-label': t('boardProgress') }), `${progress}%`),
        available && h('span', { className: 'nx-wall' }, t('boardElapsed'), ' ', elapsed(sessionTime(session, now))),
        workers.length > 0 && h('span', { className: 'nx-team' }, t('boardWorkers').replace('{n}', String(workers.length)),
          h('span', { className: 'nexus-truncate' }, summary.details)),
        note && h('span', { className: 'nexus-truncate nx-summary', style: { color: !open && hints.length ? tones.test : undefined }, title: note }, note))
    return h('section', { className: 'nx-session', 'aria-label': session.title, 'data-current': current },
      h('div', { className: 'nx-session-top' }, heading, session.pendingDecision && h('button', {
        type: 'button', className: 'nx-plain nx-decision-link', onClick: () => props.visitMain(session.id),
        'aria-label': `${session.title} · ${t('boardPendingDecision')} · ${t('boardMainChat')}`,
      }, h('span', { className: 'nx-pill' }, t('boardPendingDecision')), t('boardMainChat'), icon('M4 12L12 4M5 4H12V11'))),
      open && h(React.Fragment, null, !available && !session.pendingDecision && !hints.length && h('div', { className: 'nx-empty' }, t('boardEmpty')),
        measured && h(Summary, { phases: phaseOrder(data, config), data, events, now, t, idleGapMs: compress ? config.idleGapMs : 0, phase, choosePhase }),
        (checks || hints.length > 0) && h(Notice, { checks, hints, t }),
        rows.length > 0 && h('div', { className: 'nx-heading nx-grid' },
          h('div', { className: 'nx-inline' }, h('strong', null, t('boardTasks')), menu(statusMenu, status, chooseStatus),
            h('button', { type: 'button', className: 'nx-plain', 'aria-pressed': status === 'unfinished',
              onClick: () => chooseStatus(status === 'unfinished' ? '' : 'unfinished') }, `${t('boardUnfinished')} ${total - done}`)),
          h('span', null, t('boardAgents')), h('span', null, t('boardRoundTime')), h('span', { className: 'nx-time' }, t('boardTotal')),
          h('span', null, t('boardStatus')), h('span', null, t('boardCard'))),
        rows.length > 0 && h(Tree, props),
        h(Journal, props),
        activity.truncated && h('div', { className: 'nx-notice' }, t('boardTruncated'))))
  }

  function Board(props: BoardProps) {
    const { t, activity, tasks, config, cards, pendingDecision, sessionId, title, sessions, expand, expanded, frame } = props
    const sources = React.useMemo(() => boardSources({ activity, tasks, config, cards, pendingDecision, sessionId, sessions }, title || t('boardCurrent')),
      [activity, tasks, config, cards, pendingDecision, sessionId, title, sessions, t])
    const [picker, showPicker] = React.useState(false)
    const [ids, selectIds] = React.useState<string[]>([])
    const [query, search] = React.useState('')
    const [selection, choosePhase] = React.useState('')
    const phaseItems = React.useMemo(() => {
      const names = new Set(sources.flatMap(source => phaseOrder(source.activity, source.config)))
      return [{ id: '', name: t('boardAllPhases') }, ...[...names].map(name => ({ id: name, name }))]
    }, [sources, t])
    const phase = phaseItems.some(item => item.id === selection) ? selection : ''
    const hasPhases = phaseItems.length > 1
    const [status, chooseStatus] = React.useState('')
    const [sort, chooseSort] = React.useState('')
    const [agent, focus] = React.useState<{ session: string; id: string; name: string }>()
    const [compress, setCompress] = React.useState(true)
    const [follow, setFollow] = React.useState(true)
    const filtered = !!(ids.length || query || phase || status || agent)
    const [now, setNow] = React.useState(Date.now)
    const views = React.useMemo(() => sources.filter(session => (!ids.length || ids.includes(session.id))
      && (!agent || agent.session === session.id))
      .map(session => projectSession(session, { query, phase, status, agent: agent?.id }, t('coordinator')))
      .filter(view => view.match), [sources, ids, agent, query, phase, status, t])
    const live = views.some(view => view.active)
    React.useEffect(() => {
      if (!live) return
      const tick = () => setNow(Date.now())
      tick()
      const timer = window.setInterval(tick, 1000)
      return () => window.clearInterval(timer)
    }, [live])

    const sortItems = [{ id: '', name: t('boardOrder') }, { id: 'updated', name: t('boardRecent') }, { id: 'time', name: t('boardLongest') }]
    const selected = ids.length === 1 ? sources.find(s => s.id === ids[0])?.title : undefined
    const label = selected || (ids.length ? t('boardSelected').replace('{n}', String(ids.length)) : `${t('boardAllSessions')} ${sources.length}`)
    function chooseSessions(next: string[]) {
      selectIds(next); focus(undefined)
      if (next.length && !next.includes(sources[0].id)) setFollow(false)
    }
    function clear() {
      chooseSessions([]); search(''); choosePhase(''); chooseStatus(''); showPicker(false)
    }
    function followCurrent(value: boolean) {
      setFollow(value)
      if (value && ((agent && agent.session !== sources[0].id) || (ids.length && !ids.includes(sources[0].id)))) chooseSessions([])
    }
    const body = h('div', { className: 'nexus-board', 'data-expanded': expanded },
      h('div', { className: 'nx-toolbar' },
        !expanded && expand && h('button', { type: 'button', className: 'nx-plain nx-zoom', onClick: expand,
          title: t('boardExpand'), 'aria-haspopup': 'dialog' }, icon('M6 2H2V6M10 2h4v4M2 10v4h4M10 14h4v-4'), t('boardPanorama')),
        h('button', { type: 'button', className: 'nx-plain nx-picker', 'aria-expanded': picker, 'data-modal-autofocus': true,
          title: label, onClick: () => showPicker(!picker) }, h('span', { className: 'nexus-truncate' }, label),
          h('i', { className: 'nx-angle', 'data-down': true, 'aria-hidden': true })),
        h('label', { className: 'nx-search' }, icon('M11 11l3 3M12 7A5 5 0 1 1 2 7a5 5 0 0 1 10 0'),
          h('input', { type: 'search', 'aria-label': t('boardSearch'), placeholder: t('boardSearch'), value: query,
            onChange: (e: ChangeEvent<HTMLInputElement>) => search(e.target.value) })),
        hasPhases && menu(phaseItems, phase, choosePhase), menu(sortItems, sort, chooseSort),
        hasPhases && toggle(t('boardCompress'), compress, setCompress), toggle(t('boardFollow'), follow, followCurrent)),
      picker && h('div', { className: 'nx-inline nx-tools nx-sessions', role: 'group', 'aria-label': t('boardAllSessions') },
        h('button', { type: 'button', className: 'nx-plain', 'aria-pressed': !ids.length, onClick: () => chooseSessions([]) }, t('boardAllSessions')),
        sources.map(({ id, title }) => h('button', { type: 'button', className: 'nx-plain nexus-truncate', key: id, title,
          'aria-pressed': ids.includes(id), onClick: () => chooseSessions(ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]) }, title))),
      filtered && h('div', { className: 'nx-inline nx-tools nx-filtered' },
        agent && h('button', { type: 'button', className: 'nx-plain', onClick: () => focus(undefined) }, agent.name, ' ×'),
        h('button', { type: 'button', className: 'nx-plain', onClick: clear }, t('boardReset'))),
      views.length === 0 && h('div', { className: 'nx-empty' }, t('boardNoMatches')),
      views.map(view => {
        const current = view.session === sources[0]
        return h(Session, { key: view.session.id, view, t, now, current, single: views.length === 1, sort, compress,
          phase, choosePhase, status, chooseStatus, follow: current && follow, controls: current ? props : undefined, visitMain: props.visitMain,
          focus(id) {
            focus({ session: view.session.id, id, name: view.name(id) })
            if (!current) setFollow(false)
          } })
      }))
    return frame ? frame(body) : body
  }

  return { Trigger, Anchor, Board }
}
