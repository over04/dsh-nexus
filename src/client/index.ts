import type { ComponentType, ReactNode } from 'react'
import { presetId } from '../shared'
import { zh, en, presetText } from './locale'
import type { Label } from './locale'
import { createPresetMenu, noSystemMenu } from './menu'
import { errorLabel, modelLabel, targetFor } from './models'
import type { Directory, PreferenceTarget } from './models'
import { createModelPicker } from './model-picker'
import { SessionSettings, settingsTransport } from './store'
import type { SettingsError, Transport } from './store'
import { css } from './style'

type ReactApi = typeof import('react')
type Dispose = () => void
type Translate = (label: Label) => string

interface SessionSummaryLike {
  origin?: string
  blank?: boolean
  projectionValues?: { agentPreset?: string }
}

interface SlotProps {
  sessionId: string; locked?: boolean; t: Translate
  useSessions<T>(pick: (state: { byId: Record<string, SessionSummaryLike> }) => T): T
  useProjection(key: 'agentPreset' | 'agentPresetSelectable'): string | boolean | null | undefined
  useMobile(): boolean
  useDocumentPortal(): ComponentType<{ children?: ReactNode }>
  openPane?(pane: { key: string; title: string }): void
  dismiss?(): void
  reportFailure?(message: string): void
}

interface Client {
  locale: {
    register(key: string, dict: { zh: typeof zh; en: typeof en }): Dispose
    resolveText(text: string | Record<string, string>): string
    bind(key: 'settings.agentPreset' | 'dsh.nexus' | 'model'): (key: string) => string
  }
  slots: {
    inject(slot: string, run: () => Dispose): Dispose
    register<P extends SlotProps>(options: { name: string; locale: string; id?: string; key?: string; order?: number }, render: ComponentType<P>): Dispose
  }
  effect(body: () => Dispose): void
  inject(keys: string[], run: (ctx: Client) => void): void
  remote: { $on(event: 'settings/document-updated', fn: (namespace: string) => void): Dispose }
  on(event: 'connection/reset', fn: () => void): Dispose
  modelDirectories: { directoryFor(id: string): Directory }
}

declare global {
  interface Window {
    __ModuleLoader__: { load(module: { id: string; factory(require: (id: 'react') => ReactApi): { inject: string[]; apply(ctx: Client): void } }): void }
    __DSH_TRANSPORT__?: { fetch?: Transport }
  }
}

const key = 'nexus-worker-models'
const locale = 'dsh.nexus'
const maxCachedStores = 64

