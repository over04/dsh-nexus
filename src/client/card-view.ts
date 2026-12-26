import type { CSSProperties, ReactNode } from 'react'
import type { CardNode, Detail, Template } from '../reply.ts'
import { isContainer, isControl, maxDepth, maxNodes, record, valueAt, visible } from '../card-schema.ts'
import { createControls } from './card-controls.ts'
import type { Form } from './card-controls.ts'
import { createGraphics, graphicsCss } from './card-graphics.ts'
import type { Translate } from './models.ts'

export interface ViewProps {
  template: Template; data: Record<string, unknown>; t: Translate
  wrapNode?(node: CardNode, content: ReactNode): ReactNode
  form?: Form
  openFile?(file: string, line?: number): void
  selectItem?(item: Detail): void
}

const fileLabels = { source: 'cardSource', test: 'cardTestFiles', config: 'cardConfig', other: 'cardOther' } as const
const columns = { title: 'cardOption', status: 'cardStatus', text: 'cardComparison', label: 'cardLabel', value: 'cardValue',
  unit: 'cardUnit', name: 'cardAgent', note: 'cardNoteRequired', summary: 'tplSummary', version: 'cardVersion',
  turn: 'cardRound', duration: 'cardDurationLabel', description: 'cardDescription', path: 'tplFiles', line: 'cardLine' } as const
const states = { recommended: 'cardRecommended', alternative: 'cardAlternative', excluded: 'cardExcluded',
  running: 'cardRunning', completed: 'cardCompleted', aborted: 'cardAborted', error: 'cardError', done: 'cardCompleted',
  pending: 'cardWaiting', blocked: 'cardBlocked', merged: 'cardMerged', cancelled: 'cardAborted',
  refusal: 'cardRefusal', 'max-tokens': 'cardTokenLimit' } as const
const scalar = (value: unknown) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''
const lineOf = (row: Record<string, unknown>) => typeof row.line === 'number' && Number.isSafeInteger(row.line) && row.line > 0 ? row.line : undefined
const isDetail = (row: Record<string, unknown>): row is Record<string, unknown> & Detail =>
  typeof row.title === 'string' && typeof row.text === 'string' && (row.line === undefined || !!lineOf(row))
  && ['file', 'chosen', 'alternatives', 'reason', 'code'].every(k => row[k] === undefined || typeof row[k] === 'string')

