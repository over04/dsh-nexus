import type { Route, Snapshot } from '../shared.ts'
import { contains, maxScenarioLength, sameRoute, settingFor } from '../shared.ts'
import type { Label } from './locale.ts'
import type { Change, SessionSettings, SettingsError } from './store.ts'

export const errorLabel = {
  retry: 'network', stale: 'stale', locked: 'locked', unavailable: 'unavailable', session: 'session',
  models: 'removed', effort: 'unsupported', preset: 'missing', invalid: 'invalid', response: 'response',
  storage: 'storage', access: 'access', unconfirmed: 'unconfirmed', duplicate: 'duplicate', last: 'last',
  'in-use': 'templateInUse',
} as const satisfies Record<SettingsError, Label>

export interface Source<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}
export interface CatalogModel {
  id: string; name: string; description?: string
  badge?: { text: string | Record<string, string>; tone: 'neutral' | 'info' | 'success' | 'warning' }
  reasoning?: { efforts: readonly { id: string; name: string }[]; defaultEffort?: string }
  inputModalities?: readonly string[]
}
export interface DirectoryState {
  status: string
  groups: readonly { id: string; name: string; models: readonly CatalogModel[] }[]
  failures?: readonly { id: string; name: string }[]
}
// Deliberately read-only: directory.select() would change the main conversation.
export interface Directory { store: Source<DirectoryState>; load(): Promise<unknown> }
export type Translate = (key: Label) => string
export type Edit = { kind: 'toggle' | 'primary'; route: Route } | { kind: 'parent' | 'default' }
  | { kind: 'configure'; route: Route; primary: boolean; effort?: string; scenario?: string }
  | { kind: 'effort'; route: Route; effort?: string } | { kind: 'scenario'; route: Route; scenario: string }
export interface PreferenceTarget {
  locked: boolean; models: readonly Route[]
  resets: { id: 'default' | 'parent'; label: string; selected: boolean }[]
  change(edit: Edit): Promise<string | undefined>
}

export function modelOf(state: DirectoryState, route: Route) {
  return state.groups.find(group => group.id === route.provider)?.models.find(model => model.id === route.model)
}

function ready(state: DirectoryState) {
  return state.status === 'ready' || state.status === 'selecting'
}

export function effortOptions(data: Snapshot, state: DirectoryState, t: Translate, route = data.models.length === 1 ? data.models[0] : undefined) {
  if (!ready(state) || !route) return []
  const reasoning = modelOf(state, route)?.reasoning
  if (!reasoning?.efforts.length) return []
  const hideOff = route.provider === 'deepseek-account' || route.provider === 'deepseek-official'
  const offered = reasoning.efforts.filter(e => !hideOff || e.id !== 'off' || e.id === reasoning.defaultEffort)
  const saved = data.models.length === 1 && sameRoute(data.models[0], route)
    ? data.reasoningEffort : settingFor(data, route)?.reasoningEffort
  const active = offered.find(e => e.id === saved)?.id ?? reasoning.defaultEffort
  const rows: { id?: string; name: string; selected: boolean }[] = offered.map(e => ({ ...e, selected: e.id === active }))
  if (reasoning.defaultEffort === undefined) rows.unshift({ name: t('effortDefault'), selected: active === undefined })
  return rows
}

export function modelLabel(data: Snapshot, state: DirectoryState, t: Translate): { name: string; effort?: string } {
  const [first] = data.models
  if (!first) {
    if (data.followParent || !data.defaultModel) return { name: t('follow') }
    return { name: modelOf(state, data.defaultModel)?.name ?? t('nativeDefault') }
  }
  const model = modelOf(state, first)
  const name = model?.name ?? t(ready(state) || state.status === 'error' ? 'removed' : 'loading')
  if (data.models.length > 1) return { name: `${name} +${data.models.length - 1}` }
  const effort = effortOptions(data, state, t).find(row => row.selected)
  return { name, effort: effort?.id ? effort.name : undefined }
}

export function modelSummary(data: Snapshot, state: DirectoryState, t: Translate) {
  const { name, effort } = modelLabel(data, state, t)
  return effort ? `${name} · ${effort}` : name
}

function providerRank(id: string) { return id === 'deepseek-account' ? 0 : id === 'deepseek-official' ? 1 : 2 }

// Order results within each provider: exact, prefix, substring, then ordered subsequence.
function score(value: string, query: string) {
  const text = value.toLowerCase()
  if (text === query) return 0
  if (text.startsWith(query)) return 1
  if (text.includes(query)) return 2
  let start = 0
  for (const c of query) {
    const index = text.indexOf(c, start)
    if (index < 0) return Infinity
    start = index + 1
  }
  return 3
}

