import type { ComponentProps, KeyboardEvent, ReactNode, RefObject } from 'react'

export const zh = {
  presetRenameTitle: '重命名预设', presetDeleteTitle: '删除预设', modelSourceTitle: '切换模型来源',
  dispatchUsedLabel: '已派发', dispatchLeftLabel: '剩余', modelSelectedLabel: '已选模型', modalClose: '关闭',
}
export const en: Record<keyof typeof zh, string> = {
  presetRenameTitle: 'Rename preset', presetDeleteTitle: 'Delete preset', modelSourceTitle: 'Switch model source',
  dispatchUsedLabel: 'Dispatched', dispatchLeftLabel: 'Remaining', modelSelectedLabel: 'Selected models', modalClose: 'Close',
}

interface ModalProps {
  title: string
  onClose(): void
  children?: ReactNode
  footer?: ReactNode
  busy?: boolean
  wide?: boolean
  frameless?: boolean
  className?: string
  closeLabel?: string
  fallbackFocus?: RefObject<HTMLElement | null>
}

// Keep Tab inside the top layer, including at the browser chrome boundary.
function keyDown(event: KeyboardEvent<HTMLDialogElement>) {
  event.stopPropagation()
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || (event.repeat && event.key === 'Escape')) {
    if (event.key === 'Escape') event.preventDefault()
    return
  }
  if (event.key !== 'Tab' || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return
  const dialog = event.currentTarget
  const active = dialog.ownerDocument.activeElement
  if (active?.closest('[role=menu],[data-menu-popup]')) return
  const controls = [...dialog.querySelectorAll<HTMLElement>('button,input,textarea,select,summary,a[href],[tabindex],[contenteditable]')]
    .filter(node => node.tabIndex >= 0 && !node.matches(':disabled') && !node.closest('[hidden],[inert]')
      && node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden')
  const first = controls[0] ?? dialog, last = controls.at(-1) ?? dialog
  if (active === dialog || active === (event.shiftKey ? first : last)) {
    event.preventDefault()
    const target = event.shiftKey ? last : first
    target.focus()
  }
}

export function createModal(React: typeof import('react')) {
  const h = React.createElement
  return function Modal({ title, onClose, children, footer, busy = false, wide = false, className = '', closeLabel, fallbackFocus, frameless }: ModalProps) {
    const root = React.useRef<HTMLDialogElement>(null)
    const outside = React.useRef(false)
    const titleId = React.useId()
    React.useLayoutEffect(() => {
      const dialog = root.current!
      const owner = dialog.ownerDocument
      const trigger = owner.activeElement
      dialog.showModal()
      const initial = dialog.querySelector<HTMLElement>('[data-modal-autofocus]:not(:disabled)')
      initial?.focus({ preventScroll: true })
      if (initial instanceof HTMLInputElement && initial.dataset.modalAutofocus === 'select') {
        initial.setSelectionRange(0, initial.value.length)
      }
      return () => {
        const restore = dialog.contains(owner.activeElement) || owner.activeElement === owner.body
        dialog.close()
        if (!restore) return
        const back = trigger instanceof HTMLElement && trigger !== owner.body && trigger.isConnected
          && !trigger.matches(':disabled') ? trigger : fallbackFocus?.current
        if (back?.isConnected && !back.closest('[inert],[hidden]')) back.focus({ preventScroll: true })
      }
    }, [fallbackFocus])
    const close = () => { if (!busy) onClose() }
    const label = closeLabel ?? (document.documentElement.lang.startsWith('zh') ? zh : en).modalClose
    const props: ComponentProps<'dialog'> & { 'data-wide': boolean } = {
      ref: root, className: `nexus-dialog ${className}`.trim(), role: 'dialog',
      'aria-modal': true, 'aria-busy': busy, 'data-wide': wide, onKeyDown: keyDown,
      'aria-label': frameless ? title : undefined, 'aria-labelledby': frameless ? undefined : titleId,
      onCancel: event => { event.preventDefault(); event.stopPropagation(); close() },
      onContextMenu: event => event.stopPropagation(),
      onPointerDown: event => {
        event.stopPropagation()
        outside.current = event.button === 0 && event.target === event.currentTarget
      },
      onPointerCancel: () => { outside.current = false },
      onClick: event => {
        event.stopPropagation()
        if (outside.current && event.target === event.currentTarget) close()
        outside.current = false
      },
    }
    return h('dialog', props, frameless ? children : h('div', { className: 'nexus-dialog-panel' },
      h('div', { className: 'nexus-dialog-heading' }, h('h2', { id: titleId }, title),
        busy && h('span', { className: 'nexus-model-loader', role: 'progressbar', 'aria-labelledby': titleId }),
        h('button', { type: 'button', className: 'nexus-action nexus-icon', 'aria-label': label, disabled: busy, onClick: close },
          h('svg', { width: 16, height: 16, 'aria-hidden': true }, h('use', { href: '#dsw-icon-close-fill-regular' })))),
      h('div', { className: 'nexus-dialog-body scrollable' }, children),
      footer != null && h('div', { className: 'nexus-dialog-actions' }, footer)))
  }
}
