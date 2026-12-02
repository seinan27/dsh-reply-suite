import test from 'node:test'
import assert from 'node:assert/strict'
import { humanityFeatures, humanityScore } from '../lib/scores/humanity.js'
import { scoreReply } from '../lib/scores/index.js'

const formula = '我理解你的需求。首先，看看数据。综上所述，希望这对你有帮助。'
const direct = '我看过数据了。昨天少了三笔。'
const chat = text => humanityScore(humanityFeatures(text), { genre: 'chat' })

test('a contentful direct chat and boilerplate without a list no longer tie at 100', () => {
  assert.ok(chat(formula).score < chat(direct).score)
  assert.ok(humanityFeatures(formula).template.categories >= 2)
  assert.equal(humanityFeatures(direct).template.categories, 0)
  assert.equal(chat(formula).calibrated, false)
})

test('do not compare unknown prose, documents, empty messages or quoted examples to group chat', () => {
  for (const genre of ['doc','unknown']) assert.equal(humanityScore(humanityFeatures(formula), {genre}).score, null)
  for (const text of ['', ' \n', '```txt\n' + formula + '\n```', '> ' + formula, '“' + formula + '”']) assert.equal(chat(text).score, null)
  assert.equal(scoreReply(formula).humanity.humanityScore, null)
  assert.equal(scoreReply(formula, {genre: 'chat'}).humanity.humanityScore, chat(formula).score)
})

test('do not penalize a single practical transition or match quoted advice', () => {
  for (const text of ['首先关掉水阀，别碰插座。','我理解你的需求是补三天日志。', '原文是「我理解你的需求。综上所述，希望这对你有帮助。」', '举例：\n> ' + formula + '\n就到这里。', '看 `我理解你的需求` 的引号。']) assert.equal(humanityFeatures(text).template.categories, 0)
  assert.doesNotMatch(JSON.stringify(scoreReply('private-fixture-sentinel '+formula)), /private-fixture-sentinel|我理解你的需求/u)
})

test('each category requires distinct evidence; unsupported genres stay unknown', () => {
  assert.equal(chat(formula).templateCeiling, 25)
  assert.equal(humanityFeatures('首先，检查水压。其次，关泵。').template.sequence, true)
  assert.equal(scoreReply('答复', { genre: 'private-fixture-sentinel' }).humanity.genre, 'unknown')
})
