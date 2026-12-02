import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeHistoryRegions, registerHistoryRepair, selectHistoryRegion } from '../lib/history-repair.js'
import { replayRepetition } from '../lib/replay-repetition.js'

const route = { provider: 'deepseek-account', model: 'deepseek-flash' }
const user = () => ({ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'task' }] })
const reasoning = text => ({ type: 'reasoning', text })
const assistant = (...content) => ({ role: 'assistant', source: { ...route, kind: 'model' }, content })
const write = count => assistant(reasoning('写。\n'.repeat(count)))
const clock = count => assistant(reasoning('时间=收尾。\n'.repeat(count)))
const text = value => ({ type: 'text', text: value })
const call = id => ({ type: 'tool-call', id, name: 'fixture', arguments: '{}' })
const result = (id, isError = false) => ({ role: 'tool', toolCallId: id, isError, content: [text('ok')] })
const entry = (message, tokens = 5, seq) => ({ message, tokens, seq })
const group = (count, cost = 10) => [entry(user(), 1), entry(write(count), cost - 1)]

function inspect(rows, requested = 4) {
  const nodes = rows.map(({ tokens, message, seq }, index) => ({ seq: seq ?? index, tokens, heuristicTokens: message ? tokens : 0 }))
  const session = { surface: { nodes: nodes.map(node => node.seq) }, deriveMessages: () => rows.flatMap(row => row.message ? [row.message] : []) }
  const meter = { measure: () => ({ nodes }) }
  return { session, meter, ...analyzeHistoryRegions(session, meter, route, requested) }
}

test('repeats are within one reasoning block; isolated short replies are not signals', () => {
  assert.deepEqual(replayRepetition('写。\n写。\n写。'), { hits: 0, clock: 0 })
  assert.deepEqual(replayRepetition(('**写**。\n时间 ＝ 收尾。\n').repeat(7)), { hits: 12, clock: 7 })
  assert.equal(replayRepetition('Let me go. LET ME GO! Let me go? let me go.').hits, 3)
  assert.equal(replayRepetition('take it. '.repeat(8)).hits, 7)
  const pieces = Array.from({ length: 10 }, () => reasoning('写。\n'.repeat(3)))
  assert.equal(inspect([entry(user()), entry(assistant(...pieces))]).totalHits, 0)
})

test('ignore fenced code, lists, quotes, inline code and non-reasoning text; literal counter is separate', () => {
  const payload = '````js\n' + '写。\n'.repeat(8) + '```\n' + '时间=收尾。\n'.repeat(4) + '````\n' + '> 写。\n- 写。\n1. 写。\n`写`。\n'.repeat(20)
  assert.deepEqual(replayRepetition(payload), { hits: 0, clock: 4 })
  const view = inspect([entry(user()), entry(assistant(text('写。'.repeat(200)), reasoning('结果已核对。')))])
  assert.equal(view.totalHits, 0)
  assert.equal(view.plan, null)
})

test('scan full active history rather than only the last 32 user spans', () => {
  const view = inspect([...group(18), ...Array.from({ length: 40 }, () => group(1)).flat(), ...group(5)])
  assert.equal(view.plan.start, 0)
  assert.equal(view.plan.end, 1)
  assert.equal(view.plan.hits, 17)
  assert.equal(view.plan.totalHits, 21)
  assert.equal(view.plan.newer, 41)
})

test('choose most hits under both inclusive limits; if tied prefer lower estimated cost', () => {
  const rows = [...group(13, 32768), ...group(8, 15768), ...group(8, 17000)]
  assert.equal(inspect(rows, 1).plan.start, 0)
  const winner = inspect(rows, 2).plan
  assert.deepEqual([winner.start, winner.end, winner.hits, winner.turns, winner.tokens], [2, 5, 14, 2, 32768])
  assert.equal(inspect([...group(16, 32769), ...group(6, 100), ...group(6, 101)], 1).plan.start, 2)
  assert.throws(() => inspect([], 33), RangeError)
})

test('tie breaks by fewer spans then surface recency, not numeric seq', () => {
  const rows = [...group(4, 4), ...group(4, 6), ...group(7, 10), ...group(7, 10)].map((row, index) => ({ ...row, seq: 100 - index }))
  const view = inspect(rows, 1)
  assert.equal(view.plan.start, 94)
  const tied = inspect([...group(4, 4), ...group(4, 6), entry(user()), entry(assistant(reasoning('x'), { type: 'file' })), ...group(7, 10)], 2)
  assert.equal(tied.plan.turns, 1)
})

