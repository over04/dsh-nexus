import type { Preset } from '../shared'
import { zh as boardZh, en as boardEn } from './board.ts'
import { zh as boardSettingsZh, en as boardSettingsEn } from './board-settings.ts'
import { zh as decisionZh, en as decisionEn } from './decision.ts'
import { zh as modalZh, en as modalEn } from './modal.ts'
import { zh as cardsZh, en as cardsEn } from './cards.ts'
import { zh as editorZh, en as editorEn } from './editor.ts'

// Resolve built-in copy from the same live dictionary as the DSH preset picker.
const presetKeys = new Map([
  ['standard', 'presetStandard'], ['chat', 'presetChat'], ['ptc', 'presetPtc'],
  ['minimal', 'presetMinimal'], ['cordis', 'presetCordis'],
])

function presetKeyFor(id: string): string | undefined {
  const known = presetKeys.get(id)
  if (known) return known
  if (!/^[a-z][a-z0-9-]*$/.test(id)) return undefined
  const pascal = id.split('-').map(part => part[0].toUpperCase() + part.slice(1)).join('')
  return 'preset' + pascal
}

export function presetText(preset: Preset, t: (key: string) => string) {
  if (preset.name === undefined) {
    const key = presetKeyFor(preset.id)
    if (key) {
      const name = t(key + 'Name')
      if (name !== key + 'Name') {
        const desc = t(key + 'Description')
        return {
          id: preset.id,
          name,
          description: desc !== key + 'Description' ? desc : (preset.description ?? t('noDescription')),
        }
      }
    }
  }
  return { id: preset.id, name: preset.name ?? preset.id, description: preset.description ?? t('noDescription') }
}

export const zh = {
  ...boardZh, ...boardSettingsZh, ...decisionZh, ...modalZh, ...cardsZh, ...editorZh,
  configDispatch: '代理派遣', configBoard: '任务看板', configCards: '卡片模板',
  templateInUse: '模板仍在预设或会话中使用，请先解除绑定',
  liveError: '任务状态暂不可用', fileError: '无法打开文件', visitError: '无法打开子代理会话',
  preset: '运行模式', loading: '加载中…', saving: '保存中…', settings: '子代理设置', profile: '预设',
  sessionProfile: '当前会话预设', library: '预设库',
  base: '基础预设', custom: '自定义', create: '新建预设', rename: '重命名', remove: '删除', manage: '管理预设',
  name: '预设名称', duplicate: '预设名称已存在', last: '至少保留一个预设', cancel: '取消',
  deleteProfile: '删除预设「{name}」？', defaultProfile: '默认', makeDefault: '设为默认预设',
  primary: '默认模型', makePrimary: '设为默认模型', previous: '返回',
  models: '子代理模型', follow: '跟随主代理',
  unavailable: '设置不可用', none: '没有可用预设',
  stale: '设置已变更，请重新选择', locked: '运行模式已锁定', lockedTag: '已锁定', retry: '重新加载', missing: '预设不可用',
  back: '返回模型列表',
  backSettings: '返回模型设置', enable: '启用模型', enabled: '已启用', disabled: '未启用',
  effort: '思考强度', scenario: '使用场景', save: '保存',
  reasoning: '支持推理', vision: '支持图片输入',
  nativeDefault: 'DSH 子代理默认模型',
  removed: '模型不可用', unsupported: '推理等级不可用', session: '会话不可用', access: '连接未授权',
  network: '连接中断', invalid: '选择无效', response: '响应无效', storage: '设置写入失败', unconfirmed: '选择未保存',
  effortDefault: '模型默认',
  sharedScope: '同步到预设', sessionOnly: '仅当前会话', confirmSwitch: '确认切换',
  clearSelection: '切换为「{source}」将取消当前选择的 {count} 个模型。',
  addModel: '添加模型', editModel: '编辑模型', removeModel: '移除模型', done: '完成', close: '关闭',
  allProviders: '全部提供方', specify: '指定模型', coordinator: '主代理',
  canvas: '派遣画布', sessionLimit: '会话派发上限', unlimited: '不限',
  invalidLimit: '请输入非负整数', clearLimit: '设为不限',
  defaultProfileTag: '新会话默认',
}
export type Label = keyof typeof zh
export const en: Record<Label, string> = {
  ...boardEn, ...boardSettingsEn, ...decisionEn, ...modalEn, ...cardsEn, ...editorEn,
  configDispatch: 'Dispatch', configBoard: 'Task board', configCards: 'Card templates',
  templateInUse: 'This template is still in use. Unlink it from presets and sessions first.',
  liveError: 'Task status unavailable', fileError: 'Could not open file', visitError: 'Could not open worker session',
  preset: 'Worker mode', loading: 'Loading…', saving: 'Saving…', settings: 'Worker settings', profile: 'Preset',
  sessionProfile: 'Session preset', library: 'Presets',
  base: 'Base preset', custom: 'Custom', create: 'New preset', rename: 'Rename', remove: 'Delete', manage: 'Manage preset',
  name: 'Preset name', duplicate: 'Preset name already exists', last: 'Keep at least one preset', cancel: 'Cancel',
  deleteProfile: 'Delete “{name}”?', defaultProfile: 'Default', makeDefault: 'Set as default preset',
  primary: 'Default model', makePrimary: 'Set as default model', previous: 'Back',
  models: 'Worker models', follow: 'Same as coordinator',
  unavailable: 'Settings unavailable', none: 'No available presets',
  stale: 'Settings changed, choose again', locked: 'Worker mode locked', lockedTag: 'Locked', retry: 'Reload', missing: 'Preset unavailable',
  back: 'Back to models',
  backSettings: 'Back to model settings', enable: 'Enable model', enabled: 'Enabled', disabled: 'Disabled',
  effort: 'Reasoning effort', scenario: 'Usage scenario', save: 'Save',
  reasoning: 'Reasoning', vision: 'Image input',
  nativeDefault: 'DSH worker default',
  removed: 'Model unavailable', unsupported: 'Effort unavailable', session: 'Session unavailable', access: 'Connection not authorized',
  network: 'Connection lost', invalid: 'Invalid selection', response: 'Invalid response', storage: 'Could not write settings', unconfirmed: 'Selection not saved',
  effortDefault: 'Model default',
  sharedScope: 'Session and preset', sessionOnly: 'This session only', confirmSwitch: 'Switch',
  clearSelection: 'Switching to “{source}” will deselect {count} models.',
  addModel: 'Add models', editModel: 'Edit model', removeModel: 'Remove model', done: 'Done', close: 'Close',
  allProviders: 'All providers', specify: 'Selected models', coordinator: 'Coordinator',
  canvas: 'Dispatch canvas', sessionLimit: 'Session dispatch limit', unlimited: 'Unlimited',
  invalidLimit: 'Enter a non-negative integer', clearLimit: 'Set unlimited',
  defaultProfileTag: 'New session default',
}
