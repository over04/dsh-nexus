import type { ReactNode } from 'react'
import { phaseColor } from '../phases.ts'
import type { BoardControls } from './board.ts'
import { createBoardExplorer } from './board-explorer.ts'
import { elapsed, taskTime, telemetryAt } from './board-data.ts'
import type { SessionView, TaskRow } from './board-data.ts'
import { taskStates } from './board-tree.ts'
import { createWorkCard } from './cards.ts'
import type { Translate } from './models.ts'
import { createBoardHistory } from './task-activity-view.ts'

export function taskPhaseProgress(view: SessionView, row: TaskRow, now: number) {
  const events = row.task.kind === 'goal' ? row.events : row.rounds.flatMap(round => round.events)
  const telemetry = telemetryAt(view.session.activity, events, now)
  const active = new Set(events.filter(event => event.end === undefined).map(event => event.phase))
  return (view.session.config?.phases ?? []).map(({ name }) => ({ name, active: active.has(name),
    recorded: (telemetry.counts[name] ?? 0) > 0, duration: telemetry.durations[name] ?? 0 }))
}

function startedAt(row: TaskRow) {
  let earliest: number | undefined
  const include = (time: number) => { earliest = earliest === undefined ? time : Math.min(earliest, time) }
  function collect(branch: TaskRow) {
    for (const round of branch.rounds) {
      for (const run of round.runs) include(run.startedAt)
      for (const event of round.events) include(event.start)
    }
    if (row.task.kind === 'goal') for (const child of branch.children) collect(child)
  }
  collect(row)
  return earliest
}

interface DetailProps {
  t: Translate; view: SessionView; row: TaskRow; now: number; controls?: BoardControls;
  openTask(id: string): void; visitDecision?(): void
}

export function createTaskDetail(React: typeof import('react')) {
  const h = React.createElement
  const Card = createWorkCard(React)
  const { RelatedFiles } = createBoardExplorer(React)
  const { TaskHistory } = createBoardHistory(React)
  function RelatedTasks({ label, ids, view, openTask }: { label: string; ids: string[]; view: SessionView; openTask(id: string): void }) {
    return ids.length > 0 && h('div', { className: 'nx-detail-references' }, h('strong', null, label), ids.map(id => {
      const task = view.session.tasks?.tasks.find(item => item.id === id)
      return task ? h('button', { className: 'nx-plain nx-detail-link', type: 'button', key: id, onClick: () => openTask(id) }, task.title)
        : h('span', { key: id }, id)
    }))
  }
  return function TaskDetail({ t, view, row, now, controls, openTask, visitDecision }: DetailProps) {
    const { task } = row
    const owners = task.owners.map(view.name).join(' · ')
    const start = startedAt(row)
    const started = start === undefined ? undefined : new Date(start)
    const steps = taskPhaseProgress(view, row, now)
    const publications = view.session.cards?.filter(item => item.taskId === task.id) ?? []
    const labeled = (label: string, value: ReactNode) => h('div', null, h('dt', null, label), h('dd', null, value))
    const workers = view.workers.filter(worker => task.owners.includes(worker.id))
    return h('article', { className: 'nx-task-detail nx-detail', 'aria-label': task.title, 'data-task-id': task.id },
      h('header', { className: 'nx-detail-header' },
        h('p', { className: 'nx-detail-session' }, view.session.title),
        h('h2', { className: 'nx-detail-title' }, task.title),
        h('dl', { className: 'nx-detail-facts' },
          labeled(t('boardStatus'), h('span', { className: 'nx-detail-status', 'data-status': task.status }, t(taskStates[task.status]))),
          owners && labeled(t('boardOwners'), owners),
          labeled(t('boardTaskElapsed'), h('span', { className: 'nx-task-time' }, elapsed(taskTime(row, now)))),
          started && Number.isFinite(started.getTime()) && labeled(t('boardStarted'), h('time', { dateTime: started.toISOString() }, started.toLocaleString())))),
      steps.length > 0 && h('section', { className: 'nx-detail-section' }, h('h3', null, t('boardPhaseProgress')),
        h('ol', { className: 'nx-phase-steps' }, steps.map(step => h('li', { key: step.name, 'data-active': step.active },
          h('span', { className: 'nx-phase-step-name' }, h('i', { className: 'nx-dot', style: { color: phaseColor(step.name) }, 'aria-hidden': true }), step.name),
          h('span', { className: 'nx-phase-step-state' }, t(step.active ? 'boardOngoing' : step.recorded ? 'boardPhaseRecorded' : 'boardPhaseEmpty')),
          step.recorded && h('span', { className: 'nx-task-time' }, elapsed(step.duration)))))),
      (task.note || publications.length > 0) && h('section', { className: 'nx-detail-section' },
        h('h3', null, t(task.status === 'completed' || publications.length ? 'boardTaskResult' : 'boardTaskNote')),
        task.note && h('p', { className: 'nx-detail-note' }, task.note),
        publications.map(({ id, card }) => h(Card, { key: id, t, template: card.template, data: { ...card.work, blocks: card.blocks } }))),
      h(TaskHistory, { t, view, row, now, openTask }),
      row.files.length > 0 && h('section', { className: 'nx-detail-section' }, h('h3', null, t('boardFiles')),
        h(RelatedFiles, { t, view, files: row.files, openFile: controls?.openFile })),
      h('section', { className: 'nx-detail-section' }, h('h3', null, t('boardRelated')),
        visitDecision && h('button', { type: 'button', className: 'nx-plain nx-detail-link', onClick: visitDecision }, t('boardPendingDecision'), ' · ', t('boardMainChat')),
        controls ? h('button', { type: 'button', className: 'nx-plain nx-detail-link', onClick: controls.visitSession }, view.session.title, ' ↗')
          : h('span', null, view.session.title),
        workers.map(worker => controls
          ? h('button', { type: 'button', key: worker.id, className: 'nx-plain nx-detail-link', onClick: () => controls.visit(worker.id) }, worker.name, ' ↗')
          : h('span', { key: worker.id }, worker.name)),
        h(RelatedTasks, { label: t('boardDepends'), ids: task.dependsOn, view, openTask }),
        task.mergedInto && h(RelatedTasks, { label: t('boardMergedInto'), ids: [task.mergedInto], view, openTask })))
  }
}
