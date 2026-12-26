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

type ReactApi = typeof import('react')
type PortalProps = { children?: ReactNode }
type PortalApi = { createPortal(children: ReactNode, container: Element): ReactNode }
type Dispose = () => void
type CatalogEvent = 'llm/adapters-updated' | 'llm/models-updated' | 'credentials/record-updated' | 'credentials/reference-updated'

interface SessionSummaryLike {
  origin?: string
  blank?: boolean
  projectionValues?: { agentPreset?: string }
}

interface SlotProps {
  sessionId: string; t: Translate
  useSessions<T>(pick: (state: { byId: Record<string, SessionSummaryLike> }) => T): T
  useProjection(key: 'agentPreset' | 'agentPresetSelectable'): string | boolean | null | undefined
  useDocumentPortal?(): ComponentType<PortalProps>
}

interface Client {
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
    $on(event: 'settings/document-updated', fn: (namespace: string) => void): Dispose
    $on(event: CatalogEvent, fn: () => void): Dispose
    models: { catalog(): Promise<CatalogReply> }
    session: { modelCatalog(): Promise<CatalogReply> }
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
        style.textContent = css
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
      ctx.inject(['pluginNavigation', 'layout', 'remote.session'], scope => {
        let modernCatalog: (() => Promise<CatalogReply>) | undefined
        const catalog = modelCatalog(() => modernCatalog ? modernCatalog() : scope.remote.session.modelCatalog())
        scope.inject(['remote.models'], modern => {
          modern.effect(() => {
            modernCatalog = () => modern.remote.models.catalog()
            catalog.refresh()
            return () => { modernCatalog = undefined; catalog.refresh(true) }
          })
        })
        const { Bar, Settings } = createSettings(React, catalog.directory, presetLocale,
          text => scope.locale.resolveText(text), scope.locale.bind('model'))
        const events: CatalogEvent[] = ['llm/adapters-updated', 'llm/models-updated', 'credentials/record-updated', 'credentials/reference-updated']
        for (const event of events) scope.effect(() => scope.remote.$on(event, () => catalog.refresh()))
        scope.effect(() => scope.remote.$on('settings/document-updated', namespace => {
          catalog.refresh()
          if (namespace === 'subagent-model-selection-settings') refresh()
        }))
        scope.on('connection/reset', () => { catalog.refresh(true); refresh() })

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
          return h(Settings, { store: getStore(session ?? ''), t, back: session ? back : undefined })
        }
        const config = 'plugins.bundle.config'
        scope.slots.inject(config, () => scope.slots.register({ name: config, key: bundle, locale }, Configuration))

        function toolbar(header: boolean) {
          return function NexusBar(props: SlotProps) {
            const { sessionId, t } = props
            const selected = props.useProjection('agentPreset')
            const selectable = props.useProjection('agentPresetSelectable')
            const session = props.useSessions(s => s.byId[sessionId])
            const started = selectable == null ? session?.blank === false : selectable === false || selectable === 'started'
            const inHeader = session?.blank === false || started
            const Portal = props.useDocumentPortal?.() ?? LegacyPortal
            if (session?.origin === 'subagent' || (selected ?? session?.projectionValues?.agentPreset) !== presetId || header !== inHeader) return null
            return h(Bar, { key: sessionId, t, started, store: getStore(sessionId), Portal, open() {
              origin = sessionId
              scope.pluginNavigation.openBundle(bundle)
            } })
          }
        }
        const hero = 'conversation.hero.options', header = 'conversation.session.header.utilities'
        scope.slots.inject(hero, () => scope.slots.register({ name: hero, id: 'nexus-profiles', locale, order: -100 }, toolbar(false)))
        scope.slots.inject(header, () => scope.slots.register({ name: header, id: 'nexus-header', locale, order: -50 }, toolbar(true)))
      })
    } }
  },
})