window.__ModuleLoader__.load({
  id: 'dsh-nexus',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const PresetMenu = createPresetMenu(React)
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
      ctx.effect(() => ctx.remote.$on('settings/document-updated', namespace => {
        if (namespace === 'subagent-model-selection-settings') refresh()
      }))
      ctx.on('connection/reset', refresh)

      type Details = SlotProps & { store: SessionSettings }
      function visible(component: ComponentType<Details>) {
        return function NexusOnly(props: SlotProps) {
          const selected = props.useProjection('agentPreset')
          const recorded = props.useSessions(s => s.byId[props.sessionId]?.projectionValues?.agentPreset)
          const child = props.useSessions(s => s.byId[props.sessionId]?.origin === 'subagent')
          if (child || (selected ?? recorded) !== presetId) return null
          return h(component, { ...props, key: props.sessionId, store: getStore(props.sessionId) })
        }
      }

      function useSessionStarted(props: SlotProps): boolean {
        const selectable = props.useProjection('agentPresetSelectable')
        const blank = props.useSessions(s => s.byId[props.sessionId]?.blank)
        return selectable === false || selectable === 'started' || blank === false
      }

      function useSettings(store: SessionSettings, started = false) {
        const state = React.useSyncExternalStore(store.subscribe, store.snapshot)
        React.useLayoutEffect(() => store.mount(started), [store, started])
        return state
      }

      function iconSvg(id: string, size: number, className: string) {
        return h('svg', { width: size, height: size, className, 'data-icon': id, 'aria-hidden': true },
          h('use', { href: '#' + id }))
      }

      function retry(store: SessionSettings, t: Translate, error: SettingsError, label: Label) {
        const text = `${t(label)} · ${t(errorLabel[error])} · ${t('retry')}`
        return h('button', { type: 'button', className: 'nexus-action', onClick: () => void store.refresh(), onContextMenu: noSystemMenu },
          h('span', { className: 'nexus-truncate', role: 'status' }, text))
      }

      function LockedPresetBadge({ text, t }: { text: string; t: Translate }) {
        return h('span', {
          className: 'nexus-badge',
          'aria-label': `${t('preset')}: ${text} (${t('lockedTag')})`,
          onContextMenu: noSystemMenu,
        },
        iconSvg('dsw-icon-agent-preset-outline-regular', 15, 'nexus-preset-icon'),
        h('span', { className: 'nexus-title' }, t('workers')),
        h('span', { className: 'nexus-truncate' }, text))
      }

      function WorkerPreset(props: Details) {
        const { store, t } = props
        const started = useSessionStarted(props)
        const { data, error, pending } = useSettings(store, started)
        const [presetError, setPresetError] = React.useState(false)
        const items = data?.presets.map(p => presetText(p, presetLocale)) ?? []
        const active = items.find(p => p.id === (pending?.preset ?? data?.preset))
        const saving = Boolean(pending && 'preset' in pending)
        const text = !data ? t('loading') : saving ? t('saving') : active?.name ?? t(items.length ? 'missing' : 'none')
        if (data?.locked || (started && data)) {
          return h(LockedPresetBadge, { text, t })
        }
        return error && (!data || presetError) ? retry(store, t, error, 'workers') :
          h(PresetMenu, { label: t('preset') + ': ' + text, current: active?.id, busy: saving || !data, items,
            choose: preset => void store.load({ preset }).then(() => setPresetError(!!store.snapshot().error)) },
            h('span', { className: 'nexus-title' }, t('workers')), h('span', { className: 'nexus-truncate' }, text))
      }

      const hero = 'conversation.hero.options'
      const headerUtilities = 'conversation.session.header.utilities'
      const menu = 'conversation.input.model.options'
      ctx.slots.inject(hero, () => ctx.slots.register({ name: hero, id: 'nexus-worker', locale, order: -100 }, visible(WorkerPreset)))

      ctx.inject(['modelDirectories'], scope => {
        const { Header, Panel } = createModelPicker(React, text => scope.locale.resolveText(text), scope.locale.bind('model'), iconSvg)
        const pane = 'conversation.input.model.pane'
        function ModelControl(props: Details & { entry?: boolean; pane?: boolean }) {
          const { store, t, entry, locked } = props
          const mobile = props.useMobile()
          const started = useSessionStarted(props)
          const { data, pending, busy, error } = useSettings(store, started)
          const directory = scope.modelDirectories.directoryFor(store.id)
          const state = React.useSyncExternalStore(fn => directory.store.subscribe(fn), () => directory.store.getSnapshot())
          const saving = !!pending && ('models' in pending || 'setting' in pending || 'reasoningEffort' in pending)
          const { name: caption, effort } = data ? modelLabel(data, state, t) : { name: t(error ? 'retry' : 'loading') }
          if (entry) return h('button', {
            type: 'button', className: 'nexus-model-cell', role: 'menuitem', 'data-model-menu-pane': key,
            disabled: !!locked, 'aria-haspopup': 'menu', 'aria-label': `${t('models')}: ${caption}`,
            onClick: () => props.openPane?.({ key, title: t('models') }), onContextMenu: noSystemMenu,
          }, h('span', { className: 'nexus-model-label' }, t('models')),
          h('span', { className: 'nexus-model-value' }, caption), iconSvg('dsw-icon-chevron-right-outline-regular', 12, 'nexus-model-chevron'))
          const target: PreferenceTarget = data ? targetFor(store, data, state, t, !!locked || !!pending) : {
            locked: true, models: [], resets: [], change: async () => t('stale'),
          }
          const common = { store, t, state, target, data, directory, mobile, busy, pending,
            loadError: !data && error ? t(errorLabel[error]) : undefined }
          if (props.pane) return h(Panel, { ...common, embedded: true, reportFailure: props.reportFailure, close: () => props.dismiss?.() })
          return h(Header, { ...common, caption, effort, saving, useDocumentPortal: props.useDocumentPortal })
        }

        function ActiveSessionBar(props: Details) {
          const started = useSessionStarted(props)
          const { data, error } = useSettings(props.store, started)
          if (!data?.locked && !started) return null
          if (error && !data) return retry(props.store, props.t, error, 'workers')
          const preset = data?.presets.find(p => p.id === data.preset)
          const text = preset ? presetText(preset, presetLocale).name : data?.preset ?? props.t('loading')
          return h('div', { className: 'nexus-header-group', onContextMenu: noSystemMenu },
            h(LockedPresetBadge, { text, t: props.t }), h(ModelControl, props))
        }
        scope.slots.inject(hero, () => scope.slots.register({ name: hero, id: key, locale, order: -90 }, visible(ModelControl)))
        scope.slots.inject(headerUtilities, () => scope.slots.register({ name: headerUtilities, id: 'nexus-header', locale, order: -50 }, visible(ActiveSessionBar)))
        scope.slots.inject(menu, () => scope.slots.register({ name: menu, id: key, locale }, visible(props => h(ModelControl, { ...props, entry: true }))))
        scope.slots.inject(pane, () => scope.slots.register({ name: pane, key, locale }, visible(props => h(ModelControl, { ...props, pane: true }))))
      })
    } }
  },
})