export function modelGroups(state: DirectoryState, search: string, resolveText: (text: NonNullable<CatalogModel['badge']>['text']) => string, accountName: string) {
  const query = search.trim().toLowerCase()
  return [...state.groups].sort((a, b) => providerRank(a.id) - providerRank(b.id)).map(group => {
    const name = group.id === 'deepseek-account' ? accountName : group.name
    const wholeGroup = name.toLowerCase().includes(query) || group.id.toLowerCase().includes(query)
    const models = group.models.flatMap(model => {
      const badge = model.badge ? resolveText(model.badge.text) : ''
      const rank = wholeGroup ? 0 : Math.min(score(model.name, query), score(model.id, query),
        `${model.description ?? ''} ${badge}`.toLowerCase().includes(query) ? 4 : Infinity)
      return Number.isFinite(rank) ? [{ model, badge, route: { provider: group.id, model: model.id }, rank }] : []
    }).sort((a, b) => a.rank - b.rank)
    return { id: group.id, name, models }
  }).filter(g => g.models.length)
}

export function targetFor(store: SessionSettings, data: Snapshot, state: DirectoryState, t: Translate, locked: boolean): PreferenceTarget {
  const { models, followParent, defaultModel } = data
  const resets: PreferenceTarget['resets'] = []
  if (defaultModel) resets.push({ id: 'default', label: t('nativeDefault'), selected: !models.length && !followParent })
  resets.push({ id: 'parent', label: t('follow'), selected: !models.length && (!defaultModel || !!followParent) })
  return {
    models, locked, resets,
    async change(edit) {
      // Reopening a pane refreshes the store. Wait for that GET, but never overwrite a newer revision.
      if (store.snapshot().busy && !store.snapshot().pending) await store.load()
      const live = store.snapshot()
      if (locked || live.busy || live.data?.revision !== data.revision || live.data?.profileId !== data.profileId
        || live.data?.library?.revision !== data.library?.revision) return t('stale')
      let change: Change
      if (edit.kind === 'toggle') {
        const route = { provider: edit.route.provider, model: edit.route.model }
        const checked = contains(models, route)
        const model = modelOf(state, route)
        if (!checked && !model) return t('removed')
        change = { models: checked ? models.filter(r => !sameRoute(r, route)) : [...models, route] }
        // A disabled model can lose an effort (or all reasoning controls) before it is enabled again.
        const saved = settingFor(data, route)?.reasoningEffort
        if (!checked && ready(state) && saved && !model?.reasoning?.efforts.some(row => row.id === saved)) {
          change.setting = { ...route, reasoningEffort: '' }
        }
      } else if (edit.kind === 'configure') {
        const { route, effort, scenario } = edit
        if (!contains(models, route) || !modelOf(state, route)) return t('removed')
        if (scenario !== undefined && scenario.length > maxScenarioLength) return t('invalid')
        if (effort !== undefined && !effortOptions(data, state, t, route).some(row => (row.id ?? '') === effort)) return t('unsupported')
        if (!edit.primary && effort === undefined && scenario === undefined) return
        change = {}
        if (edit.primary) change.models = [route, ...models.filter(r => !sameRoute(r, route))]
        if (effort !== undefined || scenario !== undefined) change.setting = { ...route, reasoningEffort: effort, scenario: scenario?.trim() }
      } else if (edit.kind === 'primary') {
        if (!contains(models, edit.route) || !modelOf(state, edit.route)) return t('removed')
        change = { models: [edit.route, ...models.filter(r => !sameRoute(r, edit.route))] }
      } else if (edit.kind === 'effort') {
        const { provider, model } = edit.route
        if (!effortOptions(data, state, t, edit.route).some(row => row.id === edit.effort)) return t('unsupported')
        change = { setting: { provider, model, reasoningEffort: edit.effort ?? '' } }
      } else if (edit.kind === 'scenario') {
        const { provider, model } = edit.route
        if (!modelOf(state, edit.route)) return t('removed')
        if (edit.scenario.length > maxScenarioLength) return t('invalid')
        change = { setting: { provider, model, scenario: edit.scenario.trim() } }
      } else {
        change = { models: [], followParent: edit.kind === 'parent' }
      }
      await store.load(change)
      const { error } = store.snapshot()
      return error && t(errorLabel[error])
    },
  }
}
