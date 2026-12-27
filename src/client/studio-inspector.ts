import type { ChangeEvent } from 'react'
import { primitives } from '../reply.ts'
import type { CardNode, CardStyle, CardType, Primitive, Section, Template } from '../reply.ts'
import { bindingsFor, isContainer, isControl, maxNodes, sectionLimits } from '../templates.ts'
import { bindingName, components, isChoice, labels, newNode, newSection, setRole } from './editor-data.ts'
import type { Translate } from './models.ts'
import { studioKit } from './studio-kit.ts'
import { outline, parents, replaceNode } from './studio-model.ts'
import type { Entry } from './studio-model.ts'

type Tab = 'tplProperty' | 'tplStyle' | 'tplEvent'
type Edit = (template: Template, selected?: string, group?: string) => void
type Patch = (data: Partial<CardNode>, group?: string) => void
interface Props { t: Translate; template: Template; selected?: Entry; edit: Edit; move(parent: string): void }
const actionNames = { select: 'tplActionSelect', note: 'tplActionNote', check: 'tplActionCheck', confirm: 'tplActionSubmit' } as const
const actions = { select: 'choices', note: 'input', check: 'checkbox', confirm: 'submit' } as const
const deliveryTypes: Record<Primitive, CardType> = {
  summary: 'heading', files: 'files', items: 'list', comparison: 'table', metrics: 'metrics', telemetry: 'phases',
}

