import type { Preset } from '../shared'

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
  preset: '子代理预设', workers: '子代理', loading: '加载中…', saving: '保存中…',
  models: '子代理模型', follow: '跟随主代理',
  unavailable: '设置不可用', none: '没有可用预设',
  stale: '设置已变更', locked: '预设已锁定', lockedTag: '已锁定', retry: '重新加载', missing: '预设不可用',
  back: '返回模型列表',
  backSettings: '返回模型设置', enable: '启用模型', enabled: '已启用', disabled: '未启用',
  effort: '思考强度', scenario: '使用场景', save: '保存',
  reasoning: '支持推理', vision: '支持图片输入',
  nativeDefault: 'DSH 子代理默认模型',
  removed: '模型不可用', unsupported: '推理等级不可用', session: '会话不可用', access: '连接未授权',
  network: '连接中断', invalid: '选择无效', response: '响应无效', storage: '设置写入失败', unconfirmed: '选择未保存',
  effortDefault: '模型默认',
}
export type Label = keyof typeof zh
export const en: Record<Label, string> = {
  preset: 'Worker preset', workers: 'Worker', loading: 'Loading…', saving: 'Saving…',
  models: 'Worker models', follow: 'Same as coordinator',
  unavailable: 'Settings unavailable', none: 'No available presets',
  stale: 'Settings changed', locked: 'Preset locked', lockedTag: 'Locked', retry: 'Reload', missing: 'Preset unavailable',
  back: 'Back to models',
  backSettings: 'Back to model settings', enable: 'Enable model', enabled: 'Enabled', disabled: 'Disabled',
  effort: 'Reasoning effort', scenario: 'Usage scenario', save: 'Save',
  reasoning: 'Reasoning', vision: 'Image input',
  nativeDefault: 'DSH worker default',
  removed: 'Model unavailable', unsupported: 'Effort unavailable', session: 'Session unavailable', access: 'Connection not authorized',
  network: 'Connection lost', invalid: 'Invalid selection', response: 'Invalid response', storage: 'Could not write settings', unconfirmed: 'Selection not saved',
  effortDefault: 'Model default',
}
