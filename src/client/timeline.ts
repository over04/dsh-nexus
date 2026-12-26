import type { Client } from './index.ts'

interface TimelineSidebar {
  mounted: { getSnapshot(): string | undefined }
  tabsIn(sessionId: string): readonly { id: string; kind: string }[]
  close(tabId: string): void
}

function hasTabAccess(value: Partial<TimelineSidebar>): value is TimelineSidebar {
  return typeof value?.mounted?.getSnapshot === 'function' && typeof value.tabsIn === 'function' && typeof value.close === 'function'
}

// Run from a committed session view, when the sidebar has adopted its layout.
// Do not subscribe to tab changes: a subsequent manual open must always win.
export function createTimelinePanel(ctx: Client) {
  const entered = new Set<string>()
  let sidebar: TimelineSidebar | undefined
  ctx.inject(['sidebarRight'], scope => scope.effect(() => {
    const service: Client['sidebarRight'] & Partial<TimelineSidebar> = scope.sidebarRight
    if (hasTabAccess(service)) sidebar = service
    return () => { sidebar = undefined; entered.clear() }
  }))
  return (sessionId: string, nexus: boolean) => {
    const pane = sidebar
    if (!pane || pane.mounted.getSnapshot() !== sessionId) return
    if (!nexus) { entered.delete(sessionId); return }
    if (entered.has(sessionId)) return
    entered.add(sessionId)
    for (const tab of pane.tabsIn(sessionId)) {
      if (tab.kind === 'timeline' && pane.mounted.getSnapshot() === sessionId) pane.close(tab.id)
    }
  }
}