export function createInspector(React: typeof import('react')) {
  const h = React.createElement
  const { icon, tool, tabs, select, toggle } = studioKit(React)
  const input = (label: string, value: string, change: (value: string) => void, maxLength = 64, multiline = false) =>
    h('label', { className: 'nxs-field' }, label, h(multiline ? 'textarea' : 'input', { value, maxLength, autoComplete: 'off',
      onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(e.currentTarget.value) }))
  function number(label: string, value: number | undefined, min: number, max: number, set: (value?: number) => void) {
    return h('label', { className: 'nxs-number' }, label, h('input', { type: 'number', inputMode: 'numeric', min, max,
      value: value ?? '', step: 1, placeholder: min + '–' + max,
      onChange: (e: ChangeEvent<HTMLInputElement>) => set(e.currentTarget.value === '' ? undefined
        : Math.min(max, Math.max(min, Math.round(e.currentTarget.valueAsNumber)))) }))
  }
  function appearance(t: Translate, node: CardNode, update: Patch) {
    const style = node.style ?? {}
    const set = (next: CardStyle) => update({ style: { ...style, ...next } })
    const tones = { neutral: 'tplNeutral', accent: 'tplAccent', success: 'tplPositive', warning: 'tplWarn', danger: 'tplDanger' } as const
    const alignments = { start: 'tplStart', center: 'tplCenter', end: 'tplEnd' } as const
    return h(React.Fragment, null,
      select(t('tplTone'), style.tone ?? 'neutral', ['neutral', 'accent', 'success', 'warning', 'danger'] as const,
        id => t(tones[id]), tone => set({ tone })),
      select(t('tplAlign'), style.align ?? 'start', ['start', 'center', 'end'] as const,
        id => t(alignments[id]), align => set({ align })),
      number(t('tplPadding'), style.padding, 0, 32, padding => set({ padding })),
      isContainer(node.type) && number(t('tplGap'), style.gap, 0, 32, gap => set({ gap })),
      (node.type === 'grid' || node.type === 'metrics') && number(t('tplColumns'), style.columns, 1, 4, columns => set({ columns })))
  }

  function condition(t: Translate, template: Template, node: CardNode, update: Patch) {
    const { when } = node
    if (!when && outline([node]).some(e => isControl(e.node.type))) return null
    const operators = { present: 'tplPresent', empty: 'tplEmptyValue', eq: 'tplEquals', neq: 'tplNotEquals' } as const
    const types = ['tplText', 'tplNumber', 'tplBool'] as const
    const kind = typeof when?.value === 'boolean' ? 'tplBool' : typeof when?.value === 'number' ? 'tplNumber' : 'tplText'
    return h('details', { className: 'nxs-section', open: !!when }, h('summary', null, t('tplConditional')),
      select(t('tplSourceField'), when?.bind ?? '', ['', ...bindingsFor(template)],
        path => path ? bindingName(t, template, path) : t('tplNone'), bind => update({ when: bind ? { bind, op: 'present' } : undefined })),
      when && select(t('tplOperator'), when.op, ['present', 'empty', 'eq', 'neq'] as const, id => t(operators[id]), op =>
        update({ when: op === 'eq' || op === 'neq' ? { ...when, op, value: when.value ?? '' } : { bind: when.bind, op } })),
      when && (when.op === 'eq' || when.op === 'neq') && h(React.Fragment, null,
        select(t('tplCompareType'), kind, types, id => t(id), id => update({ when: { ...when,
          value: id === 'tplBool' ? true : id === 'tplNumber' ? 0 : '' } })),
        typeof when.value === 'boolean' ? toggle(t('tplCompareValue'), when.value, value => update({ when: { ...when, value } }))
          : input(t('tplCompareValue'), String(when.value ?? ''), value => update({ when: { ...when,
            value: kind === 'tplNumber' ? Number(value) || 0 : value } }, 'compare'), 256)))
  }

  function events(t: Translate, template: Template, node: CardNode, update: Patch, replace: (next: CardNode) => void) {
    const extra = node.field !== undefined
    const primary = node.event === 'select' ? 'tplMainChoice' : node.event === 'check' ? 'tplCheckField' : 'tplNote'
    const used = outline(template.ui).some(({ node: other }) => other.id !== node.id && other.event === node.event && other.field === undefined)
    const canSubmit = !outline(template.ui).some(({ node: other }) => other.id !== node.id && other.type === 'submit')
    const allowed: (keyof typeof actions)[] = ['select', 'note', 'check']
    if (canSubmit) allowed.push('confirm')
    return h(React.Fragment, null,
      node.event && select(t('tplAction'), node.event, allowed, id => t(actionNames[id]), id =>
        replace({ ...newNode(t, template, actions[id]), id: node.id, style: node.style })),
      node.type !== 'submit' && h(React.Fragment, null,
        select(t('tplRole'), extra ? 'tplExtra' : primary, [primary, 'tplExtra'] as const, id => t(id), id =>
          replace(setRole(template, node, id === 'tplExtra')), used || node.type === 'multi' || node.type === 'textarea'),
        extra && input(t('tplField'), node.field ?? '', field => update({ field }, 'field'), 48),
        toggle(t('tplRequired'), !extra && isChoice(node.type) || !!node.required, required => update({ required }),
          !extra && isChoice(node.type))))
  }

  function choices(t: Translate, node: CardNode, update: Patch) {
    return h(React.Fragment, null,
      select(t('tplOptionSource'), node.options ? 'tplCustomOptions' : 'tplProvided', ['tplProvided', 'tplCustomOptions'] as const,
        id => t(id), id => update(id === 'tplProvided' ? { bind: 'options', options: undefined }
          : { bind: undefined, options: [t('tplOptionA'), t('tplOptionB')] }), node.field === undefined),
      node.options && input(t('tplOptionValues'), node.options.join('\n'), value => update({ options: value.split('\n') }, 'options'), 972, true),
      !node.options && toggle(t('tplOptionDescription'), node.showDescription !== false, showDescription => update({ showDescription })),
      !node.options && toggle(t('tplRecommended'), node.showRecommendation !== false, showRecommendation => update({ showRecommendation })))
  }
  function phaseChart(t: Translate, node: CardNode, update: Patch) {
    const names = { ring: 'tplRing', bars: 'tplBars', list: 'tplListOnly' } as const
    return h('details', { open: true, className: 'nxs-section' }, h('summary', null, t('tplChart')),
      tabs(['ring', 'bars', 'list'] as const, node.chart ?? 'ring', id => t(names[id]), chart => update({ chart }), 'nxs-segments'),
      toggle(t('tplTotal'), node.showTotal !== false, showTotal => update({ showTotal })),
      toggle(t('tplRatio'), node.showRatio !== false, showRatio => update({ showRatio })),
      toggle(t('tplHideEmpty'), !!node.hideEmpty, hideEmpty => update({ hideEmpty })),
      select(t('tplDuration'), node.format ?? 'clock', ['clock', 'short'] as const,
        id => t(id === 'clock' ? 'tplClock' : 'tplShort'), format => update({ format })))
  }

  function contentFields({ t, template, edit }: Props) {
    const { sections } = template
    const entries = outline(template.ui)
    if (template.mode === 'interactive') return h(React.Fragment, null, h('strong', null, t('tplSections')),
      entries.map(({ node }) => isControl(node.type) && h('button', { type: 'button', key: node.id, className: 'nexus-action',
        onClick: () => edit(template, node.id) }, icon(node.type), node.title ?? t(components[node.type]))))
    const bound = entries.flatMap(({ node }) => [node.bind, node.when?.bind])
    const kinds = primitives.filter(k => sections.length ? k !== 'summary' && (k !== 'telemetry' || !sections.some(s => s.kind === k)) : k === 'summary')
    function section(row: Section) {
      const inUse = bound.some(path => path?.split('.')[1] === row.id)
      const { min, max } = sectionLimits(row.kind)
      const set = (value: Partial<Section>, group?: string) => edit({ ...template,
        sections: sections.map(field => field.id === row.id ? { ...row, ...value } : field) }, undefined, group && row.id + group)
      return h('details', { className: 'nxs-section', key: row.id }, h('summary', null, row.title || t(labels[row.kind])),
        input(t('tplSectionTitle'), row.title, title => set({ title }, 'title')),
        row.kind !== 'telemetry' && number(t('tplLimit'), row.limit || undefined, min, max, limit => set({ limit: limit ?? 0 })),
        row.kind !== 'summary' && toggle(t('tplRequired'), row.required, required => set({ required })),
        row.kind === 'items' && toggle(t('tplHighlight'), !!row.highlight, highlight => set({ highlight })),
        (row.kind !== 'summary' || sections.length === 1) && h('button', { type: 'button', className: 'nexus-action nexus-danger', disabled: inUse,
          title: inUse ? t('tplSourceRequired') : undefined, onClick: () => edit({ ...template, sections: sections.filter(s => s.id !== row.id) }) },
        t('tplRemoveSection')))
    }
    return h(React.Fragment, null, h('strong', null, t('tplSections')), sections.map(section),
      select(t('tplAddSection'), '', ['', ...kinds] as const, id => id ? t(labels[id]) : t('tplAddSection'), kind => {
        if (!kind) return
        const row = newSection(t, kind)
        const next = { ...template, sections: [...sections, row] }
        const node = { ...newNode(t, next, deliveryTypes[kind]), bind: 'blocks.' + row.id, title: row.title }
        if (kind === 'summary') delete node.text
        edit({ ...next, ui: [...template.ui, node] }, node.id)
      }, sections.length >= 12 || entries.length >= maxNodes))
  }

  function properties({ t, template, selected, move }: Props, node: CardNode, update: Patch, replace: (next: CardNode) => void) {
    const { type } = node
    const scalar = type === 'heading' || type === 'text' || type === 'badge' || type === 'stat'
    const sources = bindingsFor(template, type)
    const choicesForControl: CardType[] = isChoice(type) ? ['choices', 'select'] : ['input']
    if (node.field !== undefined) choicesForControl.push(isChoice(type) ? 'multi' : 'textarea')
    const containers = parents(template.ui, node)
    return h(React.Fragment, null,
      type !== 'divider' && input(t(type === 'submit' ? 'tplSubmitLabel' : 'tplNodeTitle'), node.title ?? '',
        title => update({ title: title || undefined }, 'title')),
      !isControl(type) && !!sources.length && select(t('tplSource'), node.bind ?? '', scalar ? ['', ...sources] : sources,
        id => id ? bindingName(t, template, id) : t('tplFixed'), bind => {
          if (scalar) update(bind ? { bind, text: undefined } : { bind: undefined, text: t(components[type]) })
          else update({ bind })
        }),
      scalar && !node.bind && input(t('tplText'), node.text ?? '', text => update({ text }, 'text'), 2000, true),
      (isChoice(type) || type === 'input' || type === 'textarea') && choicesForControl.length > 1 &&
        select(t('tplInputType'), type, choicesForControl, key => t(components[key]), next => replace({ ...node, type: next })),
      isChoice(type) && choices(t, node, update),
      isControl(type) && type !== 'submit' && toggle(t('tplRequired'), node.field === undefined && isChoice(type) || !!node.required,
        required => update({ required }), node.field === undefined && isChoice(type)),
      type === 'phases' && phaseChart(t, node, update),
      condition(t, template, node, update),
      !!containers.length && select(t('tplParent'), selected?.parent ?? '', ['', ...containers.map(item => item.node.id)], id => {
        const index = containers.findIndex(item => item.node.id === id)
        if (index < 0) return t('tplCard')
        const { node, depth } = containers[index]
        return '· '.repeat(depth - 1) + (index + 1) + '. ' + (node.title ?? t(components[node.type]))
      }, move))
  }

  return function Inspector(props: Props) {
    const { t, template, selected, edit } = props
    const { node } = selected ?? {}
    const [tab, setTab] = React.useState<Tab>('tplProperty')
    const panels: Tab[] = ['tplProperty']
    if (node) panels.push('tplStyle')
    if (node && isControl(node.type)) panels.push('tplEvent')
    const active = panels.includes(tab) ? tab : 'tplProperty'
    const replace = (next: CardNode, group?: string) => edit({ ...template, ui: replaceNode(template.ui, next.id, next) },
      next.id, group && next.id + group)
    const update: Patch = (change, group) => { if (node) replace({ ...node, ...change }, group) }
    return h('aside', { className: 'nxs-inspector', 'aria-label': t('tplProperty') }, tabs(panels, active, id => t(id), setTab),
      h('div', { className: 'nxs-fields scrollable', key: active },
        h('div', { className: 'nxs-label' }, icon(node?.type ?? 'row'), node ? t(components[node.type]) : t('tplCard')),
        node ? active === 'tplStyle' ? appearance(t, node, update) : active === 'tplEvent' ? events(t, template, node, update, replace)
          : properties(props, node, update, replace)
          : contentFields(props)))
  }
}
