import type { Directory, DirectoryState } from './models.ts'

export type CatalogReply = { ok: true; value: Pick<DirectoryState, 'groups' | 'failures'> } | { ok: false }

// Both entry points use the same DSH catalog. A bundle configuration has no Session
// scope, so it must never create a fake directory or select a conversation model.
export function modelCatalog(fetch: () => Promise<CatalogReply>) {
  let state: DirectoryState = { status: 'idle', groups: [] }
  let generation = 0
  const listeners = new Set<() => void>()
  function publish(next: DirectoryState) {
    state = next
    listeners.forEach(listener => listener())
  }
  async function load() {
    const token = ++generation
    publish({ ...state, status: 'loading' })
    try {
      const response = await fetch()
      if (token !== generation) return
      if (!response.ok) throw new Error('catalog')
      publish({ ...response.value, status: 'ready' })
    } catch {
      if (token === generation) publish({ ...state, status: 'error' })
    }
  }
  const directory: Directory = { load, store: {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) void load()
      return () => { listeners.delete(listener) }
    },
  } }
  return { directory, refresh(clear = false) {
    generation++
    if (clear) publish({ status: 'idle', groups: [] })
    if (listeners.size) void load()
  } }
}
