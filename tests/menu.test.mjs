import assert from 'node:assert/strict'
import { test } from 'node:test'
import { menuWidths, nextRow, placement } from '../src/client/menu.ts'
import { presetText } from '../src/client/locale.ts'
import { profileOptions } from '../src/client/settings.ts'
import { availablePresets } from '../src/shared.ts'

test('预设名和说明跟随 DSH 的语言，支持未来内置预设动态键，且不覆盖自定义元数据', () => {
  const language = {
    presetStandardName: '标准模式',
    presetStandardDescription: '标准模式介绍',
    presetDeepResearchName: '深度研究',
    presetDeepResearchDescription: '多步检索与分析。',
    noDescription: '暂无描述。',
  }
  const t = key => language[key] ?? key
  const custom = { id: 'chat', name: '项目预设', description: '保留完整的自定义说明。' }
  const items = availablePresets([{ id: 'standard' }, { ...custom, order: 1 }, { id: 'deep-research' }, { id: 'other' }])
  assert.deepEqual(items.map(p => presetText(p, t)), [
    { id: 'standard', name: '标准模式', description: '标准模式介绍' },
    custom,
    { id: 'deep-research', name: '深度研究', description: '多步检索与分析。' },
    { id: 'other', name: 'other', description: '暂无描述。' },
  ])
  language.presetStandardDescription = 'Updated by DSH'
  assert.equal(presetText(items[0], t).description, 'Updated by DSH')
})

test('预设描述仅包含运行模式，默认和锁定状态使用独立徽章', () => {
  const current = { id: 'a', name: '当前', preset: 'standard', models: [] }
  const other = { id: 'b', name: '默认预设', preset: 'ptc', models: [] }
  const data = { profileId: current.id, locked: true, preset: current.preset, models: [],
    library: { defaultId: other.id, profiles: [current, other] },
    presets: [{ id: 'standard', name: '标准' }, { id: 'ptc', name: '编程' }] }
  const t = key => ({ defaultProfile: '默认', lockedTag: '已锁定' })[key] ?? key
  const options = profileOptions(data, t, t)
  assert.equal(options.current, current.id)
  assert.deepEqual(options.items, [
    { id: 'a', name: '当前', description: '标准', disabled: false, badges: [] },
    { id: 'b', name: '默认预设', description: '编程', disabled: true, badges: [
      { label: '默认', tone: 'default' }, { label: '已锁定', tone: 'locked' },
    ] },
  ])
})

test('捏合放大时最小宽度不能覆盖可见区域的最大宽度', () => {
  assert.deepEqual(menuWidths(148), { minWidth: '124px', maxWidth: '124px' })
  assert.deepEqual(menuWidths(320), { minWidth: '144px', maxWidth: '296px' })
  assert.deepEqual(menuWidths(1200), { minWidth: '144px', maxWidth: '360px' })
})

test('菜单方向键循环，首尾跳转，确认和取消不改变焦点索引', () => {
  assert.equal(nextRow('ArrowDown', 2, 3), 0)
  assert.equal(nextRow('ArrowUp', 0, 3), 2)
  assert.equal(nextRow('Home', 1, 3), 0)
  assert.equal(nextRow('End', 1, 3), 2)
  assert.equal(nextRow('ArrowDown', 0, 1), 0)
  assert.equal(nextRow('ArrowUp', 0, 0), undefined)
  for (const key of ['Enter', ' ', 'Escape', 'Tab']) assert.equal(nextRow(key, 2, 3), undefined)
})

test('桌面菜单与触发按钮对齐，下方不足时向上展开并限制列表高度', () => {
  const view = { width: 1400, height: 840, offsetLeft: 0, offsetTop: 0 }
  const lower = placement({ left: 640, top: 320, bottom: 348 }, view, 180, 210)
  assert.equal(lower.left, 640)
  assert.equal(lower.top, 352)
  const upper = placement({ left: 1270, top: 752, bottom: 780 }, view, 180, 600)
  assert.deepEqual(upper, { left: 1208, top: 148, maxHeight: 816 })
  const tall = placement({ left: 640, top: 320, bottom: 348 }, view, 324, 490, 48)
  assert.deepEqual(tall, { left: 640, top: 48, maxHeight: 780 })
})

test('窄屏与软键盘改变可见区域时，长菜单左右不越界、上下可滚动', () => {
  const view = { width: 320, height: 310, offsetLeft: 25, offsetTop: 72 }
  const end = placement({ left: 225, top: 274, bottom: 310 }, view, 296, 512)
  assert.equal(end.left, 37)
  assert.equal(end.top, 84)
  assert.equal(end.maxHeight, 286)
  const start = placement({ left: 18, top: 102, bottom: 138 }, view, 200, 500)
  assert.equal(start.left, 37)
  assert.equal(start.top, 84)
  assert.equal(start.maxHeight, 286)
})
