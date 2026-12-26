import type { CSSProperties, ReactNode } from 'react'
import type { ActivityEvent, ActivityHint, ActivityWorker, Telemetry } from '../activity.ts'
import { taskSnapshot } from '../tasks.ts'
import { templateFor } from '../templates.ts'
import { createWorkCard } from './cards.ts'
import { clock, tones } from './board-charts.ts'
import type { PhaseStyle } from './board-charts.ts'
import { elapsed, finalTask, reopened, roundTime, share, taskTime, telemetryAt } from './board-data.ts'
import type { SessionView, TaskRow, TaskRound, TaskVersion } from './board-data.ts'
import type { BoardProps } from './board.ts'
import type { Translate } from './models.ts'

const states = { pending: 'boardPending', running: 'boardOngoing', blocked: 'boardBlocked', completed: 'boardDelivered',
  cancelled: 'boardCancelled', merged: 'boardMerged' } as const
const workers = { running: 'boardRunning', completed: 'boardDelivered', aborted: 'boardAborted', error: 'boardError',
  'max-tokens': 'boardLimit', refusal: 'boardRefusal' } as const
const checks = { passed: 'boardPassed', failed: 'boardFailed', unknown: 'boardUnknown' } as const
const attempts = { first: 'boardFirst', repeat: 'boardRepeat', retry: 'boardRetry', changed: 'boardChanged', stability: 'boardStability' } as const
const moments = { progress: 'boardProgress', round: 'boardSummary', change: 'boardChanges', alert: 'boardHint' } as const
type Moment = keyof typeof moments
type Controls = Pick<BoardProps, 'visit' | 'stop' | 'openFile'>
interface Context {
  t: Translate; view: SessionView; palette: Map<string, PhaseStyle>; now: number
  focus(id: string): void; controls?: Controls
}
interface RowProps extends Context { row: TaskRow; sort: string; depth: number; follow: boolean }

const ntext = (label: string, n: number) => label.replace('{n}', String(n))
const turnLabel = (t: Translate, n: number) => ntext(t('boardRound'), n)
function roundLabel(round: TaskRound, t: Translate) {
  const node = round.versions.at(-1)?.task
  return node?.note || node?.phase || round.events.at(-1)?.label || (node ? t(states[node.status]) : turnLabel(t, round.turn))
}

function changes(row: TaskRow, t: Translate) {
  const turn = Math.max(row.task.turn, ...row.children.map(c => c.task.turn))
  const versions = row.children.flatMap(child => child.rounds.find(item => item.turn === turn)?.versions ?? [])
  const added = versions.filter(version => !version.previous).length
  const opened = versions.filter(reopened).length
  return [turnLabel(t, turn), added > 0 && ntext(t('boardAdded'), added), opened > 0 && ntext(t('boardReopened'), opened)]
    .filter(Boolean).join(' · ')
}

function repeatCount(events: ActivityEvent[]) {
  return events.reduce((count, event) => event.attempt === 'repeat' ? Math.max(count, event.repeatCount ?? 1) : count, 0)
}

export function selectOwners(owners: string[], focus: Context['focus'], toggle: () => void) {
  if (owners.length === 1) focus(owners[0])
  else if (owners.length > 1) toggle()
}

export function alertText(hint: ActivityHint, t: Translate) {
  if (hint.kind === 'share') return t('boardShare').replace('{n}', share(hint.count, 1))
  return ntext(t(hint.kind === 'repeat' ? 'boardRepeat' : 'boardStreak'), hint.count)
}

function alertFields(hint: ActivityHint, t: Translate) {
  const format = (n: number) => hint.kind === 'share' ? share(n, 1) : n
  const limit = `${t('boardHintLimit')} · ${format(hint.limit)}`
  return { summary: alertText(hint, t), count: format(hint.count),
    reason: hint.kind === 'repeat' ? `${t('boardUnchanged')} · ${limit}` : limit }
}

