import type { FormEvent, KeyboardEvent } from 'react'
import { maxMessageLength } from '../dashboard.ts'
import type { BoardControls } from './board.ts'
import type { SessionView } from './board-data.ts'
import { agentMessages, decisionNotes } from './board-records.ts'
import type { BoardTarget, createDrafts } from './board-records.ts'
import type { Translate } from './models.ts'

export const zh = { nodeNotes: '备注', nodeDiscussion: '讨论', nodeSend: '发送', nodeWrite: '发给{agent}…',
  nodeSendFailed: '发送失败，消息仍保留在输入框中。', nodeUser: '你', nodeNotAvailable: '当前代理不可接收消息', nodeSending: '正在发送…' }
export const en: Record<keyof typeof zh, string> = { nodeNotes: 'Notes', nodeDiscussion: 'Discussion', nodeSend: 'Send', nodeWrite: 'Message {agent}…',
  nodeSendFailed: 'Could not send. Your draft was kept.', nodeUser: 'You', nodeNotAvailable: 'This agent cannot receive messages right now.', nodeSending: 'Sending…' }

interface Props { t: Translate; view: SessionView; target: BoardTarget; drill(target: BoardTarget): void }

export function createRecords(React: typeof import('react')) {
  const h = React.createElement
  function heading(text: string, size: number, path: string) {
    return h('h3', { className: 'nx-node-heading' }, h('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.7, strokeLinejoin: 'round', strokeLinecap: 'round', 'aria-hidden': true }, h('path', { d: path })), text, h('small', null, size))
  }
  function stamp(at: number) {
    const date = new Date(at)
    return h('time', { title: date.toLocaleString() }, date.toDateString() === new Date().toDateString()
      ? date.toLocaleTimeString([], { hour12: false }) : date.toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }))
  }
  function actor(props: Props, id: string | null) {
    const { t, view, target, drill } = props
    if (id === null) return h('b', null, t('nodeUser'))
    const name = view.name(id)
    return target.kind === 'agent' && target.id === id ? h('b', { title: name }, name)
      : h('button', { type: 'button', title: name, className: 'nx-node-link', onClick: () => drill({ kind: 'agent', id }) }, name)
  }
  function Notes(props: Props) {
    const { t, view, target, drill } = props
    const notes = React.useMemo(() => decisionNotes(view.session, target), [view.session, target])
    const titles = React.useMemo(() => new Map(view.session.tasks?.tasks.map(n => [n.id, n.title])), [view.session.tasks])
    return h('section', { className: 'nx-node-part nx-notes' },
      heading(t('nodeNotes'), notes.length, 'M14 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M8 9h4M8 13h2m2 3 1-4L20 5a1.8 1.8 0 0 1 2.5 2.5l-7 7Z'),
      notes.length > 0 && h('ol', null, notes.map(({ revision, taskId, author, at, text }) => h('li', { key: revision + ':' + taskId },
        h('div', { className: 'nx-byline' }, actor(props, author),
          (target.kind !== 'task' || taskId !== target.id) && h('button', { type: 'button', className: 'nx-node-link nx-note-task', title: titles.get(taskId),
            onClick: () => drill({ kind: 'task', id: taskId }) }, titles.get(taskId)), stamp(at)), h('p', null, text)))))
  }
  function Discussion(props: Props & { controls?: BoardControls; drafts: ReturnType<typeof createDrafts> }) {
    const { view, t, target: { id }, controls, drafts } = props
    const messages = React.useMemo(() => agentMessages(view.session, id), [view.session, id])
    const log = React.useRef<HTMLDivElement>(null)
    const follow = React.useRef(true)
    const input = React.useRef<HTMLTextAreaElement>(null)
    const { text, state } = React.useSyncExternalStore(drafts.subscribe, () => drafts.read(id))
    const canSend = !!controls && !!view.session.messageTargets?.includes(id)
    const placeholder = t('nodeWrite').replace('{agent}', () => view.name(id))
    React.useLayoutEffect(() => {
      const el = log.current
      if (el && follow.current) el.scrollTop = el.scrollHeight
    }, [messages.at(-1)?.id])
    React.useLayoutEffect(() => {
      const el = input.current
      if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px` }
    }, [text, canSend])
    async function send(e: FormEvent) {
      e.preventDefault()
      if (!canSend || !controls || !text.trim()) return
      follow.current = true
      await drafts.send(id, controls.sendMessage)
      input.current?.focus({ preventScroll: true })
    }
    function keyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
      if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || e.shiftKey) return
      e.preventDefault(); e.currentTarget.form?.requestSubmit()
    }
    return h('section', { className: 'nx-node-part nx-discussion' },
      heading(t('nodeDiscussion'), messages.length, 'M21 11.5a9 9 0 0 1-9 9 10 10 0 0 1-4-.9L3 21l1.4-4.9A9 9 0 1 1 21 11.5ZM8 10h8M8 14h5'),
      h('div', { className: 'nx-thread scrollable', ref: log, role: 'log', 'aria-label': t('nodeDiscussion'),
        onScroll: event => { const el = event.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 18 } },
        messages.map(message => h('article', { key: message.id, className: 'nx-bubble', 'data-user': message.from === null },
          h('div', { className: 'nx-byline' }, h('span', { className: 'nx-route' }, actor(props, message.from), ' → ', actor(props, message.to)), stamp(message.at)),
          h('p', null, message.text)))),
      (canSend || !!text) && h('form', { className: 'nx-compose', onSubmit: send },
        h('textarea', { rows: 1, ref: input, maxLength: maxMessageLength, value: text, placeholder, 'aria-label': placeholder, readOnly: state === 'sending', onKeyDown: keyDown,
          onChange(event) { drafts.edit(id, event.currentTarget.value) } }),
        h('button', { type: 'submit', title: t('nodeSend'), disabled: !canSend || state === 'sending' || !text.trim(),
          'aria-label': t(state === 'sending' ? 'nodeSending' : 'nodeSend') },
          h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', fill: 'none', 'aria-hidden': true },
            h('path', { d: 'M8 13V3m-5 5 5-5 5 5' })))),
      state === 'failed' ? h('p', { role: 'alert' }, t('nodeSendFailed')) : !canSend && controls && h('small', null, t('nodeNotAvailable')))
  }
  return { Notes, Discussion }
}
