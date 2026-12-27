import type { ChangeEvent } from 'react'
import type { CardType } from '../reply.ts'

const paths = {
  close: 'M3 3L13 13M13 3L3 13', edit: 'M2 14L3 10L11 2L14 5L6 13ZM9 4L12 7',
  add: 'M8 2V14M2 8H14', minus: 'M2 8H14', more: 'M2 8h.2M8 8h.2M14 8h.2',
  copy: 'M6 6H14V14H6ZM10 4V2H2V10H4', remove: 'M2 4H14M6 4V2H10V4M4 4V14H12V4M7 7V11M9 7V11',
  up: 'M4 10L8 6L12 10', down: 'M4 6L8 10L12 6', grip: 'M6 3h.1M10 3h.1M6 8h.1M10 8h.1M6 13h.1M10 13h.1',
  undo: 'M6 2L2 6L6 10M2 6H10A4 4 0 1 1 10 14H8', redo: 'M10 2L14 6L10 10M14 6H6A4 4 0 1 0 6 14H8',
  preview: 'M1 8Q8 -3 15 8Q8 19 1 8ZM10 8A2 2 0 1 1 6 8A2 2 0 1 1 10 8Z',
  desktop: 'M1 2H15V12H1ZM8 12V15M4 15H12', phone: 'M4 1H12V15H4ZM7 12H9',
  search: 'M11 6A5 5 0 1 1 1 6A5 5 0 1 1 11 6ZM10 10L15 15',
  stack: 'M1 2H15V14H1ZM5 6H11V10H5Z', row: 'M1 2H15V14H1ZM6 2V14', grid: 'M1 2H15V14H1ZM8 2V14M1 8H15',
  group: 'M1 2H15V14H1ZM1 6H15M4 10H9', fold: 'M1 4H15V14H1ZM4 1L8 4L12 1M1 8H15',
  divider: 'M1 8H15M8 2V4M8 12V14', heading: 'M2 5V2H14V5M8 2V14M5 14H11', text: 'M1 3H15M1 8H15M1 13H10',
  badge: 'M1 2H8L15 9L9 15L1 7ZM5 5H5.1', stat: 'M1 12L6 7L9 10L15 3M10 3H15V8',
  metrics: 'M1 2H7V14H1ZM9 2H15V14H9ZM3 6H5M11 6H13', list: 'M1 3H2M1 8H2M1 13H2M5 3H15M5 8H15M5 13H15',
  table: 'M1 2H15V14H1ZM1 6H15M1 10H15M6 2V14', chart: 'M2 14V8H4V14ZM7 14V2H9V14ZM12 14V5H14V14Z',
  ring: 'M15 8A7 7 0 1 1 1 8A7 7 0 1 1 15 8ZM11 8A3 3 0 1 1 5 8A3 3 0 1 1 11 8ZM8 5V1M11 8H15',
  files: 'M3 1H9L13 5V15H3ZM9 1V5H13M6 8H10M6 11H10', phases: 'M15 8A7 7 0 1 1 1 8A7 7 0 1 1 15 8ZM8 1V8L14 11',
  checks: 'M15 8A7 7 0 1 1 1 8A7 7 0 1 1 15 8ZM4 8L7 11L12 5', rounds: 'M14 7A6 6 0 1 0 13 12M14 2V7H9',
  tasks: 'M2 3H5M2 8H5M2 13H5M8 3H14M8 8H14M8 13H14', agents: 'M9 5A3 3 0 1 1 3 5A3 3 0 1 1 9 5ZM1 14Q6 5 11 14M12 4Q15 6 12 8M13 10L15 14',
  progress: 'M4 5H12A3 3 0 0 1 12 11H4A3 3 0 0 1 4 5ZM4 8H8', input: 'M1 4H15V12H1ZM4 8H8',
  textarea: 'M1 2H15V14H1ZM4 6H12M4 10H9', checkbox: 'M2 2H14V14H2ZM5 8L7 10L11 5',
  select: 'M1 3H15V13H1ZM5 7L8 10L11 7', multi: 'M1 3L3 5L6 1M1 11L3 13L6 9M8 3H15M8 11H15',
  choices: 'M15 8A7 7 0 1 1 1 8A7 7 0 1 1 15 8ZM10 8A2 2 0 1 1 6 8A2 2 0 1 1 10 8Z',
  submit: 'M1 4H15V12H1ZM5 8H11M9 6L11 8L9 10',
} satisfies Record<CardType | string, string>
export type Icon = keyof typeof paths

export function studioKit(React: typeof import('react')) {
  const h = React.createElement
  function icon(key: Icon, size = 16) {
    return h('svg', { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true },
      h('path', { d: paths[key], fill: 'none', stroke: 'currentColor', strokeWidth: key === 'grip' || key === 'more' ? 2 : 1.2,
        strokeLinecap: 'round', strokeLinejoin: 'round' }))
  }
  function tool(label: string, glyph: Icon, run: () => void, disabled = false, active?: boolean) {
    return h('button', { type: 'button', className: 'nexus-action nexus-icon', title: label, 'aria-label': label,
      disabled, 'aria-pressed': active, onClick: run }, icon(glyph))
  }
  function tabs<T extends string>(choices: readonly T[], current: T, label: (id: T) => string, choose: (id: T) => void,
    className = 'nxs-tabs') {
    return h('div', { className }, choices.map(id => h('button', { type: 'button', key: id, className: 'nexus-action',
      'aria-pressed': current === id, onClick: () => choose(id) }, label(id))))
  }
  function select<T extends string>(label: string, value: T, options: readonly T[], name: (key: T) => string,
    change: (key: T) => void, disabled = false) {
    return h('label', { className: 'nxs-field' }, label, h('select', { value, disabled,
      onChange: (event: ChangeEvent<HTMLSelectElement>) => {
        const next = options.find(key => key === event.currentTarget.value)
        if (next !== undefined) change(next)
      } }, options.map(id => h('option', { key: id, value: id }, name(id)))))
  }
  function toggle(label: string, checked: boolean, set: (value: boolean) => void, disabled = false) {
    return h('label', { className: 'nxs-switch' }, label, h('input', { type: 'checkbox', role: 'switch', checked,
      'aria-checked': checked, disabled, onChange: (e: ChangeEvent<HTMLInputElement>) => set(e.currentTarget.checked) }))
  }
  return { icon, tool, tabs, select, toggle }
}
