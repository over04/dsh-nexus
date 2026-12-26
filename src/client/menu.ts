import type { ComponentType, KeyboardEvent, MouseEvent, ReactNode } from 'react'

type Anchor = Pick<DOMRect, 'left' | 'top' | 'bottom'>
type Viewport = Pick<VisualViewport, 'offsetLeft' | 'offsetTop' | 'width' | 'height'>

export function menuWidths(width: number) {
  const space = Math.max(0, width - 24)
  return { minWidth: Math.min(144, space) + 'px', maxWidth: Math.min(360, space) + 'px' }
}

// Like DSH's preset card, prefer below, then above, then the full available window.
export function placement(anchor: Anchor, view: Viewport, width: number, height: number, frameTop = 12) {
  const x = view.offsetLeft + 12, y = view.offsetTop + Math.max(12, frameTop)
  const bottom = view.offsetTop + view.height - 12
  const maxHeight = Math.max(0, bottom - y)
  const left = Math.max(x, Math.min(anchor.left, view.offsetLeft + view.width - 12 - width))
  const below = Math.max(y, anchor.bottom + 4), above = anchor.top - 4 - height
  const top = below + height <= bottom ? below : above >= y ? above : y
  return { left, top, maxHeight }
}

export function nextRow(key: string, index: number, length: number) {
  if (!length) return
  switch (key) {
    case 'Home': return 0
    case 'End': return length - 1
    case 'ArrowUp': return index <= 0 ? length - 1 : index - 1
    case 'ArrowDown': return (index + 1) % length
  }
}

function focusRow(menu: HTMLElement, row: HTMLButtonElement) {
  row.focus({ preventScroll: true })
  if (typeof row.scrollIntoView === 'function') {
    row.scrollIntoView({ block: 'nearest' })
    return
  }
  const top = row.offsetTop, bottom = top + row.offsetHeight
  if (top < menu.scrollTop + 4) menu.scrollTop = top - 4
  else if (bottom > menu.scrollTop + menu.clientHeight - 4) menu.scrollTop = bottom - menu.clientHeight + 4
}

export type MenuBadge = { label: string; tone?: 'default' | 'locked' }

interface MenuProps {
  label: string; current?: string; busy: boolean; children?: ReactNode
  actions?: boolean; Portal?: ComponentType<{ children?: ReactNode }>
  items: { id: string; name: string; description?: string; disabled?: boolean; badges?: MenuBadge[]; dialog?: boolean }[]
  choose(id: string): void
}

export function noSystemMenu(event: MouseEvent) { event.preventDefault(); event.stopPropagation() }

export function useFloatingMenu(
  React: typeof import('react'),
  open: boolean,
  disabled: boolean,
  setOpened: (next: boolean) => void,
  trigger: { current: HTMLButtonElement | null },
  panel: { current: HTMLDivElement | null },
) {
  React.useLayoutEffect(() => {
    if (disabled) setOpened(false)
    const button = trigger.current, menu = panel.current
    if (!open || !button || !menu) return
    const viewport = window.visualViewport
    function dismiss() { setOpened(false) }
    const outside = (event: Event) => {
      const path = event.composedPath()
      if (!path.includes(button) && !path.includes(menu)) dismiss()
    }
    const fit = () => {
      const view = viewport ?? { offsetLeft: 0, offsetTop: 0, width: window.innerWidth, height: window.innerHeight }
      const rect = button.getBoundingClientRect()
      if (rect.bottom < view.offsetTop || rect.top > view.offsetTop + view.height) return dismiss()
      Object.assign(menu.style, menuWidths(view.width))
      const inset = parseFloat(getComputedStyle(menu).getPropertyValue('--dsh-frame-overlay-top')) || 12
      const { left, top, maxHeight } = placement(rect, view, menu.offsetWidth, menu.scrollHeight, inset)
      menu.style.left = left + 'px'
      menu.style.top = top + 'px'
      menu.style.maxHeight = maxHeight + 'px'
    }
    fit()
    const row = menu.querySelector<HTMLButtonElement>('button[aria-checked=true]:not(:disabled)')
      ?? menu.querySelector<HTMLButtonElement>('button:not(:disabled)')
    if (row) focusRow(menu, row)
    const resize = new ResizeObserver(fit)
    resize.observe(button)
    resize.observe(menu)
    const scrolled = (e: Event) => {
      if (e.target instanceof Node && menu.contains(e.target)) return
      fit()
    }
    window.addEventListener('scroll', scrolled, true)
    window.addEventListener('resize', fit)
    viewport?.addEventListener('resize', fit)
    viewport?.addEventListener('scroll', fit)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    window.addEventListener('blur', dismiss)
    return () => {
      resize.disconnect()
      window.removeEventListener('scroll', scrolled, true)
      window.removeEventListener('resize', fit)
      viewport?.removeEventListener('resize', fit)
      viewport?.removeEventListener('scroll', fit)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      window.removeEventListener('blur', dismiss)
    }
  }, [open, disabled])
}

