import type { KeyboardEvent as KeyEvent, MouseEvent, PointerEvent as Pointer, ReactNode } from 'react'
import type { Translate } from './models.ts'

export const zh = {
  boardWindowBack: '返回', boardWindowMax: '最大化', boardWindowRestore: '还原',
  boardWindowMove: '移动窗口', boardWindowResize: '调整窗口大小',
}
export const en: Record<keyof typeof zh, string> = {
  boardWindowBack: 'Back', boardWindowMax: 'Maximize', boardWindowRestore: 'Restore',
  boardWindowMove: 'Move window', boardWindowResize: 'Resize window',
}

interface WindowProps {
  t: Translate; title: string; routeKey: string; children?: ReactNode
  onBack?(): void; onClose(): void
}
interface Rect { x: number; y: number; width: number; height: number }
interface Position { box: Rect; sized: boolean }
interface Layout extends Position { view: Rect; center?: boolean; adapted?: boolean }
type Action = 'move' | 'resize'
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

// Dragging can park part of the window off screen, but not its controls. A changed viewport brings it back.
export function placeWindow(view: Rect, box: Rect, action: Action | 'fit'): Rect {
  const right = view.x + view.width, bottom = view.y + view.height
  const w = Math.max(0, view.width - 8), h = Math.max(0, view.height - 8)
  const width = clamp(box.width, Math.min(292, w), action === 'resize' ? Math.min(w, right - box.x - 4) : w)
  const height = clamp(box.height, Math.min(230, h), action === 'resize' ? Math.min(h, bottom - box.y - 4) : h)
  const visible = Math.min(width, 144)
  const x = action === 'fit' ? clamp(box.x, view.x + 4, right - width - 4) : clamp(box.x, view.x + visible - width, right - visible)
  const y = action === 'fit' ? clamp(box.y, view.y + 4, bottom - height - 4) : clamp(box.y, view.y, bottom - 49)
  return { x, y, width, height }
}

function viewport(panel: HTMLElement): Rect {
  const doc = panel.ownerDocument, win = doc.defaultView!, view = win.visualViewport
  const inset = parseFloat(win.getComputedStyle(panel).getPropertyValue('--dsh-frame-overlay-top')) || 0
  return { x: view?.offsetLeft ?? 0, y: (view?.offsetTop ?? 0) + inset,
    width: view?.width ?? doc.documentElement.clientWidth, height: (view?.height ?? win.innerHeight) - inset }
}

