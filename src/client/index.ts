import type { ComponentType, ReactNode } from 'react'
import { presetId } from '../shared'
import { zh, en } from './locale'
import type { Translate, Source } from './models'
import { modelCatalog } from './catalog'
import type { CatalogReply } from './catalog'
import { createSettings } from './settings'
import { SessionSettings, settingsTransport } from './store'
import type { Transport } from './store'
import { css } from './style'
import { createSurfaces } from './surfaces'
import { createTimelinePanel } from './timeline.ts'
import type { SurfaceServices } from './surfaces'
import { createEditor, css as editorCss } from './editor'
import { css as cardsCss } from './cards'
import { css as boardCss } from './board'
import { css as decisionCss } from './decision'

type ReactApi = typeof import('react')
type PortalProps = { children?: ReactNode }
export type DocumentPortal = ComponentType<PortalProps>
type PortalApi = { createPortal(children: ReactNode, container: Element): ReactNode }
type Dispose = () => void
type CatalogEvent = 'llm/adapters-updated' | 'llm/models-updated' | 'credentials/record-updated' | 'credentials/reference-updated'

interface SessionSummaryLike {
  origin?: string
  blank?: boolean
  projectionValues?: { agentPreset?: string }
}

export interface SlotProps {
  sessionId: string; t: Translate
  useSessions<T>(pick: (state: { byId: Record<string, SessionSummaryLike> }) => T): T
  useProjection(key: 'agentPreset' | 'agentPresetSelectable'): string | boolean | null | undefined
  useProjection(key: 'workingDirectoryHost'): { id: string } | null | undefined
  useDocumentPortal?(): ComponentType<PortalProps>
}

interface BoardPrompt { requestId: string; content: { type: 'text'; text: string }[]; clientTimeZone?: string }
type BoardReceipt<T> = Promise<{ ok: true; value: T } | { ok: false }>

export interface Client extends SurfaceServices {
  locale: {
    register(key: string, dict: { zh: typeof zh; en: typeof en }): Dispose
    resolveText(text: string | Record<string, string>): string
    bind(key: 'settings.agentPreset' | 'dsh.nexus' | 'model'): (key: string) => string
  }
  slots: {
    inject(slot: string, run: () => Dispose): Dispose
    register<P>(options: { name: string; locale: string; id?: string; key?: string; order?: number }, render: ComponentType<P>): Dispose
  }
  effect(body: () => Dispose): void
  inject(keys: string[], run: (ctx: Client) => void): void
  remote: {
    subagents: {
      interruptByUser(id: string): BoardReceipt<{ accepted: boolean }>
      prompt?(input: BoardPrompt & { childSessionId: string; delivery: 'steer' }): BoardReceipt<{ messageId: string }>
    }
    $on(event: 'settings/document-updated', fn: (namespace: string) => void): Dispose
    $on(event: CatalogEvent, fn: () => void): Dispose
    models: { catalog(): Promise<CatalogReply> }
    session: {
      modelCatalog(): Promise<CatalogReply>
      prompt?(input: BoardPrompt & { sessionId: string; mode: 'steer' }): BoardReceipt<{ accepted: true }>
    }
  }
  on(event: 'connection/reset', fn: () => void): Dispose
  pluginNavigation: { openBundle(name: string): void }
  layout: { panelInfo: Source<{ activePanelId: string | null }>; selectPanel(id: null): void }
}

declare global {
  interface Window {
    __ModuleLoader__: { load(module: { id: string; factory(require: { (id: 'react'): ReactApi; (id: 'react-dom'): PortalApi }): { inject: string[]; apply(ctx: Client): void } }): void }
    __DSH_TRANSPORT__?: { fetch?: Transport }
  }
}

const bundle = 'dsh-nexus'
const locale = 'dsh.nexus'
const maxCachedStores = 64