function checkMetrics(phases: Telemetry, t: Translate) {
  return [{ label: t('boardPassed'), value: phases.passed }, { label: t('boardFailed'), value: phases.failed },
    { label: t('boardUnknown'), value: phases.pending }].filter(metric => metric.value > 0)
}

export function alertCard(view: SessionView, hint: ActivityHint, phases: Telemetry, t: Translate) {
  const { session, name, files, progress } = view
  const agents = hint.agentId ? [hint.agentId] : view.workers.map(worker => worker.id)
  const title = hint.agentId ? `${session.title} · ${name(hint.agentId)}` : session.title
  return { template: session.templates?.alert ?? templateFor('alert'), data: {
    title, status: t('boardHint'), ...alertFields(hint, t), phases, progress, files, metrics: checkMetrics(phases, t),
    tasks: session.tasks?.tasks.map(task => ({ ...task, status: t(states[task.status]) })),
    rounds: session.activity.turns?.map(({ turn }) => ({ turn, title: turnLabel(t, turn) })),
    agents: agents.map(id => ({ id, name: name(id) })),
  } }
}

// Time share is session-wide; only attribute agent hints to the task with the matching event.
export function taskAlert(view: SessionView, events: ActivityEvent[]) {
  const { activity } = view.session
  return activity.hints?.find(hint => {
    if (hint.kind === 'share') return false
    for (let i = activity.events.length - 1; i >= 0; i--) {
      const event = activity.events[i]
      if (event.agentId !== hint.agentId) continue
      const match = hint.kind === 'repeat' ? event.attempt === 'repeat' && event.repeatCount === hint.count
        : event.phase === 'test' || event.verification
      if (match) return events.includes(event)
    }
    return false
  })
}

function sorted(rows: TaskRow[], sort: string, now: number) {
  if (sort === 'updated') return [...rows].sort((a, b) => b.task.updatedAt - a.task.updatedAt)
  if (sort === 'time') return [...rows].sort((a, b) => taskTime(b, now) - taskTime(a, now))
  return rows
}

function versionLabel(version: TaskVersion, t: Translate) {
  const { task, previous } = version
  if (reopened(version)) return ntext(t('boardReopened'), 1)
  if (previous && task.status !== previous.status) return `${t(states[previous.status])} → ${t(states[task.status])}`
  if (previous && task.title !== previous.title) return `${previous.title} → ${task.title}`
  return t(states[task.status])
}

