// --experience: real DSH routes, tool calls, agent loop and durable tool/result, with offline model replies.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SessionSettings } from '../src/client/store.ts'
import { createLiveStore } from '../src/client/live-store.ts'
import { cardDefinition } from '../src/client/surfaces.ts'
import { getTemplate } from '../src/templates.ts'

const text = text => ({ type: 'text', text })
let next = 0
const call = (name, args) => ({ type: 'tool-call', id: `exp-${++next}`, name, arguments: JSON.stringify(args) })
const status = session => session.readEvents?.() ?? session.snapshotEvents()

export async function verifyExperience({ ctx, adapter, createSession, createUserMessage, route, cwd, version }) {
  const handle = await createSession(ctx, 'nexus-experience', 'nexus')
  const { agent } = handle
  const api = ctx.connection.createSharedFetchHandler('/api')
  const send = (path, init) => api.fetch(new Request(new URL(path, 'http://localhost'), init), ctx.connection.browserPeer)
  const store = new SessionSettings(agent.id, send)
  const feed = createLiveStore(send, () => true)
  const source = feed.source(agent.id)
  const decision = Promise.withResolvers(), workerDone = Promise.withResolvers()
  const off = source.subscribe(() => {
    const { update, error } = source.snapshot()
    if (error) decision.reject(new Error('Live read failed'))
    if (update?.decision) decision.resolve(update.decision)
  })
  const outcomes = [], requests = []
  ctx.on('tools/result', (run, result) => outcomes.push([run.name, result.isError ? result.error?.message ?? 'error' : 'ok']))
  ctx.on('subagent/end', e => workerDone.resolve(e))
  const follow = input => agent.followup(createUserMessage({ source: { kind: 'user' }, content: [text(input)] }))
  const changes = async change => {
    await store.load(change)
    assert.equal(store.snapshot().error, undefined, JSON.stringify(change))
    return store.snapshot().data
  }
  try {
    await changes()
    await changes({ models: [route] })
    const custom = { ...getTemplate(), id: 'case-one', name: '验收模板' }
    await changes({ saveTemplate: custom })
    await changes({ templateId: custom.id })
    const first = await changes({ templateOverride: 'brief' })
    assert.equal(first.library.profiles[0].templateId, custom.id)
    assert.equal(ctx.nexusDispatch.template(agent.id).id, 'brief')
    adapter.respond = async req => { requests.push(req); return text('OK') }
    follow('One short answer')
    await agent.whenIdle()
    assert.equal(requests.length, 1)
    const templatePrompt = req => req.messages.filter(m => m.source?.kind === 'runtime-context').at(-1)?.source.sections
      .find(s => s.name === 'nexus:reply-template')?.text
    assert.match(templatePrompt(requests.at(-1)), /关键前提/)
    await changes({ templateOverride: null })
    const file = join(cwd, 'scope.ts')
    await writeFile(file, 'export const scope = 1')
    let rootStep = 0, workerStep = 0, workerRequest
    const options = [
      { label: 'A', description: 'Use the current setting', impact: ['Local'] },
      { label: 'B', description: 'Drop the setting', impact: ['Global'], excluded: 'Out of scope' },
    ]
    adapter.respond = async req => {
      requests.push(req)
      if (req.sessionId !== agent.id) {
        if (workerStep++) return text('Checked')
        workerRequest = req
        return call('read', { file_path: file })
      }
      switch (++rootStep) {
        case 1: return call('nexus_decide', { question: 'Scope?', context: 'Choose scope', options })
        case 2: return call('subagent', { name: 'writer', description: 'Scoped review', prompt: 'Inspect the current setting.',
          mode: 'write', verification: 'Only inspect scope.ts', persistent_tests: 'none' })
      }
      if (!req.messages.some(m => m.source?.kind === 'subagent-settled')) return { type: 'finish', reason: { kind: 'stop' } }
      if (req.messages.some(m => m.source?.kind === 'nexus-format')) {
        if (rootStep > 5) return text('Unexpected continuation')
        return call('nexus_deliver', { sections: [
          { id: 'summary', text: 'Reviewed.' },
          { id: 'changes', items: [{ title: 'Scope', text: 'Checked the value', file, line: 1 }] },
          { id: 'files', files: [{ path: file }] },
          { id: 'boundary', items: [{ title: 'Only A', text: 'Kept the current setting', reason: 'Local only' }] },
        ] })
      }
      return text('Sorry, this is an unstructured answer.')
    }
    follow('Review a setting')
    const pending = await decision.promise
    assert.equal(pending.question, 'Scope?')
    assert.match(templatePrompt(requests.at(-1)), /边界设计与自主判断/)
    await assert.rejects(feed.answer(agent.id, { id: pending.id, index: 1 }), /stale/)
    await feed.answer(agent.id, { id: pending.id, index: 0, note: 'Keep it' })
    const child = await workerDone.promise
    assert.equal(child.stopReason, 'completed', JSON.stringify(outcomes))
    await agent.whenIdle()
    const log = await status(agent.session)
    assert.equal(log.findLast(e => e.type === 'turn/end').data.reason.kind, 'completed')
    assert.match(JSON.stringify(workerRequest.messages), /Only inspect scope.ts/)
    assert.match(JSON.stringify(workerRequest.messages), /Do not create persistent test files/)
    assert(!workerRequest.tools.some(t => t.name === 'nexus_decide' || t.name === 'nexus_deliver'))
    assert.equal(log.filter(e => e.type === 'user/message' && e.data.source?.kind === 'nexus-format').length, 1, JSON.stringify(outcomes))
    const result = log.find(e => e.type === 'tool/result' && e.data.meta?.nexusDelivery === 1)
    assert(result, JSON.stringify(outcomes))
    assert(cardDefinition.match(result))
    const state = cardDefinition.start({}, { event: structuredClone(result) })
    const card = cardDefinition.buildLocationData({ state }, 'turn').value
    assert.equal(card.template.id, 'case-one')
    assert.equal(card.blocks.files.files[0].kind, 'source')
    assert.equal(card.blocks.telemetry.data.counts.research, 1, JSON.stringify(outcomes))
    assert.equal(card.blocks.telemetry.data.passed, 0)
    const resp = await send('/api/nexus/dispatch?view=live&sessionId=' + agent.id)
    const { activity } = await resp.json()
    assert.equal(activity.events[0].tool, 'read')
    assert.equal(activity.workers[0].id, child.id)
    assert.equal(activity.workers[0].status, 'completed')
    await changes({ saveTemplate: { ...custom, name: '新名字' } })
    assert.equal(card.template.name, '验收模板')
    assert.equal(ctx.nexusDispatch.template(agent.id).name, '新名字')
    assert.equal(outcomes.filter(([, state]) => state !== 'ok').length, 0, JSON.stringify(outcomes))
    console.log(`DSH ${version}: session template, decision, worker read, per-turn correction and replayable measured card OK`)
  } finally {
    off(); feed.dispose(); store.dispose()
    await ctx.subagents.drainDescendants([agent])
    await handle.dispose()
  }
}