export function createPresetMenu(React: typeof import('react')) {
  const h = React.createElement
  function icon(id: string, size: number, className: string) {
    return h('svg', { width: size, height: size, className, 'data-icon': id, 'aria-hidden': true },
      h('use', { href: '#' + id }))
  }
  return function PresetMenu({ label, current, busy, items, choose, children, actions, Portal }: MenuProps) {
    const id = React.useId()
    const trigger = React.useRef<HTMLButtonElement>(null)
    const panel = React.useRef<HTMLDivElement>(null)
    const [opened, setOpened] = React.useState(false)
    const disabled = busy || !items.length
    const open = opened && !disabled
    const close = () => { setOpened(false); trigger.current?.focus({ preventScroll: true }) }
    useFloatingMenu(React, open, disabled, setOpened, trigger, panel)
    function keyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'Escape' && open) {
        event.preventDefault(); event.stopPropagation(); close(); return
      }
      if (event.key === 'Tab' && open) { close(); return }
      if (disabled) return
      if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault(); event.stopPropagation(); setOpened(true); return
      }
      const menu = panel.current
      if (!menu) return
      const rows = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
      const index = rows.findIndex(row => row === document.activeElement)
      const next = nextRow(event.key, index, rows.length)
      if (next === undefined) return
      event.preventDefault(); event.stopPropagation(); focusRow(menu, rows[next])
    }
    const popup = open && h('div', { ref: panel, id, role: 'menu', className: 'nexus-menu', 'aria-label': label,
      'data-menu-material': 'translucent', onKeyDown: keyDown, onContextMenu: noSystemMenu },
      items.map(item => h('button', { type: 'button', key: item.id, tabIndex: -1, disabled: item.disabled,
        'aria-haspopup': item.dialog ? 'dialog' : undefined,
        role: actions ? 'menuitem' : 'menuitemradio', 'aria-checked': actions ? undefined : current === item.id,
        className: 'nexus-item', onClick: () => { close(); if (item.id !== current) choose(item.id) } },
        h('span', { className: 'nexus-preset-label' },
          h('span', { className: 'nexus-preset-copy' },
            h('span', { className: 'nexus-status' },
              h('span', { className: 'nexus-preset-name', title: item.name }, item.name),
              item.badges?.map(badge => h('span', { key: badge.label, className: 'nexus-tag', 'data-tone': badge.tone }, badge.label))),
            item.description && h('span', { className: 'nexus-preset-description' }, item.description))),
        current === item.id && icon('dsw-icon-check-outline-regular', 14, 'nexus-preset-check'))))
    return h(React.Fragment, null,
      h('button', { ref: trigger, type: 'button', className: actions ? 'nexus-action nexus-icon' : 'nexus-preset', 'aria-label': label,
        'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-controls': open ? id : undefined,
        'aria-busy': busy, 'aria-disabled': disabled, onKeyDown: keyDown, onContextMenu: noSystemMenu,
        onClick: () => { if (!disabled) setOpened(!open) } }, children,
        !actions && icon('dsw-icon-chevron-down-outline-regular', 14, 'nexus-preset-chevron')),
      Portal && popup ? h(Portal, null, popup) : popup)
  }
}