export function createTree(React: typeof import('react')) {
  const h = React.createElement
  const Card = createWorkCard(React)
  const arrow = (open: boolean) => h('i', { className: 'nx-angle', 'data-down': open, 'aria-hidden': true })

  function Notice({ view, hints, phases, checks, t }: { view: SessionView; hints: ActivityHint[]; phases: Telemetry; checks: string; t: Translate }) {
    const [kind, select] = React.useState<ActivityHint['kind']>()
    const selected = hints.find(hint => hint.kind === kind)
    return h(React.Fragment, null,
      h('div', { className: 'nx-inline nx-notice' }, checks,
        hints.length > 0 && h('span', { className: 'nx-inline nx-hints', style: { color: tones.test } }, hints.map(hint =>
          h('button', { key: hint.kind, type: 'button', className: 'nx-plain', 'aria-expanded': hint === selected,
            onClick: () => select(hint === selected ? undefined : hint.kind) }, alertText(hint, t), arrow(hint === selected))))),
      selected && h('div', { className: 'nx-detail nx-alert' }, h(Card, { ...alertCard(view, selected, phases, t), t })))
  }

  function Detail({ t, view, row, now, focus, selected }: RowProps & { selected?: TaskRound }) {
    const { session, name } = view
    const { task, rounds } = row
    const events = selected?.events ?? row.events
    const repeats = repeatCount(events)
    const triggered = taskAlert(view, events)
    const [choice, choose] = React.useState<Moment>()
    const moment = choice && (choice !== 'alert' || triggered || repeats) ? choice : triggered ? 'alert' : selected || rounds.length > 1 ? 'round' : 'progress'
    const template = session.templates?.[moment] ?? templateFor(moment)
    const revision = selected && session.tasks?.history.filter(entry => entry.turn <= selected.turn).at(-1)?.revision
    const snapshot = React.useMemo(() => revision && session.tasks ? taskSnapshot(session.tasks, revision) : session.tasks?.tasks ?? [],
      [revision, session.tasks])
    const node = snapshot.find(item => item.id === task.id) ?? task
    const versions = selected?.versions ?? rounds.flatMap(round => round.versions)
    const agents = selected ? new Set([...node.owners, ...events.map(e => e.agentId)]) : new Set(row.owners)
    const phases = telemetryAt(session.activity, events, now)
    const related = snapshot.filter(item => item.parentId === node.id)
    const lookup = (id: string) => snapshot.find(item => item.id === id)?.title ?? id
    const state = moment === 'alert' && triggered ? alertFields(triggered, t) : {
      summary: moment === 'alert' ? ntext(t('boardRepeat'), repeats) : node.note || (selected && roundLabel(selected, t)) || node.phase,
      count: repeats, reason: repeats ? t('boardUnchanged') : undefined,
    }
    const data = {
      title: node.title, status: t(states[node.status]), ...state,
      progress: selected ? node.progress : row.progress, phases, metrics: checkMetrics(phases, t), files: selected ? [] : row.files,
      tasks: (moment === 'change' ? versions.map(version => version.task) : related).map(item => ({ ...item, status: t(states[item.status]) })),
      agents: [...agents].map(id => {
        const worker = !selected && view.workers.find(member => member.id === id)
        return { id, name: name(id), status: worker ? t(workers[worker.status]) : undefined, label: worker ? worker.label : undefined }
      }),
      rounds: rounds.filter(round => !selected || round.turn <= selected.turn).map(round => {
        const state = round.versions.at(-1)?.task
        return { turn: round.turn, title: turnLabel(t, round.turn), summary: roundLabel(round, t), version: state?.version,
          duration: elapsed(roundTime(round, now)), status: state && t(states[state.status]) }
      }),
    }
    return h('div', { className: 'nx-detail' },
      h('div', { className: 'nx-inline nx-tools' }, (Object.keys(moments) as Moment[]).map(key =>
        (key !== 'alert' || triggered || repeats > 0) && h('button', { key, type: 'button', className: 'nx-plain', 'aria-pressed': key === moment,
          onClick: () => choose(key) }, t(moments[key])))),
      h(Card, { template, data, t }),
      h('div', { className: 'nx-inline nx-tools' }, t('boardAgents'), [...agents].map(id => h('button', { key: id, type: 'button',
        className: 'nx-plain nexus-truncate', title: name(id), onClick: () => focus(id) }, name(id)))),
      node.dependsOn.length > 0 && h('div', null, t('boardDepends'), ' · ', node.dependsOn.map(lookup).join(' · ')),
      node.mergedInto && h('div', null, t('boardMergedInto'), ' · ', lookup(node.mergedInto)),
      versions.length > 0 && h('details', { className: 'nx-versions' },
        h('summary', null, t('boardVersions'), ` · ${versions.length}`),
        [...versions].reverse().map(version => h('div', { key: version.revision, className: 'nx-version' },
          h('b', null, `v${version.task.version}`), turnLabel(t, version.task.turn), clock(version.at),
          version.actorId && name(version.actorId), versionLabel(version, t),
          h('span', null, version.task.owners.map(name).join(' · ')), version.task.note && h('p', null, version.task.note)))))
  }

  function Row(props: RowProps): ReactNode {
    const { t, row, view, sort, depth, now, palette, follow, focus } = props
    const { task, rounds, children, owners } = row
    const [folded, fold] = React.useState(false)
    const [detail, show] = React.useState<'current' | number>()
    const target = React.useRef<HTMLDivElement>(null)
    const group = children.length > 0
    const tracking = follow && !view.filtered && !!view.current && row.events.includes(view.current)
    React.useEffect(() => {
      if (!tracking) return
      if (group) fold(false)
      else target.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }, [group, tracking])
    const selected = rounds.find(round => round.turn === detail)
    const expanded = detail !== undefined
    const toggle = () => show(expanded ? undefined : 'current')
    const running = row.events.filter(event => event.end === undefined).sort((a, b) => b.start - a.start)[0]
    const current = running && palette.get(running.phase)
    const done = task.status === 'completed'
    const color = done ? tones.done : finalTask(task) || task.status !== 'running' ? tones.muted : tones.active
    const alert = taskAlert(view, row.events)
    const note = alert ? alertText(alert, t) : task.note || running?.label || row.events.at(-1)?.label || t('boardProgress')
    const ownerNames = owners.map(view.name).join(' · ')
    const ownerText = owners.length > 1 ? ntext(t('boardContributors'), owners.length) : ownerNames
    const run = task.runs?.find(item => item.status === 'running')
    const phase = task.phase && !finalTask(task) ? palette.get(task.phase)?.name ?? task.phase : undefined
    const state = current ? `${current.name} · ${elapsed(now - running.start)}`
      : [phase || t(states[task.status]), run && !finalTask(task) && elapsed(now - run.startedAt)].filter(Boolean).join(' · ')
    const visible = rounds.length > 3 ? rounds.slice(-3) : rounds
    const style: CSSProperties & { '--nx-depth': number; '--nx-progress': string } = {
      '--nx-depth': Math.min(depth, 5), '--nx-progress': `${row.progress}%`,
    }
    return h('li', { className: 'nx-node', style },
      h('div', { ref: target, className: 'nx-task nx-grid', 'data-group': group, 'data-open': expanded, 'data-active': tracking,
        'data-done': done },
        h('button', { type: 'button', className: 'nx-plain nx-task-name', title: task.title, 'aria-expanded': group ? !folded : expanded,
          onClick: group ? () => fold(!folded) : toggle }, arrow(group ? !folded : expanded),
        done ? h('span', { style: { color }, 'aria-hidden': true }, '✓') : h('i', { className: 'nx-dot', style: { backgroundColor: color } }),
        h('span', { className: 'nexus-truncate' }, task.title),
        group && h('span', { className: 'nx-ratio' }, `${row.done}/${row.total}`),
        !group && task.owners.length > 1 && h('span', { className: 'nx-ratio' }, `${task.doneBy?.length ?? 0}/${task.owners.length}`)),
        h('button', { type: 'button', className: 'nx-plain nx-owner nexus-truncate', title: ownerNames, disabled: !owners.length,
          'aria-expanded': owners.length > 1 ? expanded : undefined, onClick: () => selectOwners(owners, focus, toggle) }, ownerText || '—'),
        group ? h('span', { className: 'nx-rounds nexus-truncate' }, changes(row, t))
          : h('div', { className: 'nx-rounds' }, visible.map(round => {
            const title = roundLabel(round, t)
            const spent = elapsed(roundTime(round, now))
            return h('button', { type: 'button', key: round.turn, className: 'nx-plain nx-round', 'aria-pressed': selected === round,
              title: `${turnLabel(t, round.turn)} · ${title} · ${spent}`, onClick: () => show(selected === round ? undefined : round.turn) },
            h('b', null, round.turn), h('span', { className: 'nexus-truncate' }, title), h('span', null, spent))
          })),
        h('span', { className: 'nx-time' }, elapsed(taskTime(row, now))),
        h('span', { className: 'nx-status nexus-truncate', title: state, style: { color: current?.color ?? color } },
          current && h('i', { className: 'nx-dot' }), state),
        h('button', { type: 'button', className: 'nx-plain nx-card-link', 'aria-expanded': expanded, title: note,
          style: { color: alert ? tones.test : undefined }, onClick: toggle }, h('span', { className: 'nexus-truncate' }, note), arrow(expanded))),
      expanded && rounds.length > 3 && h('div', { className: 'nx-inline nx-tools' }, rounds.map(round =>
        h('button', { type: 'button', key: round.turn, className: 'nx-plain', 'aria-pressed': selected === round,
          onClick: () => show(round.turn) }, turnLabel(t, round.turn)))),
      expanded && h(Detail, { ...props, key: String(detail), selected }),
      group && !folded && h('ol', { className: 'nx-tree' }, sorted(children, sort, now).map(child =>
        h(Row, { ...props, row: child, key: child.task.id, depth: depth + 1 }))))
  }

  function Tree(props: Context & { sort: string; follow: boolean }) {
    const { t, view, sort, now } = props
    return h('ol', { className: 'nx-tree', 'aria-label': t('boardTasks') }, sorted(view.rows, sort, now).map(row =>
      h(Row, { ...props, row, key: row.task.id, depth: 0 })))
  }

  function Worker({ worker, t, controls, now, focus }: Context & { worker: ActivityWorker }) {
    const [state, setState] = React.useState<'busy' | 'failed'>()
    const running = worker.status === 'running', busy = state === 'busy'
    const end = running ? now : worker.endedAt
    async function stop() {
      if (!controls || !running || busy) return
      setState('busy')
      try { await controls.stop(worker.id); setState(undefined) } catch { setState('failed') }
    }
    return h('div', { className: 'nx-inline nx-worker' },
      h('button', { type: 'button', className: 'nx-plain nexus-truncate', title: worker.label, onClick: () => focus(worker.id) }, worker.name),
      t(workers[worker.status]), end !== undefined && elapsed(end - worker.startedAt),
      controls && h('button', { type: 'button', className: 'nexus-action', onClick: () => controls.visit(worker.id),
        'aria-label': `${t('boardVisit')} ${worker.name}` }, t('boardVisit')),
      controls && running && h('button', { type: 'button', className: 'nexus-action nexus-danger', disabled: busy,
        onClick: () => void stop(), 'aria-label': `${t('boardStop')} ${worker.name}` }, t(busy ? 'boardStopping' : 'boardStop')),
      state === 'failed' && running && h('span', { className: 'nexus-field-error', role: 'alert' }, t('boardStopError')))
  }

  function Journal(props: Context) {
    const { view, t, controls, now, palette } = props
    const { workers, events, files, name } = view
    const [open, toggle] = React.useState(!view.rows.length)
    if (!workers.length && !events.length && !files.length) return null
    return h('div', { className: 'nx-journal' },
      h('button', { type: 'button', className: 'nx-plain nx-inline', 'aria-expanded': open, onClick: () => toggle(!open) },
        arrow(open), t('boardJournal'), `${t('boardEvents')} ${events.length}`, `${t('boardFiles')} ${files.length}`),
      open && h('div', null, workers.map(worker => h(Worker, { ...props, worker, key: `${worker.id}:${worker.startedAt}` })),
        files.length > 0 && h('details', null, h('summary', null, `${t('boardFiles')} · ${files.length}`),
          files.map(({ path, created, agentId }) => {
            const text = `${t(created ? 'boardNew' : 'boardEdited')} · ${name(agentId)} · ${path}`
            return controls ? h('button', { type: 'button', key: path, className: 'nx-plain nx-file', title: path,
              onClick: () => controls.openFile(path) }, text, ' ↗') : h('span', { key: path, className: 'nx-file' }, text)
          })),
        events.length > 0 && h('details', null, h('summary', null, `${t('boardEvents')} · ${events.length}`),
          [...events].reverse().map((event, i) => {
            const phase = palette.get(event.phase)
            const outcome = event.end === undefined ? t('boardRunning') : event.outcome && (event.verification || event.outcome !== 'passed')
              ? t(checks[event.outcome]) : ''
            const attempt = event.attempt && ntext(t(attempts[event.attempt]), event.repeatCount ?? 1)
            return h('div', { key: i, className: 'nx-inline nx-event' }, clock(event.start), name(event.agentId),
              h('span', { style: { color: phase?.color } }, phase?.name), elapsed((event.end ?? now) - event.start), outcome, attempt,
              h('span', null, event.label || event.tool))
          }))))
  }
  return { Tree, Journal, Notice }
}