window.__ModuleLoader__.load({
  id: 'dsh-nexus',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const LegacyPortal = ({ children }: PortalProps) => createPortal(children, document.body)
    const h = React.createElement
    return { inject: ['slots', 'locale', 'remote'], apply(ctx) {
      ctx.effect(() => ctx.locale.register(locale, { zh, en }))
      // Inject one shared stylesheet in document.head instead of duplicating <style> per mounted slot.
      ctx.effect(() => {
        if (typeof document === 'undefined' || !document.head) return () => {}
        const style = document.createElement('style')
        style.dataset.nexusStyle = 'true'
        style.textContent = [css, boardCss, cardsCss, editorCss, decisionCss].join('\n')
        document.head.appendChild(style)
        return () => { style.remove() }
      })
      const presetLocale = ctx.locale.bind('settings.agentPreset')
      const stores = new Map<string, SessionSettings>()
      ctx.effect(() => () => { stores.forEach(store => store.dispose()); stores.clear() })

      function getStore(id: string) {
        const current = stores.get(id)
        if (current) {
          stores.delete(id)
          stores.set(id, current)
          return current
        }
        const store = new SessionSettings(id, settingsTransport(window))
        stores.set(id, store)
        if (stores.size > maxCachedStores) {
          for (const [oldId, oldStore] of stores) {
            // Never evict an active subscriber or an in-flight mutation.
            if (oldId !== id && oldStore.subscribers === 0 && !oldStore.snapshot().busy) {
              oldStore.dispose()
              stores.delete(oldId)
              if (stores.size <= maxCachedStores) break
            }
          }
        }
        return store
      }
      const refresh = () => {
        for (const store of stores.values()) if (store.subscribers) void store.refresh()
      }
      const BoardEntry = createSurfaces(React, ctx, locale, LegacyPortal)
      let modernCatalog: (() => Promise<CatalogReply>) | undefined
      const catalog = modelCatalog(() => modernCatalog ? modernCatalog() : ctx.remote.session.modelCatalog())
      ctx.inject(['remote:models'], modern => {
        modern.effect(() => {
          modernCatalog = () => modern.remote.models.catalog()
          catalog.refresh()
          return () => { modernCatalog = undefined; catalog.refresh(true) }
        })
      })
      const CardSettings = createEditor(React)
      const { Bar, Settings } = createSettings(React, catalog.directory, presetLocale,
        text => ctx.locale.resolveText(text), ctx.locale.bind('model'))
      const events: CatalogEvent[] = ['llm/adapters-updated', 'llm/models-updated', 'credentials/record-updated', 'credentials/reference-updated']
      for (const event of events) ctx.effect(() => ctx.remote.$on(event, () => catalog.refresh()))
      ctx.effect(() => ctx.remote.$on('settings/document-updated', namespace => {
        catalog.refresh()
        if (namespace === 'subagent-model-selection-settings') refresh()
      }))
      ctx.on('connection/reset', () => { catalog.refresh(true); refresh() })

      // Viewing a session does not require permission to manage plugin bundles.
      let navigate: ((sessionId: string) => void) | undefined
      const listeners = new Set<() => void>()
      const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
      ctx.inject(['pluginNavigation', 'layout'], scope => {
        // Consume a gear navigation once. Opening the same bundle later from Plugins
        // edits the profile library alone, even if a Nexus session is still selected.
        let origin: string | undefined
        const back = () => scope.layout.selectPanel(null)
        scope.effect(() => scope.layout.panelInfo.subscribe(() => {
          if (scope.layout.panelInfo.getSnapshot().activePanelId !== 'plugins') origin = undefined
        }))
        function Configuration({ t }: { t: Translate }) {
          const [session] = React.useState(() => origin)
          React.useLayoutEffect(() => { origin = undefined }, [])
          const store = getStore(session ?? '')
          return h(Settings, { store, t, back: session ? back : undefined }, h(CardSettings, { key: store.id, store, t }))
        }
        const config = 'plugins.bundle.config'
        scope.slots.inject(config, () => scope.slots.register({ name: config, key: bundle, locale }, Configuration))
        scope.effect(() => {
          navigate = sessionId => { origin = sessionId; scope.pluginNavigation.openBundle(bundle) }
          listeners.forEach(fn => fn())
          return () => { navigate = undefined; listeners.forEach(fn => fn()) }
        })
      })

      const enterSession = createTimelinePanel(ctx)
      function toolbar(header: boolean) {
        return function NexusBar(props: SlotProps) {
          const { sessionId, t } = props
          const selected = props.useProjection('agentPreset')
          const selectable = props.useProjection('agentPresetSelectable')
          const hostId = props.useProjection('workingDirectoryHost')?.id
          const open = React.useSyncExternalStore(subscribe, () => navigate)
          const session = props.useSessions(s => s.byId[sessionId])
          const preset = selected ?? session?.projectionValues?.agentPreset
          const main = !!session && session.origin !== 'subagent'
          React.useEffect(() => {
            if (main && typeof preset === 'string') enterSession(sessionId, preset === presetId)
          }, [sessionId, main, preset])
          const started = selectable == null ? session?.blank === false : selectable === false || selectable === 'started'
          const inHeader = session?.blank === false || started
          const Portal = props.useDocumentPortal?.() ?? LegacyPortal
          if (session?.origin === 'subagent' || preset !== presetId || header !== inHeader) return null
          const store = getStore(sessionId)
          return h(Bar, { key: sessionId, t, started, store, Portal, open: open && (() => open(sessionId)) },
            h(BoardEntry, { sessionId, hostId, t, Portal }))
        }
      }
      const hero = 'conversation.hero.options', header = 'conversation.session.header.utilities'
      ctx.slots.inject(hero, () => ctx.slots.register({ name: hero, id: 'nexus-profiles', locale, order: -100 }, toolbar(false)))
      ctx.slots.inject(header, () => ctx.slots.register({ name: header, id: 'nexus-header', locale, order: -50 }, toolbar(true)))
    } }
  },
})