export function createBoardWindow(React: typeof import('react')) {
  const h = React.createElement
  const positions = new WeakMap<HTMLElement, Position>()
  function icon(path: string) {
    return h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: path }))
  }
  return function Window({ t, title, routeKey, onBack, onClose, children }: WindowProps) {
    const root = React.useRef<HTMLElement>(null), bar = React.useRef<HTMLDivElement>(null)
    const body = React.useRef<HTMLDivElement>(null), content = React.useRef<HTMLDivElement>(null)
    const titleId = React.useId()
    const gesture = React.useRef<{ id: number; x: number; y: number; start: Rect } | null>(null)
    const [maximized, setMaximized] = React.useState(false)
    const [layout, setLayout] = React.useState<Layout>()

    React.useLayoutEffect(() => {
      const panel = root.current!, board = panel.parentElement!, win = panel.ownerDocument.defaultView!
      // The native top layer escapes the pane's clipping while remaining inside any enclosing dialog.
      panel.showPopover()
      const resize = () => {
        gesture.current = null
        const view = viewport(panel), previous = positions.get(board)
        const width = Math.min(508, view.width - 16), edge = board.getBoundingClientRect().left
        const x = edge - view.x > width + 16 ? edge - width - 14 : view.x + (view.width - width) / 2
        const box = previous?.box ?? { x, y: view.y, width, height: view.height - 16 }
        // A temporary visual viewport (e.g. the touch keyboard) must not replace the user's preferred size.
        setLayout({ view, box: placeWindow(view, box, 'fit'), sized: !!previous?.sized, center: !previous, adapted: !!previous })
      }
      resize()
      win.addEventListener('resize', resize)
      win.visualViewport?.addEventListener('resize', resize)
      win.visualViewport?.addEventListener('scroll', resize)
      return () => {
        win.removeEventListener('resize', resize)
        win.visualViewport?.removeEventListener('resize', resize)
        win.visualViewport?.removeEventListener('scroll', resize)
        panel.hidePopover()
      }
    }, [])

    React.useLayoutEffect(() => {
      body.current!.scrollTop = 0
      bar.current!.focus({ preventScroll: true })
    }, [routeKey])

    React.useLayoutEffect(() => {
      const panel = root.current!, doc = panel.ownerDocument
      const escape = (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
        const layer = doc.activeElement?.closest('dialog:modal,[aria-modal=true],[role=menu],:popover-open')
        if ((layer && !layer.contains(panel)) || !panel.getClientRects().length || panel.closest('[inert]')) return
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) onClose()
      }
      doc.addEventListener('keydown', escape, true)
      return () => doc.removeEventListener('keydown', escape, true)
    }, [onClose])

    const view = layout?.view, sized = layout?.sized
    const box = maximized && view ? { x: view.x + 4, y: view.y + 4, width: view.width - 8, height: view.height - 8 } : layout?.box
    React.useLayoutEffect(() => {
      if (layout && !layout.adapted) positions.set(root.current!.parentElement!, { box: layout.box, sized: layout.sized })
    }, [layout])

    React.useLayoutEffect(() => {
      if (!view || sized || maximized) return
      const fit = () => {
        const natural = Math.ceil(content.current!.getBoundingClientRect().height + bar.current!.offsetHeight + 2)
        const cap = Math.min(view.height - 12, Math.max(360, view.height * .9))
        const height = clamp(natural, clamp(view.height - 8, 0, 230), cap)
        setLayout(current => {
          if (!current || current.sized || current.view !== view || (!current.center && current.box.height === height)) return current
          const y = current.center ? view.y + (view.height - height) / 2
            : Math.max(view.y + 4, Math.min(current.box.y, view.y + view.height - height - 6))
          return { view, sized: false, box: { ...current.box, height, y } }
        })
      }
      fit()
      const observer = new ResizeObserver(fit)
      observer.observe(content.current!)
      observer.observe(bar.current!)
      return () => observer.disconnect()
    }, [view, sized, maximized])

    function adjust(start: Rect, action: Action, dx: number, dy: number) {
      if (!layout || maximized) return
      if (action === 'resize' && !layout.sized && !dx && !dy) return
      const next = action === 'resize' ? { ...start, width: start.width + dx, height: start.height + dy }
        : { ...start, x: start.x + dx, y: start.y + dy }
      setLayout({ view: layout.view, box: placeWindow(layout.view, next, action), sized: layout.sized || action === 'resize' })
    }
    function handle(action: Action) {
      const end = (event: Pointer) => { if (gesture.current?.id === event.pointerId) gesture.current = null }
      return {
        tabIndex: maximized ? -1 : 0, role: 'group', 'aria-label': t(action === 'move' ? 'boardWindowMove' : 'boardWindowResize'),
        onPointerDown(event: Pointer<HTMLDivElement>) {
          if (event.target !== event.currentTarget || !box || maximized || !event.isPrimary || event.button !== 0) return
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: box }
        },
        onPointerMove(event: Pointer) {
          const drag = gesture.current
          if (drag?.id !== event.pointerId) return
          adjust(drag.start, action, event.clientX - drag.x, event.clientY - drag.y)
        },
        onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end,
        onKeyDown(event: KeyEvent) {
          if (maximized || !box || event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return
          const step = event.shiftKey ? 32 : 8
          const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
          const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
          if (!dx && !dy) return
          event.preventDefault(); event.stopPropagation()
          adjust(box, action, dx, dy)
        },
      }
    }
    function toggle() { gesture.current = null; setMaximized(value => !value) }
    function tool(name: string, label: string, path: string, onClick: () => void) {
      return h('button', { className: `nx-window-tool nx-window-${name}`, type: 'button', title: label, 'aria-label': label, onClick }, icon(path))
    }
    return h('section', { ref: root, className: 'nx-board-window', popover: 'manual', role: 'dialog', 'aria-modal': false,
      'aria-labelledby': titleId, 'data-maximized': maximized,
      style: box && { left: box.x, top: box.y, width: box.width, height: box.height } },
      h('div', { ref: bar, className: 'nx-window-bar', ...handle('move'),
        style: view && box && { paddingLeft: 8 + Math.max(0, view.x - box.x), paddingRight: 8 + Math.max(0, box.x + box.width - view.x - view.width) },
        onDoubleClick: (event: MouseEvent) => { if (event.target === event.currentTarget) toggle() } },
        h('i', { className: 'nx-window-handle', 'aria-hidden': true }),
        onBack && tool('back', t('boardWindowBack'), 'M14 5l-7 7 7 7', onBack),
        h('span', { className: 'nx-window-brand' }, icon('M9 2h6v6H9zM2 16h6v6H2zM16 16h6v6h-6zM12 8v4m-7 4v-2a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v2'), 'Nexus'),
        h('h2', { id: titleId, className: 'nexus-truncate' }, title),
        tool('max', t(maximized ? 'boardWindowRestore' : 'boardWindowMax'),
          maximized ? 'M20 10h-6V4m0 6 7-7M4 14h6v6m0-6-7 7' : 'M14 4h6v6m0-6-7 7m-3 9H4v-6m0 6 7-7', toggle),
        tool('close', t('close'), 'M5 5l14 14M5 19 19 5', onClose)),
      h('div', { ref: body, className: 'nx-window-body scrollable' },
        h('div', { ref: content, className: 'nx-window-content' }, h(React.Fragment, { key: routeKey }, children))),
      !maximized && h('div', { className: 'nx-window-resize', ...handle('resize') }))
  }
}

