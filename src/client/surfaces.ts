import type { ReactNode } from 'react'
import { maxMessageLength } from '../dashboard.ts'
import { cardFromMeta, isCard } from '../card-data.ts'
import type { ReplyCard } from '../reply.ts'
import { record, unknownCardMessage } from '../templates.ts'
import { presetId } from '../shared.ts'
import { createBoard } from './board.ts'
import { createCard } from './cards.ts'
import { createDecision } from './decision.ts'
import { createLiveStore } from './live-store.ts'
import { createModal } from './modal.ts'
import { settingsTransport } from './store.ts'
import type { Client, DocumentPortal, SlotProps } from './index.ts'
import type { Translate } from './models.ts'

const boardKind = 'nexusboard', boardKey = 'dsh-nexus/board', cardKey = 'nexus-delivery'
interface ChatEvent {
  type: string; surfaceOp?: string
  data: { turn: number; meta?: unknown; interrupted?: boolean; message?: { isError?: boolean; content?: unknown[] } }
}
interface Match { event: ChatEvent }
interface TurnCard { turn: number; card?: ReplyCard }
function readCard(_: unknown, { event }: Match): TurnCard {
  return { turn: event.data.turn, card: cardFromMeta(event.data.meta) }
}

// The Conversation assembler owns paging, forks and replacement windows. Attach only the
// settled card to its own turn; never reconstruct an old reply from the current template.
export const cardDefinition = {
  kind: cardKey,
  match({ type, data }: ChatEvent) {
    if (type !== 'tool/result' || data.message?.isError || !record(data.meta) || data.meta.nexusDelivery !== 1 || !data.meta.terminal) return null
    return { id: String(data.turn), role: 'start' }
  },
  start: readCard, update: readCard,
  buildLocationData({ state }: { state?: TurnCard }, scope: string) {
    return scope === 'turn' && state?.card ? { kind: 'turn', turn: state.turn, key: cardKey, value: state.card } : null
  },
}

const noteKey = 'nexus-delivery-note'
interface DeliveryNote { turn: number; text: string }
function deliveryText({ data }: ChatEvent) {
  return data.message?.content?.flatMap(b => record(b) && b.type === 'text' && typeof b.text === 'string' ? [b.text] : []).join('\n').trim() ?? ''
}

// Claim only a settled Nexus delivery containing plain text and one call. Other steps,
// interrupted output and richer messages stay with the native assistant renderer.
export const noteDefinition = {
  kind: noteKey, target: 'chat',
  match(event: ChatEvent) {
    if (event.type !== 'assistant/message' || event.surfaceOp !== 'append' || event.data.interrupted) return null
    const blocks = event.data.message?.content
    if (!Array.isArray(blocks) || blocks.length < 2) return null
    let deliver = false
    for (const b of blocks) {
      if (!record(b)) return null
      if (b.type === 'text' && typeof b.text === 'string') continue
      if (deliver || b.type !== 'tool-call' || b.name !== 'nexus_card') return null
      try {
        const input = typeof b.arguments === 'string' ? JSON.parse(b.arguments) : b.arguments
        if (!record(input) || input.action !== 'deliver') return null
      } catch { return null }
      deliver = true
    }
    return deliver && deliveryText(event) ? { id: String(event.data.turn), role: 'start', exclusive: true } : null
  },
  start(_: unknown, { event }: Match) { return { turn: event.data.turn, text: deliveryText(event) } },
  update({ state }: { state: DeliveryNote }, { event }: Match) {
    return { turn: state.turn, text: state.text + '\n\n' + deliveryText(event) }
  },
  buildLocationData({ state }: { state?: DeliveryNote }, scope: string) {
    return scope === 'turn' && state ? { kind: 'turn', turn: state.turn, key: noteKey, value: state.text } : null
  },
  buildViewNode: () => null,
}

interface Pane {
  openTabIn(sessionId: string, kind: string): string | undefined
  openResource(address: string, options?: { params: { line: number } }): void
}
export interface SurfaceServices {
  sidebarRight: Pane
  sidebarRightTabs: { register(entry: { id: string; kind: string; title(): string }): () => void }
  uiWorkspace: { openSession(address: string | { parentSessionId: string; childSessionId: string; mode: 'continuable' }): void }
  uiConversation: { events: { register(def: typeof cardDefinition | typeof noteDefinition): () => void } }
}
interface Tail {
  t: Translate; openFile(path: string, options?: { line: number }): void
  turn: { data: { get(key: string): unknown } }
}
type Seat = 'trigger' | 'dock' | 'panel'

// DSH session file addresses retain workspace-relative resolution and encode path components separately.
export function fileAddress(sessionId: string, file: string, hostId?: string) {
  const path = file.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '')
  const encode = (part: string) => encodeURIComponent(part).replace(/%3A/gi, ':')
  const query = hostId ? '?host=' + encodeURIComponent(hostId) : ''
  return 'dsh-resource://file/session/' + encode(sessionId) + '/' + path.split('/').map(encode).join('/') + query
}

interface EntryProps { sessionId: string; hostId?: string; t: Translate; Portal: DocumentPortal }