export function createCardView(React: typeof import('react')) {
  const h = React.createElement
  const graphic = createGraphics(React), control = createControls(React)
  const jump = h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true, className: 'nexus-reply-jump' },
    h('path', { d: 'M4 12L12 4M5 4H12V11', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' }))

  function location(path: string, line?: number) {
    const split = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1
    return h('span', { className: 'nexus-reply-path', title: path },
      split > 0 && h('span', { className: 'nexus-truncate' }, path.slice(0, split)),
      h('span', null, path.slice(split), line && ':' + line))
  }

  function View({ template, data, t, wrapNode, form, openFile, selectItem }: ViewProps) {
    const prefix = React.useId()
    const source = form ? { ...data, checked: false, note: '', ...form.draft } : data
    const summary = !wrapNode && template.mode === 'display' && template.sections.find(s => s.kind === 'summary' && s.required)
    const conclusion = summary && 'blocks.' + summary.id
    let shown = false, foldedConclusion: ReactNode = null
    let count = 0
    const badge = (text: string, tone?: string) => h('span', { className: 'nexus-reply-badge', 'data-tone': tone }, text)
    function status(value: unknown) {
      const text = scalar(value)
      const state = Object.entries(states).find(([key]) => key === text)
      return text ? badge(state ? t(state[1]) : text, state?.[0]) : null
    }

    function files(rows: Record<string, unknown>[]) {
      if (!rows.length) return badge(t('cardNoFiles'))
      return h('dl', { className: 'nexus-reply-files' }, Object.entries(fileLabels).map(([kind, label]) => {
        const group = rows.filter(f => typeof f.path === 'string' && (f.kind ?? 'other') === kind)
        return group.length ? h('div', { key: kind },
          h('dt', null, h('i', { 'data-file': kind }), t(label), h('b', null, group.length)),
          h('dd', null, group.map((row, i) => {
            const path = scalar(row.path), line = lineOf(row)
            return openFile ? h('button', { type: 'button', key: i, onClick: () => openFile(path, line) }, location(path, line))
              : h('span', { key: i }, location(path, line))
          }))) : null
      }))
    }

    function table(rows: Record<string, unknown>[], title?: string) {
      const visibleColumns = Object.entries(columns).filter(([key]) => rows.some(row => scalar(row[key]) !== ''))
      if (!visibleColumns.length) return null
      return h('div', { className: 'nexus-card-scroll' }, h('table', { className: 'nexus-reply-compare', 'aria-label': title,
        style: visibleColumns.length > 3 ? { minWidth: visibleColumns.length * 98 } : undefined },
      h('thead', null, h('tr', null, visibleColumns.map(([key, label]) => h('th', { key, scope: 'col' }, t(label))))),
      h('tbody', null, rows.map((row, i) => h('tr', { key: i }, visibleColumns.map(([key], j) => h(j ? 'td' : 'th',
        { key, scope: j ? undefined : 'row' }, key === 'status' ? status(row[key]) : scalar(row[key]))))))))
    }

    function list(rows: Record<string, unknown>[]) {
      return h('ul', { className: 'nexus-reply-items' }, rows.map((row, i) => {
        const title = scalar(row.title ?? row.name ?? row.label ?? row.path ?? row.id)
        const subtitle = scalar(row.text ?? row.summary ?? row.note ?? row.description ?? (row.name ? row.label : row.value))
        const copy = h('span', { className: 'nexus-reply-copy' }, h('span', { className: 'nexus-card-row-title' },
          h('strong', null, title), status(row.status)), subtitle && h('span', null, subtitle, scalar(row.unit)),
          typeof row.file === 'string' && location(row.file, lineOf(row)),
          (row.turn !== undefined || row.version !== undefined || row.duration !== undefined) && h('small', null, [
            row.turn !== undefined && t('cardTurn').replace('{n}', scalar(row.turn)),
            row.version !== undefined && 'v' + scalar(row.version), scalar(row.duration),
          ].filter(Boolean).join(' · ')))
        return h('li', { key: i }, selectItem && isDetail(row) ? h('button', { type: 'button', className: 'nexus-reply-item',
          'aria-haspopup': 'dialog', onClick: () => selectItem(row) }, copy, jump) : h('div', { className: 'nexus-reply-item' }, copy))
      }))
    }

    function leaf(node: CardNode): ReactNode {
      if (isControl(node.type)) return form && template.mode === 'interactive' ? control(node, form, t, prefix) : null
      if (node.type === 'divider') return h('hr')
      const value = node.bind ? valueAt(source, node.bind) : node.text
      if (value === undefined || value === null || value === '') return null
      switch (node.type) {
        case 'heading': return h('strong', { className: 'nexus-reply-summary' }, scalar(value))
        case 'text': return h('div', { className: 'nexus-card-text' }, scalar(value))
        case 'badge': return badge(scalar(value), node.style?.tone)
        case 'stat': return h('strong', { className: 'nexus-card-stat' }, scalar(value))
        case 'list': case 'files': case 'tasks': case 'agents': case 'rounds': case 'table': {
          if (!Array.isArray(value)) return null
          const rows = value.slice(0, 100).filter(record)
          if (node.type === 'files') return files(rows)
          return !rows.length ? null : node.type === 'table' ? table(rows, node.title) : list(rows)
        }
        default: return graphic(node, value, t)
      }
    }

    function visit(node: CardNode, depth: number, folded = false): ReactNode {
      if (++count > maxNodes || depth > maxDepth || (!wrapNode && !visible(node.when, source))) return null
      const { type, style } = node
      const container = isContainer(type)
      const nested = container ? node.children?.map(child => visit(child, depth + 1, folded || type === 'fold')).filter(Boolean) : undefined
      const body = container ? nested?.length ? nested : null : leaf(node)
      if (!wrapNode && body == null) return null
      const layout: CSSProperties = { padding: style?.padding, textAlign: style?.align, gap: style?.gap }
      if (type === 'row') layout.alignItems = style?.align
      if (type === 'grid') layout.gridTemplateColumns = `repeat(${style?.columns ?? 2},minmax(0,1fr))`
      const title = !isControl(type) && node.title && h('h3', null, node.title)
      const attrs = { className: 'nexus-card-node', 'data-component': type, 'data-tone': style?.tone, style: layout }
      const view = type === 'fold' ? h('details', { ...attrs, open: wrapNode ? true : undefined },
        h('summary', { tabIndex: wrapNode ? -1 : undefined, inert: !!wrapNode }, node.title ?? t('cardDetails')),
        h('div', { className: 'nexus-card-stack', style: { gap: style?.gap } }, body))
        : h('div', { ...attrs, inert: !!wrapNode && isControl(type) }, title, body)
      const rendered = h(React.Fragment, { key: node.id }, wrapNode ? wrapNode(node, view) : view)
      if (conclusion && (node.bind === conclusion || node.bind === conclusion + '.text')) {
        if (shown) return null
        // Prefer an already visible binding. Lift a folded one only if it is the sole way to see the answer.
        if (folded) { foldedConclusion ??= rendered; return null }
        shown = true
      }
      return rendered
    }
    const items = template.ui.map(node => visit(node, 1))
    if (conclusion && !shown) {
      const text = valueAt(source, conclusion)
      if (typeof text === 'string' && text.trim()) {
        items.unshift(foldedConclusion ?? h('strong', { key: '$conclusion', className: 'nexus-reply-summary' }, text))
      }
    }
    return h('div', { className: 'nexus-card-stack' }, items)
  }
  return { View, jump, location }
}

export const viewCss = [
  graphicsCss,
  '.nexus-card-stack,.nexus-card-node{min-width:0;display:grid;grid-template-columns:minmax(0,1fr);align-content:start;gap:9px}.nexus-card-stack{gap:16px}.nexus-reply>.nexus-card-stack{padding:16px}.nexus-card-node>*{min-width:0}.nexus-card-node h3,.nexus-card-node summary,.nexus-decision-list legend{margin:0;padding:0;font-weight:600;font-size:13px;line-height:20px}',
  '.nexus-card-node[data-component=row],.nexus-card-row-title{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}.nexus-card-node[data-component=row]>.nexus-card-node:not([data-component=badge]){flex:1 1 120px}.nexus-card-node:is([data-component=row],[data-component=grid])>h3{flex-basis:100%;grid-column:1/-1}',
  '.nexus-card-node[data-component=fold]{display:block}.nexus-card-node summary{cursor:pointer}.nexus-card-node summary+.nexus-card-stack{margin-top:10px}.nexus-card-node hr{width:100%;margin:0;border:0;border-top:1px solid var(--dsw-alias-border-l2)}',
  '.nexus-card-text{white-space:pre-wrap}.nexus-card-muted,.nexus-card-text,.nexus-card-row-title small{color:var(--dsw-alias-label-secondary)}.nexus-card-stat{font-size:22px;line-height:1.2}.nexus-card-node>.nexus-reply-badge{justify-self:start}.nexus-card-scroll{overflow-x:auto;overscroll-behavior:contain}',
  ':is(.nexus-card-node,.nexus-reply-badge)[data-tone=accent]{color:var(--dsw-alias-state-business-primary)}:is(.nexus-card-node,.nexus-reply-badge)[data-tone=success]{color:var(--dsw-alias-state-success-primary)}:is(.nexus-card-node,.nexus-reply-badge)[data-tone=warning]{color:var(--dsw-alias-state-warn-primary)}:is(.nexus-card-node,.nexus-reply-badge)[data-tone=danger]{color:var(--dsw-alias-state-error-primary)}.nexus-card-node[data-tone]>.nexus-card-text{color:inherit}',
  '.nexus-card-node[data-tone=warning] .nexus-reply-item{border-inline-start:3px solid var(--dsw-alias-state-warn-primary)}.nexus-card-node .nexus-reply-checks{display:flex;flex-wrap:wrap;gap:5px}.nexus-card-node .nexus-reply-files [data-file=other]{background:var(--dsw-alias-label-secondary)}',
  '@container (max-width:360px){.nexus-card-node[data-component=grid],.nexus-card-node .nexus-reply-metrics{grid-template-columns:minmax(0,1fr)!important}.nexus-reply>.nexus-card-stack{padding:12px}}',
].join('')