export const css = [
  '.nx-board-window{position:fixed;inset:auto;box-sizing:border-box;margin:0;padding:0;display:flex;flex-direction:column;overflow:hidden;container:nx-window / inline-size;border:1px solid var(--dsw-alias-border-l3);border-radius:14px;background:var(--nx-paper);color:var(--dsw-alias-label-primary);box-shadow:0 18px 52px -10px color-mix(in srgb,var(--dsw-alias-bg-mask-1) 72%,transparent),0 3px 10px color-mix(in srgb,var(--dsw-alias-bg-mask-1) 24%,transparent);font:inherit;font-size:13px;line-height:1.5;text-align:start;overflow-wrap:anywhere;-webkit-app-region:no-drag}',
  '.nx-board-window[data-maximized=true]{border-radius:5px}.nx-board-window::backdrop{pointer-events:none;background:transparent}',
  '.nx-window-bar,.nx-window-resize{touch-action:none;user-select:none;-webkit-user-select:none}.nx-window-bar{box-sizing:border-box;display:flex;align-items:center;gap:4px;flex:none;container:nx-window-bar / inline-size;min-height:39px;padding:6px 8px;background:var(--nx-soft);border-bottom:1px solid var(--nx-line);cursor:grab}',
  '.nx-window-bar:active{cursor:grabbing}.nx-board-window[data-maximized=true] .nx-window-bar{cursor:default}.nx-window-bar>:not(button){pointer-events:none}',
  '.nx-window-bar h2{font-size:12.5px;font-weight:580;line-height:1.5;margin:0;margin-inline:2px auto}.nx-window-brand{display:flex;flex:none;align-items:center;gap:6px;margin-inline-start:4px;letter-spacing:-.2px;font-weight:620}',
  '.nx-window-brand svg{width:17px;height:17px;flex:none;color:var(--nx-accent)}.nx-window-brand::after{content:"/";font-size:14px;font-weight:400;color:var(--dsw-alias-label-tertiary)}',
  '.nx-window-handle{width:10px;height:15px;flex:none;background:radial-gradient(var(--nx-muted) 1px,transparent 1.2px) 0 0/5px 5px;opacity:.5}',
  '.nx-window-tool{box-sizing:border-box;appearance:none;border:0;padding:0;background:none;display:grid;place-items:center;width:26px;height:26px;flex:none;color:var(--nx-muted);border-radius:6px;cursor:pointer}',
  '@media(hover:hover){.nx-window-tool:hover{background:var(--nx-overlay);color:var(--nx-accent)}.nx-window-close:hover{background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary)}}',
  '.nx-board-window :is(.nx-window-bar,.nx-window-resize,button):focus-visible{outline:2px solid var(--nx-accent);outline-offset:-2px}',
  '.nx-window-body{min-width:0;min-height:0;flex:1;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;container-type:inline-size}.nx-window-content{display:flow-root;--nx-gutter:clamp(13px,4cqi,22px);max-width:720px;margin-inline:auto}',
  '.nx-window-resize{width:18px;height:18px;position:absolute;right:0;bottom:0;cursor:nwse-resize;color:var(--nx-muted);background:linear-gradient(135deg,transparent 52%,currentColor 53% 56%,transparent 57% 68%,currentColor 69% 72%,transparent 73%) center/11px 11px no-repeat;opacity:.55}',
  '@media(pointer:coarse){.nx-window-tool{width:34px;height:34px}.nx-window-resize{width:24px;height:24px}}',
  '@container nx-window-bar (max-width:230px){.nx-window-brand{display:none}}@container nx-window-bar (max-width:146px){.nx-window-handle{display:none}}',
].join('')
