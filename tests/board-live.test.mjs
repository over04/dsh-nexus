import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLiveStore } from '../src/client/live-store.ts'
import { createLiveFeed } from '../src/live.ts'
import { defaultBoard } from '../src/phases.ts'
import { emptyTaskBook } from '../src/tasks.ts'
import { cardMoments, templateFor } from '../src/templates.ts'

function project({ id }) {
  const zero = { research: 0, execute: 0, test: 0 }
  return { id, title: `Session ${id}`, tasks: emptyTaskBook(id), config: defaultBoard,
    templates: Object.fromEntries(cardMoments.map(key => [key, templateFor(key)])),
    activity: { coordinatorId: id, workers: [], events: [], files: [], counts: zero, durations: zero, passed: 0, failed: 0, pending: 0, warning: false } }
}

function subscribe(source) {
  const result = Promise.withResolvers()
  const off = source.subscribe(() => result.resolve(source.snapshot()))
  return { off, first: result.promise }
}

test('one shared live feed upgrades and downgrades comparison mode without leaking the cursor or answering peers', { timeout: 3000 }, async t => {
  const main = { id: 'main', status: 'running', session: { id: 'main' } }
  const other = { id: 'other', status: 'running', session: { id: 'other' } }
  const host = createLiveFeed({ current: id => id === main.id ? main : other, project, peers: () => [other],
    decisions: {}, serial: (_id, run) => run() })
  const requests = []
  const store = createLiveStore((url, init) => {
    const request = new Request(new URL(url, 'http://local.invalid'), init)
    const params = new URL(request.url).searchParams
    requests.push({ params, request })
    return host.fetch(params.get('sessionId'), params, request)
  }, () => true)
  t.after(() => { store.dispose(); host.dispose() })
  const question = { question: 'Choose', context: 'Scope', options: [
    { label: 'one', description: 'small', impact: ['a'] }, { label: 'two', description: 'large', impact: ['b'] }] }
  const answer = host.ask(main, question, new AbortController().signal)
  const peer = host.ask(other, question, new AbortController().signal).catch(error => error.name)
  const toolbar = store.source('main'), board = store.source('main', true)
  const toolbarSub = subscribe(toolbar)
  const normal = await toolbarSub.first
  assert.equal(normal.error, undefined)
  assert.equal(normal.update.sessions, undefined)
  assert.equal(normal.update.decision.template.id, 'decision')
  assert.equal(requests[0].params.has('compare'), false)
  const wide = subscribe(board)
  const compared = await wide.first
  assert.equal(requests[1].params.get('compare'), '1')
  assert.equal(requests[1].params.has('since'), false)
  assert.equal(requests[0].request.signal.aborted, true)
  assert.deepEqual(compared.update.sessions.map(session => session.id), ['other'])
  assert.equal(compared.update.sessions[0].templates.round.id, 'round')
  assert.equal(compared.update.sessions[0].pendingDecision, true)
  assert.equal(compared.update.sessions[0].templates.decision, undefined)
  assert.equal(compared.update.sessions[0].decision, undefined)
  assert.equal(board.decisionTarget('main'), 'main')
  assert.equal(board.decisionTarget('other'), 'other')
  assert.equal(toolbar.decisionTarget('other'), undefined)
  assert.equal(board.decisionTarget('worker'), undefined)
  const second = subscribe(board)
  wide.off()
  assert.equal(requests.length, 2)
  await assert.rejects(store.answer('other', { id: normal.update.decision.id, index: 0 }), /stale/)
  await assert.rejects(store.answer('main', { id: 'foreign', index: 1 }), /stale/)
  await store.answer('main', { id: normal.update.decision.id, index: 1 })
  assert.equal(requests[2].request.method, 'POST')
  assert.equal(requests[2].params.has('compare'), false)
  assert.match(await answer, /two/)
  assert.equal(requests[3].params.get('compare'), '1')
  assert.equal((await second.first).update.decision, undefined)
  assert.equal(board.decisionTarget('main'), undefined)
  assert.equal(board.decisionTarget('other'), 'other')
  const expired = subscribe(board)
  host.clear(other.id)
  store.refresh()
  assert.equal((await expired.first).update.sessions[0].pendingDecision, false)
  assert.equal(board.decisionTarget('other'), undefined)
  assert.equal(requests.filter(({ request }) => request.method === 'POST').length, 1)
  expired.off()
  second.off()
  assert.equal(toolbar.snapshot().update.sessions, undefined)
  assert.equal(requests.at(-1).params.has('compare'), false)
  assert.equal(requests.at(-1).params.has('since'), false)
  toolbarSub.off()
  assert.equal(requests.at(-1).request.signal.aborted, true)
  assert.equal(toolbar.snapshot().update, undefined)
  host.dispose()
  assert.equal(await peer, 'AbortError')
})

test('rejects mismatched scopes, decisions on comparison rows and incompatible live templates', { timeout: 2000 }, async () => {
  const valid = { ...project({ id: 'main' }), revision: 'r' }
  const foreign = project({ id: 'other' })
  delete foreign.templates.decision
  for (const changes of [
    { id: 'wrong' }, { tasks: foreign.tasks }, { activity: foreign.activity },
    { pendingDecision: 1 }, { sessions: [{ ...foreign, pendingDecision: 'yes' }] },
    { sessions: [project({ id: 'other' })] }, { sessions: [{ ...valid, templates: {} }] },
    { sessions: [{ ...foreign, decision: { id: 'private' } }] }, { sessions: [foreign, foreign] },
    { templates: { round: templateFor('decision') } }, { config: { ...defaultBoard, phases: [] } },
  ]) {
    const store = createLiveStore(async () => Response.json({ ...valid, ...changes }), () => false)
    const sub = subscribe(store.source('main', true))
    try { assert.deepEqual(await sub.first, { error: true }) } finally { sub.off(); store.dispose() }
  }
})

test('a main-session flag alone never enables navigation without a live decision', { timeout: 2000 }, async t => {
  const update = { ...project({ id: 'main' }), pendingDecision: true, revision: 'hint' }
  const store = createLiveStore(async () => Response.json(update), () => false)
  const board = store.source('main', true)
  const sub = subscribe(board)
  t.after(() => { sub.off(); store.dispose() })
  assert.equal((await sub.first).update.pendingDecision, true)
  assert.equal(board.decisionTarget('main'), undefined)
})
