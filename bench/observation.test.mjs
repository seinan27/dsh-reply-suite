import assert from 'node:assert/strict'
import test from 'node:test'
import { scoreAssistantStream, observeLiveStream } from '../lib/checks/stall.js'
import { createEmptyTurnObserver } from '../lib/checks/empty.js'
import * as store from '../lib/store.js'

const reasoning = (text, index = 0) => ({ type: 'reasoning-chunks', time0: 0, index, texts: [text], dt: [] })
const chunkAt = (time, chunk) => ({ type: 'chunk', time, chunk })
const finish = (kind = 'stop', time = 60000) => chunkAt(time, { type: 'finish', reason: { kind } })
const tool = { type: 'tool-call-chunks', time0: 30000, index: 1, id: 'test', name: 'lookup', args: ['{}'], dt: [] }
const marker = '写。\n时间=收尾。\n'

test('compact and uncompressed tool steps are progress, even without visible prose', () => {
  for (const form of [tool, chunkAt(30000, { type: 'tool-call-delta', index: 1, id: 'test', name: 'lookup', argumentsDelta: '{}' })]) {
    const metrics = scoreAssistantStream([reasoning('先查'), form, finish('tool-calls')])
    assert.equal(metrics.reasoningOnly, false)
    assert.equal(metrics.maxProgressGapMs, 30000)
  }
  assert.equal(scoreAssistantStream([reasoning('先查'), chunkAt(5, { type: 'block-start', index: 1, blockType: 'tool-call' }), finish()]).reasoningOnly, false)
  assert.equal(scoreAssistantStream([reasoning('先查'), finish('tool-calls')]).reasoningOnly, false)
})

test('reasoning-only stop is not budget exhaustion, missing finish, partial failure, or image output', () => {
  assert.equal(scoreAssistantStream([reasoning('已核对'), finish()]).reasoningOnly, true)
  for (const kind of ['aborted', 'error', 'max-tokens']) assert.equal(scoreAssistantStream([reasoning('已核对'), finish(kind)]).reasoningOnly, false)
  assert.equal(scoreAssistantStream([reasoning('已核对')]).reasoningOnly, false)
  assert.equal(scoreAssistantStream([reasoning('已核对'), finish()], [{ type: 'image' }]).reasoningOnly, false)
  assert.equal(scoreAssistantStream([]), null)
})

test('same-block interleaving is visible after a normal suffix; never join separate blocks', () => {
  const text = marker.repeat(6) + '表已经查完。'
  const original = scoreAssistantStream([reasoning(text), finish()])
  const split = scoreAssistantStream([reasoning('写。\n时'), reasoning(text.slice(4)), finish()])
  assert.equal(original.repeatedReasoning, true)
  assert.equal(original.repeatedPhraseHits, 10)
  assert.equal(split.repeatedPhraseHits, original.repeatedPhraseHits)
  const independent = scoreAssistantStream([reasoning(marker.repeat(3)), reasoning(marker.repeat(3), 2), finish()])
  assert.equal(independent.repeatedReasoning, false)
  assert.equal(independent.repeatedPhraseHits, 0)
})

test('live tool activity resets idle timing; callback cannot change chunks or swallow upstream errors', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1000 })
  const pulse = []
  const payload = { type: 'tool-call-delta', index: 0, argumentsDelta: '{}', id: 'test' }
  const failure = new Error('fixture failure')
  async function* source() { yield payload; yield payload; throw failure }
  const iterator = observeLiveStream(source(), info => { pulse.push(info.idleMs); throw new Error('observer') })
  assert.equal((await iterator.next()).value, payload)
  context.mock.timers.tick(29000)
  assert.equal((await iterator.next()).value, payload)
  context.mock.timers.tick(1000)
  assert.deepEqual(pulse, [])
  context.mock.timers.tick(30000)
  assert.equal(pulse.length, 1)
  await assert.rejects(iterator.next(), error => error === failure)
  context.mock.timers.tick(60000)
  assert.equal(pulse.length, 1)
})

test('new summary uses whole turns and reports legacy coverage, not an invented zero', () => {
  const make = (version, overrides) => ({ schemaVersion: version, provider: 'fixture', model: 'demo', endReason: 'completed', outcome: 'with-final-text', ...overrides })
  const rows = [make(1, { issue: 'aborted-no-final-text', outcome: 'aborted-no-final-text', endReason: 'aborted', stall: { reasoningOnlyAttempts: 8, liveStallPulses: 14 } }), make(2, { issue: 'empty-final-text', outcome: 'empty-final-text', stall: { streamAttempts: 2, reasoningOnlyAttempts: 2, repeatedReasoningAttempts: 1, liveStallPulses: 9 } }), make(2, { stall: { streamAttempts: 1 } }), make(2, { stall: { streamAttempts: 0 } })]
  const summary = store.summarizeRows(rows)
  assert.equal(summary.completedEmptyTurns, 1)
  assert.equal(summary.otherNoFinalTurns, 1)
  assert.equal(summary.signals.assessedTurns, 2)
  assert.equal(summary.signals.legacyTurns, 1)
  assert.equal(summary.signals.unassessedTurns, 1)
  for (const key of ['anyTurns','reasoningOnlyTurns','repeatedTurns','idleTurns']) assert.equal(summary.signals[key], 1)
  assert.deepEqual(summary.byModel[0].signals, summary.signals)
  assert.equal(summary.stallSignals, null)
})

test('whole final length survives the sampling limit and no content appears in saved metadata', () => {
  let saved
  const observer = createEmptyTurnObserver({ save: row => { saved = row } })
  const session = { id: 'fixture' }
  const emit = (type, data) => observer(session, { type, data })
  emit('turn/start', { turn: 1 })
  emit('user/message', { source: { kind: 'user' }, content: 'secret-sentinel' })
  const body = 'secret-sentinel' + '😀'.repeat(51000)
  emit('assistant/message', { turn: 1, message: { content: [{ type: 'text', text: body }] }, stream: [finish()] })
  emit('turn/end', { turn: 1, reason: { kind: 'completed' } })
  assert.equal(saved.outcome, 'with-final-text')
  assert.equal(saved.finalAssistantChars, Array.from(body).length)
  assert.equal(saved.scoreCoverage, 'over-limit')
  assert.equal(saved.scores, null)
  assert.doesNotMatch(JSON.stringify(saved), /secret-sentinel|😀/u)
})

test('late trace events cannot resurrect a closed turn or replace its successor', () => {
  const saved = []
  const observe = createEmptyTurnObserver({ save: row => saved.push(row) })
  const emit = (type, data) => observe({ id: 'fixture' }, { type, data })
  emit('turn/start', { turn: 1 }); emit('turn/end', { turn: 1, reason: 'completed' })
  emit('fixture/after-close', { turn: 1 }); assert.deepEqual(observe.getLiveSummary(), [])
  emit('turn/start', { turn: 2 }); emit('user/message', { content: 'fixture', source: { kind: 'user' } })
  emit('step/end', { turn: 1, step: 1 }); emit('turn/end', { turn: 2, reason: 'completed' })
  assert.deepEqual(saved.map(row => [row.turn, row.issue]), [[2, 'empty-final-text']])
})

test('literal long-line tail remains separate from short-phrase evidence', () => {
  const line = 'x'.repeat(411) + 'fixed ending'
  const metrics = scoreAssistantStream([reasoning((line + '\n').repeat(15)), finish()])
  assert.equal(metrics.repeatSignal, 'line-tail')
  assert.equal(metrics.repeatedPhraseHits, 0)
})
