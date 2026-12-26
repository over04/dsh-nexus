import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bindRequestTools } from '../src/request-tools.ts'

test('单步声明保持原顺序与参数，排除重复和同名伪造，不修改消息、上下文及执行身份', () => {
  class Agent { step(value) { return value } }
  const a = new Agent()
  const b = new Agent()
  const native = a.step
  const item = name => ({ name, description: name, parameters: { type: 'object' } })
  const main = item('subagent')
  const extra = item('list_subagent_models')
  const allowed = [main.name]
  const off = bindRequestTools(a, () => allowed)
  const input = {
    kind: 'enter', startsRequestSeries: true, messages: [{ role: 'user' }],
    toolStep: { agent: a, declarations: [main, extra], declares: item => item === main || item === extra },
    assembly: { sections: [], contexts: [], systemUpdates() {}, tools: [
      item('third_party'), { ...main, parameters: {} }, { ...main, description: 'shadow' },
      { ...main, deferLoading: true }, extra, main, main,
    ] },
  }
  const result = a.step(input)
  assert.deepEqual(result.assembly.tools, [main])
  assert.equal(result.assembly.tools[0], main)
  assert.deepEqual(result.toolStep.declarations, [main])
  assert.equal(result.toolStep.declares(main), true)
  assert.equal(result.toolStep.declares({ ...main }), false)
  assert.equal(result.toolStep.declares(extra), false)
  assert.equal(result.messages, input.messages)
  assert.equal(result.startsRequestSeries, true)
  assert.equal(result.assembly.sections, input.assembly.sections)
  assert.equal(result.assembly.contexts, input.assembly.contexts)
  assert.equal(result.assembly.systemUpdates, input.assembly.systemUpdates)
  assert.equal(input.assembly.tools.length, 7)
  assert.equal(b.step, native)
  assert.equal(b.step(input), input)
  allowed.push(extra.name)
  assert.deepEqual(a.step(input).assembly.tools, [extra, main])
  assert.equal(a.step(result), result)
  const omitted = a.step({ ...input, assembly: { ...input.assembly, tools: [main] } })
  assert.equal(omitted.toolStep.declares(extra), false, 'an allowed tool omitted by ordering is not callable')
  off()
  assert.equal(a.step, native)
  assert.equal(Object.hasOwn(a, 'step'), false)
})

test('旧端只执行同一次视图中原样保留的声明，撤销后不接受同名替代', () => {
  const a = { step(value) { return value } }
  const main = { name: 'subagent', description: 'delegate', parameters: {} }
  const extra = { ...main, name: 'list_subagent_models' }
  const live = new Map([['subagent', main], [extra.name, extra]])
  const toolSet = { view: scope => scope === a ? live : new Map() }
  bindRequestTools(a, () => [main.name, extra.name])
  const result = a.step({ kind: 'enter', toolSet, assembly: { tools: [main, { ...main, parameters: { type: 'string' } }] } })
  assert.deepEqual(result.assembly.tools, [main])
  assert.deepEqual([...result.toolSet.view(a).values()], [main])
  assert.equal(result.toolSet.view({}).size, 0)
  assert.equal(result.toolSet.view(a).has(extra.name), false, 'an allowed tool omitted by ordering is not callable')
  live.set('subagent', { ...main })
  assert.equal(result.toolSet.view(a).size, 0)
})

test('拒绝不支持的步骤结构，解绑保留后装的代理包装方法', () => {
  const agent = { step(value) { return value } }
  const off = bindRequestTools(agent, () => [])
  assert.throws(() => agent.step({}), /prepared DSH step/)
  const bound = agent.step
  const later = value => bound(value)
  agent.step = later
  off()
  assert.equal(agent.step, later)
  assert.equal(agent.step(123), 123)
})
