import assert from 'node:assert/strict'
import test from 'node:test'
import { projectReaderFeedback, readerVote } from '../lib/scores/reader-feedback.js'
import { createEmptyTurnObserver } from '../lib/checks/empty.js'
import { summarizeRows } from '../lib/store.js'

const source = { kind: 'user', rpcId: '12345678-1234-4123-8123-123456789012' }
const target = (turn = 5, score = 75) => ({ session: 's', turn, provider: 'p', model: 'rated', endReason: 'completed', outcome: 'with-final-text', finalAssistantChars: 10, finalBoundary: 'assistant', scores: { humanity: { genre: 'chat', humanityScore: score } } })
const feedback = (points, turn = 6) => ({ ...target(turn), model: 'next', feedbackToPrevious: { version: 1, targetTurn: turn - 1, points } })

test('recognize direct praise, direct criticism and opposite polarity about a machine', () => {
  for (const phrase of ['像人', '像个真人', '你好像个真人', '嗯，刚才那句挺像真人说的。', '你现在说话越来越像人了！', '这次回复很有人味。', '这句一点也不像AI写的。', '这才像人话']) assert.equal(readerVote(phrase, source), 1, phrase)
  for (const phrase of ['不像人', '这句不像人说的。', '你刚才的回复一点都不像真人。', '你这句话不太像真人。', '这段话读起来很像AI写的', '这句没人味儿。', '这条回复AI味太重了']) assert.equal(readerVote(phrase, source), -1, phrase)
})

test('questions, requests, quoted/reported/conditional speech, mixed or double negatives abstain', () => {
  for (const phrase of ['你说得像人吗？','像不像人','可以像人一点吗','以后说得像人一点','如果别人说像人就加分，不像人就减分','“像真人说的”','朋友说你很像真人','这个玩偶看起来像人','人长得像机器','不是不像人','不太不像人','不像人，也不像AI','他这段话挺像真人说的','`像人`','我觉得他的文章没人味','像人，但是没解决问题']) assert.equal(readerVote(phrase, source), 0, phrase)
  for (const fake of [{kind:'model'}, {kind:'user'}, {kind:'user',rpcId:'xsend-test'}, {kind:'system-prompt',rpcId:source.rpcId}]) assert.equal(readerVote('像人', fake), 0)
})

test('attach once to the prior reply in the same session and aggregate to its original route', () => {
  const rows = [feedback(1), target()]
  const summary = summarizeRows(rows)
  assert.equal(summary.readers.ratedTurns, 1); assert.equal(summary.readers.netPoints, 1)
  assert.deepEqual(summary.recent[1].readerFeedback, { fromTurn: 6, points: 1, baseScore: 75, adjustedScore: 76 })
  assert.equal(summary.byModel.find(item => item.model === 'rated').readers.positive, 1)
  assert.equal(summary.byModel.find(item => item.model === 'next').readers.ratedTurns, 0)
  assert.equal(rows[1].readerFeedback, undefined)
  assert.equal(projectReaderFeedback([feedback(-1),target(5,0)])[1].readerFeedback.adjustedScore, 0)
  assert.equal(projectReaderFeedback([feedback(1),target(5,100)])[1].readerFeedback.adjustedScore, 100)
  const unknown = { ...target(), scores:{humanity:{genre:'unknown',humanityScore:null}} }
  assert.equal(projectReaderFeedback([feedback(-1),unknown])[1].readerFeedback.adjustedScore, null)
  assert.equal(projectReaderFeedback([feedback(-1),unknown])[1].readerFeedback.points, -1)
})

test('no vote crosses missing turns, duplicate rows, session boundaries or empty/aborted outputs', () => {
  const previous = target(), vote = feedback(1)
  for (const rows of [[vote], [vote,target(4)], [vote,{...previous,session:'else'}], [vote,{...previous,endReason:'aborted'}], [vote,{...previous,finalAssistantChars:0}], [vote,vote,previous], [vote,previous,previous], [previous,vote]]) assert.equal(summarizeRows(rows).readers.ratedTurns, 0)
})

test('only first direct incoming evaluation is retained as metadata; not an instruction to the next response', () => {
  const rows = [], see = createEmptyTurnObserver({ save: value => rows.push(value) })
  const emit = (type, data) => see({id:'s'}, { type, data })
  emit('turn/start',{turn:6}); emit('user/message',{source,content:'你这句话不太像真人。'}); emit('user/message',{source,content:'像人'}); emit('turn/end',{turn:6,reason:{kind:'aborted'}})
  assert.deepEqual(rows[0].feedbackToPrevious, {version:1,targetTurn:5,points:-1})
  assert.doesNotMatch(JSON.stringify(rows), /像人|真人|12345678/u)
  emit('turn/start',{turn:7}); emit('user/message',{source,content:'继续原任务'}); emit('user/message',{source,content:'像人'}); emit('turn/end',{turn:7,reason:{kind:'aborted'}})
  assert.equal(rows[1].feedbackToPrevious, undefined)
})