export function createSurfaces(React: typeof import('react'), ctx: Client, locale: 'dsh.nexus', fallbackPortal: DocumentPortal) {
  const h = React.createElement
  const { Board, Trigger, Anchor } = createBoard(React)
  const Decision = createDecision(React), Card = createCard(React), Modal = createModal(React)
  let sidebar: Pane | undefined, workspace: SurfaceServices['uiWorkspace'] | undefined
  let cards = false
  const feed = createLiveStore(settingsTransport(window), () => cards)
  let coordinator: Client['remote']['session'] | undefined
  let children: Client['remote']['subagents'] | undefined
  ctx.inject(['remote:session'], scope => scope.effect(() => {
    coordinator = scope.remote.session
    feed.refresh()
    return () => { coordinator = undefined; feed.refresh() }
  }))
  ctx.inject(['remote:subagents'], scope => scope.effect(() => {
    children = scope.remote.subagents
    feed.refresh()
    return () => { children = undefined; feed.refresh() }
  }))
  const prompts = new Map<string, HTMLDivElement>()
  ctx.effect(() => () => feed.dispose())
  ctx.on('connection/reset', () => feed.refresh())
  function Live({ sessionId, hostId, t, seat, Portal }: EntryProps & { seat: Seat }) {
    const [modal, setModal] = React.useState(false)
    const compare = seat === 'panel' || modal
    const source = React.useMemo(() => feed.source(sessionId, compare), [sessionId, compare])
    const { update, error } = React.useSyncExternalStore(source.subscribe, source.snapshot)
    const [notice, setNotice] = React.useState<'visitError' | 'fileError' | 'boardMainError'>()
    const prompt = React.useRef<HTMLDivElement>(null)
    const decisionId = update?.decision?.id
    React.useLayoutEffect(() => {
      const node = prompt.current
      if (seat !== 'dock' || !decisionId || !node) return
      prompts.set(sessionId, node)
      return () => { if (prompts.get(sessionId) === node) prompts.delete(sessionId) }
    }, [seat, sessionId, decisionId])
    React.useEffect(() => {
      if (!notice) return
      const timer = setTimeout(() => setNotice(undefined), 4000)
      return () => clearTimeout(timer)
    }, [notice])
    if (!update) return seat === 'dock' ? null : error ? h('span', { role: 'alert', className: 'nexus-field-error' }, t('liveError'))
      : h('span', { className: 'nexus-model-loader', role: 'status', 'aria-label': t('loading') })
    const { activity, decision, tasks, config, cwd, cards: publications, sessions } = update
    function currentWorker(id: string) {
      const live = source.snapshot()
      const start = activity.workers.find(worker => worker.id === id)?.startedAt
      if (!live.error && id !== sessionId) return live.update?.activity.workers.find(worker => worker.id === id && worker.startedAt === start)
    }
    const props = {
      activity, t, sessionId, title: update.title, tasks, config, cwd, cards: publications, sessions,
      pendingDecision: !!decision, messages: update.messages,
      messageTargets: error ? [] : update.messageTargets?.filter(id => id === sessionId
        ? typeof coordinator?.prompt === 'function' : typeof children?.prompt === 'function'),
      async sendMessage(id: string, text: string) {
        const live = source.snapshot()
        if (live.error || !live.update?.messageTargets?.includes(id) || !text.trim() || text.length > maxMessageLength) throw new Error('stale')
        // A human prompt must go through the Gateway, never an agent's send_message tool.
        const request = { requestId: 'nexus-' + crypto.randomUUID(), clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          content: [{ type: 'text' as const, text }] }
        if (id === sessionId) {
          const result = await coordinator?.prompt?.({ ...request, sessionId, mode: 'steer' })
          if (!result?.ok || !result.value.accepted) throw new Error('Not accepted')
        } else {
          if (!currentWorker(id)) throw new Error('stale')
          const result = await children?.prompt?.({ ...request, childSessionId: id, delivery: 'steer' })
          if (!result?.ok || !result.value.messageId) throw new Error('Not accepted')
        }
      },
      open() {
        if (sidebar && window.matchMedia('(min-width: 900px)').matches) {
          try { if (sidebar.openTabIn(sessionId, boardKind)) return } catch { /* No adopted view. */ }
        }
        setModal(true)
      },
      async stop(id: string) {
        if (!children || currentWorker(id)?.status !== 'running') throw new Error('stale')
        const result = await children.interruptByUser(id)
        if (!result.ok || !result.value.accepted) throw new Error('Not accepted')
      },
      visit(id: string) {
        try {
          if (!workspace || !currentWorker(id)) throw new Error()
          workspace.openSession({ parentSessionId: sessionId, childSessionId: id, mode: 'continuable' })
          setModal(false)
        } catch { setNotice('visitError') }
      },
      visitSession() {
        try {
          if (!workspace || source.snapshot().error) throw new Error()
          workspace.openSession(sessionId)
          setModal(false)
        } catch { setNotice('boardMainError') }
      },
      visitMain(target: string) {
        try {
          const id = source.decisionTarget(target)
          if (!workspace || !id) throw new Error()
          workspace.openSession(id)
          setModal(false)
          // Let the overview restore its trigger before focusing the same deferred prompt.
          const node = id === sessionId && prompts.get(id)
          if (node) node.ownerDocument.defaultView?.requestAnimationFrame(() => {
            if (prompts.get(id) === node) node.querySelector<HTMLButtonElement>('.nexus-decision-reopen')?.focus()
          })
        } catch { setNotice('boardMainError') }
      },
      openFile(file: string, line?: number) {
        try {
          if (!sidebar || !source.snapshot().update?.activity.files.some(item => item.path === file)) throw new Error()
          sidebar.openResource(fileAddress(sessionId, file, hostId), line ? { params: { line } } : undefined)
          setModal(false)
        } catch { setNotice('fileError') }
      },
    }
    function frame(body: ReactNode) {
      const content = h(React.Fragment, null, (error || notice) && h('div', { role: 'alert', className: 'nexus-field-error' },
        t(notice ?? 'liveError')), body)
      if (!modal) return h('div', { className: 'nexus-board-pane nexus-board-frame' }, content)
      return h(Portal, null, h(Modal, { wide: true, className: 'nexus-board-dialog', title: t('boardTitle'),
        closeLabel: t('close'), onClose: () => setModal(false) }, h('div', { className: 'nexus-board-frame' }, content)))
    }
    if (seat === 'panel') return h(Board, { ...props, frame })
    return h(React.Fragment, null, seat === 'trigger' ? h(Trigger, props) : h(Anchor, props),
      seat === 'dock' && decision && h('div', { key: decision.id, ref: prompt, style: { display: 'contents' } },
        h(Decision, { t, decision, Portal,
          answer: input => feed.answer(sessionId, input) })),
      modal && h(Board, { ...props, frame }))
  }
  function registerSeat(name: string, seat: Seat, key?: string) {
    return ctx.slots.register({ name, locale, id: key ? undefined : boardKey, key }, function Seat(props: SlotProps) {
      const { sessionId, t } = props
      const selected = props.useProjection('agentPreset')
      const hostId = props.useProjection('workingDirectoryHost')?.id
      const session = props.useSessions(state => state.byId[sessionId])
      const Portal = props.useDocumentPortal?.() ?? fallbackPortal
      if (session?.origin === 'subagent' || (selected ?? session?.projectionValues?.agentPreset) !== presetId) return null
      return h(Live, { key: sessionId, sessionId, hostId, seat, t, Portal })
    })
  }
  const dock = 'conversation.input.dock', tab = 'sidebar.right.pane.tab'
  ctx.slots.inject(dock, () => registerSeat(dock, 'dock'))
  ctx.inject(['uiWorkspace'], scope => scope.effect(() => {
    workspace = scope.uiWorkspace
    return () => { workspace = undefined }
  }))
  ctx.inject(['sidebarRight', 'sidebarRightTabs'], scope => {
    const t = scope.locale.bind(locale)
    scope.effect(() => scope.sidebarRightTabs.register({ id: boardKey, kind: boardKind, title: () => t('boardTitle') }))
    scope.slots.inject(tab, () => {
      const off = registerSeat(tab, 'panel', boardKey)
      sidebar = scope.sidebarRight
      return () => { sidebar = undefined; off() }
    })
  })
  ctx.inject(['uiConversation'], scope => {
    const name = 'conversation.chat.turnTail'
    scope.slots.inject(name, () => {
      const release = scope.uiConversation.events.register(cardDefinition)
      const releaseNote = scope.uiConversation.events.register(noteDefinition)
      const off = scope.slots.register({ name, id: cardKey, locale }, function Delivery({ t, turn, openFile }: Tail) {
        const card = turn.data.get(cardKey)
        const note = turn.data.get(noteKey)
        const extra = typeof note === 'string' ? note : undefined
        if (!isCard(card)) return extra ? h('div', { className: 'nexus-reply-intro' }, extra) : null
        return h(Card, { card, t, extra, openFile: (file, line) => openFile(file, line ? { line } : undefined) })
      })
      cards = true
      feed.refresh()
      return () => { cards = false; off(); releaseNote(); release() }
    })
  })
  const tool = 'tool.call.toolview'
  ctx.slots.inject(tool, () => ctx.slots.register({ name: tool, key: 'nexus_card', locale },
    function Tool({ block, t }: { block: { isError?: boolean; content?: readonly unknown[] }; t: Translate }) {
      if (!block.isError) return null
      // The Host puts the thrown message in a text block, including for nested program calls.
      const reason = block.content?.flatMap(row => record(row) && row.type === 'text' && typeof row.text === 'string' ? [row.text] : [])
        .join('\n').trim().replace(/^Error:\s*/, '')
      const message = reason === unknownCardMessage ? t('cardToolMissing') : reason || t('cardToolFailed')
      return h('span', { className: 'nexus-field-error', role: 'alert' }, message)
    }))
  return function BoardEntry(props: EntryProps) { return h(Live, { ...props, seat: 'trigger' }) }
}