test('include ineligible same-route reasoning in denominator without bridging a barrier', () => {
  const rows = [entry(clock(5)), entry(user()), entry(clock(5)), entry(user()), entry(assistant(reasoning('时间=收尾。\n'.repeat(40)), call('bad'))), entry(result('bad', true)), entry(user()), entry(clock(7))]
  const view = inspect(rows)
  assert.deepEqual([view.plan.hits, view.totalHits, view.plan.clock, view.totalClock, view.plan.turns], [6, 53, 7, 57, 1])
  assert.equal(inspect([...group(10), entry(user()), entry(assistant(reasoning('go. '.repeat(15)), { type: 'image' })), ...group(9)]).plan.hits, 9)
})

test('exclude other routes, preserve checkpoint and system boundaries; tool pairs must be local', () => {
  const foreign = { ...clock(500), source: { kind: 'model', provider: 'elsewhere', model: 'deepseek-flash' } }
  for (const barrier of [entry(foreign), entry({ role: 'system', content: [text('updated')] }), entry({ role: 'developer', content: [text('tools changed')] }), entry({ role: 'user', source: { kind: 'compact-checkpoint' }, content: [text('archived')] })]) {
    const view = inspect([...group(10), entry(user()), entry(write(15)), barrier, ...group(11)])
    assert.equal(view.plan.hits, 10)
    assert.equal(view.totalHits, 33)
    assert.equal(view.totalClock, 0)
  }
  const mixed = inspect([entry(user()), entry(assistant(reasoning('go. '.repeat(30)), call('open'))), entry(user()), entry(result('open')), entry(clock(30)), ...group(5)])
  assert.deepEqual([mixed.plan.hits, mixed.plan.tools, mixed.plan.start], [4, 0, 5])
  assert.equal(inspect([entry(result('orphan')), ...group(10)]).valid, false)
  const paired = inspect([entry(user()), entry(assistant(reasoning('go. '.repeat(10)), call('a'), call('b'))), entry(result('a')), entry(result('b')), entry(assistant(text('final')))])
  assert.deepEqual([paired.plan.tools, paired.plan.items], [2, 5])
})

test('zero or unsafe signal and projection mismatch never return a repair ticket', () => {
  const cases = [inspect([]), inspect(group(3)), inspect(group(11, 32769))]
  for (const view of cases) {
    assert.equal(view.plan, null)
    assert.equal(selectHistoryRegion(view.session, view.meter, route, 4), null)
    view.session.header = {}
    view.session.requestHeader = () => ({ config: route })
    let command
    const ctx = { tokenMeter: view.meter, on() {}, commands: { register(definition) { command = definition } }, effect(mount) { mount() } }
    registerHistoryRepair({ inject(_services, mount) { mount(ctx) } })
    const engine = { config: { modelPolicies: [], summarizationProvider: '', summarizationModel: '' }, compactRegion: () => assert.fail('unexpected compaction') }
    const agent = { id: 'unit', status: 'idle', inbox: { nextTurn: [], nextStep: [] }, model: { current: () => route }, session: view.session, ctx: { get: () => engine } }
    assert.doesNotMatch(command.handler({ agent, rawInput: '', signal: new AbortController().signal }).text, /apply [\da-f]{8}/u)
  }
  const view = inspect(group(12))
  view.session.surface.nodes.reverse()
  assert.equal(analyzeHistoryRegions(view.session, view.meter, route, 4).valid, false)
})

test('bounded search agrees with independent exhaustive ranking for each span limit', () => {
  const lengths = Array.from({ length: 91 }, (_, index) => (index * 19 + 2) % 23)
  const costs = lengths.map((_, index) => 100 + (index * 1517) % 7300)
  const rows = lengths.flatMap((count, index) => group(count, costs[index]))
  for (const limit of [1, 2, 4, 12, 32]) {
    const choices = lengths.flatMap((_, first) => lengths.slice(first, first + limit).map((__, advance) => {
      const end = first + advance
      const hits = lengths.slice(first, end + 1).reduce((sum, length) => sum + (length < 4 ? 0 : length - 1), 0)
      const tokens = costs.slice(first, end + 1).reduce((sum, cost) => sum + cost, 0)
      return { first, end, hits, tokens }
    })).filter(choice => choice.hits && choice.tokens <= 32768)
    choices.sort((left, right) => right.hits - left.hits || left.tokens - right.tokens || (left.end - left.first) - (right.end - right.first) || right.end - left.end)
    const chosen = inspect(rows, limit).plan
    assert.deepEqual([chosen.start, chosen.end, chosen.hits, chosen.tokens], [2 * choices[0].first, 2 * choices[0].end + 1, choices[0].hits, choices[0].tokens])
  }
})
