import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { isBoardConfig, stripRetiredBoardSettings } from './phases.ts'
import type { BoardConfig } from './phases.ts'
import type { Template } from './reply.ts'
import {
  configOf, contains, initialChoice, initialProfileId, matchesConfig, maxProfileName, maxScenarioLength,
  parseGlobalDefaults, profileById, upsertTemplate, validTemplates,
} from './shared.ts'
import type { Choice, GlobalDefaults, Preset, Profile, ProfileLibrary } from './shared.ts'
import { isTemplate } from './templates.ts'

export const id = z.string().min(1).max(1024)
export const effort = z.string().max(64)
export const route = z.strictObject({ provider: id, model: id })
export const setting = route.extend({ reasoningEffort: effort.optional(), scenario: z.string().max(maxScenarioLength).optional() })
  .refine(row => row.reasoningEffort !== undefined || row.scenario !== undefined)
export const routes = z.array(route).refine(items => !items.some((item, i) => contains(items.slice(0, i), item)))
const revision = z.int().nonnegative()
export const dispatchValue = z.int().nonnegative()
export const board = z.custom<BoardConfig>(isBoardConfig)
export const storedBoard = z.preprocess(stripRetiredBoardSettings, board)
const profileName = z.string().trim().min(1).max(maxProfileName).regex(/^[^\u0000-\u001f\u007f]+$/)
const profile = z.strictObject({
  id, name: profileName.or(z.literal('')), preset: id, models: routes, modelSettings: z.array(setting).optional(),
  dispatchLimit: dispatchValue.optional(), board: storedBoard.optional(),
  followParent: z.boolean().optional(), reasoningEffort: id.max(64).optional(),
})
const library = z.strictObject({
  revision, defaultId: id, profiles: z.array(profile).min(1), templates: z.custom<Template[]>(validTemplates).default([]),
}).refine(book => !!profileById(book) && new Set(book.profiles.map(p => p.id)).size === book.profiles.length)
export const storedSettings = z.union([library, profile.omit({ id: true, name: true })])
const action = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('create'), name: profileName }),
  z.strictObject({ kind: z.literal('rename'), name: profileName }),
  z.strictObject({ kind: z.literal('use'), id }),
  z.strictObject({ kind: z.literal('delete') }),
  z.strictObject({ kind: z.literal('default') }),
])
export const mutation = z.strictObject({
  sessionId: id.optional(), revision, libraryRevision: revision.optional(), profileId: id.optional(),
  profile: action.optional(), preset: id.optional(), models: routes.optional(), setting: setting.optional(),
  board: board.optional(),
  saveTemplate: z.custom<Template>(isTemplate).optional(),
  deleteTemplate: id.optional(),
  dispatchLimit: dispatchValue.nullish(),
  followParent: z.boolean().optional(), reasoningEffort: effort.optional(),
}).refine(v => {
  const patch = v.preset !== undefined || v.models !== undefined || v.reasoningEffort !== undefined
    || v.setting !== undefined || v.dispatchLimit !== undefined || v.board !== undefined
  return [patch, v.profile, v.saveTemplate, v.deleteTemplate].filter(Boolean).length === 1
    && !(v.setting && v.reasoningEffort !== undefined)
    && (v.followParent === undefined || v.models?.length === 0)
    && (!(v.profile || v.saveTemplate || v.deleteTemplate || v.board) || v.libraryRevision !== undefined)
})
export type Mutation = z.infer<typeof mutation>

// One global storage record makes changing a default and removing a profile indivisible.
export function readLibrary(raw: string | null, presets: Preset[]): ProfileLibrary {
  if (raw?.startsWith('{')) {
    const value: unknown = JSON.parse(raw)
    if (value && typeof value === 'object' && 'profiles' in value) return library.parse(value)
  }
  const defaults = parseGlobalDefaults(raw)
  const { preset } = initialChoice(defaults, presets, defaults.models)
  return { revision: 0, defaultId: initialProfileId, profiles: [{ ...defaults, id: initialProfileId, name: '', preset }], templates: [] }
}

interface Update { library: ProfileLibrary; profileId: string; config: GlobalDefaults }
export function editProfile(book: ProfileLibrary, profileId: string, current: Choice, change: Mutation):
  Update | 'duplicate' | 'last' | 'stale' | 'invalid' {
  const active = profileById(book, profileId)
  const op = change.profile
  if (op?.kind === 'use') {
    const row = profileById(book, op.id)
    return row ? { library: book, profileId: row.id, config: configOf(row) } : 'stale'
  }
  let config = configOf(current, change)
  if (change.saveTemplate || change.deleteTemplate) {
    if (change.deleteTemplate && !book.templates?.some(row => row.id === change.deleteTemplate)) return 'invalid'
    const templates = change.saveTemplate ? upsertTemplate(change.saveTemplate, book.templates)
      : book.templates?.filter(row => row.id !== change.deleteTemplate) ?? []
    if (!validTemplates(templates)) return 'duplicate'
    return { library: { ...book, revision: book.revision + 1, templates }, profileId, config }
  }
  if (op && 'name' in op) {
    const name = op.name.toLowerCase()
    if (book.profiles.some(p => (op.kind === 'create' || p.id !== profileId) && p.name.toLowerCase() === name)) return 'duplicate'
  }
  let { defaultId, profiles } = book
  if (op?.kind === 'create') {
    profileId = randomUUID()
    profiles = [...profiles, { ...config, id: profileId, name: op.name }]
  } else if (op) {
    if (!active) return 'stale'
    if (op.kind === 'delete') {
      if (profiles.length === 1) return 'last'
      profiles = profiles.filter(p => p.id !== profileId)
      if (defaultId === profileId) defaultId = profiles[0].id
      // A live session keeps its snapshot; a standalone editor moves to the default.
      if (!change.sessionId) {
        profileId = defaultId
        config = configOf(profiles.find(p => p.id === defaultId)!)
      }
    } else if (op.kind === 'default') defaultId = profileId
    else profiles = profiles.map(p => p.id === profileId ? { ...p, name: op.name } : p)
  } else {
    // A live snapshot can outlast an edited or deleted profile. Keep independent edits
    // local until the user reapplies a profile or names the snapshot as a new one.
    if (!active || (current.profileId && !matchesConfig(active, current))) return { library: book, profileId, config }
    const updated: Profile = { id: profileId, name: active.name,
      ...configOf(active, change.reasoningEffort !== undefined ? { ...change, models: config.models } : change) }
    profiles = profiles.map(p => p.id === profileId ? updated : p)
  }
  return { library: { ...book, revision: book.revision + 1, defaultId, profiles }, profileId, config }
}
