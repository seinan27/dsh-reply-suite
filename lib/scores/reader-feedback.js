const REQUEST_ID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu
const INTRO = /^(?:(?:嗯|对|是的|说真的|老实说|确实)[,，]\s*)?/u
const SUBJECT = /^(?:你(?:的)?(?:刚才|刚刚|这次|上次)?(?:的)?(?:这|那|上)?一?(?:句(?:话)?|段(?:话)?|条(?:回复|回答)?|回答|回复|表达|说法)|(?:刚才|刚刚|这次|上次)(?:的)?(?:回复|回答|表达|说法)|(?:刚才|刚刚|这次|上)?(?:这|那|上)?一?(?:句(?:话)?|段(?:话)?|条(?:回复|回答)|个(?:回答|回复|说法))|你(?:现在|刚才|这次)?(?:说话)?)/u
const LEAD = /^(?:(?:读起来|听起来|听着|读着|说得|写得|感觉|给人的感觉|说话|听上去|看起来|这回|这次|现在|终于|确实|真的|已经|简直|倒是)){0,3}/u
const DEGREE = '(?:越来越|更|还挺|挺|蛮|很|真|太|有点|有些|特别|非常|完全|好)?'
const NEGATION = '(?:(?:越来越|更|真|很|完全|一点也|一点都|一点|根本)?不像|不太像|不怎么像)'
const PERSON = '(?:个|是个|是)?(?:真正的)?(?:真人|人类|人)(?:在)?(?:说(?:出来)?的(?:话)?|写(?:出来)?的(?:话)?|说话|聊天|写的)?'
const MACHINE = '(?:个|是个|是)?(?:AI|机器人|机器)(?:在)?(?:说的(?:话)?|写的(?:话)?|说话|生成的)?'
const END = '(?:多了|了|啊|呀|诶|欸|哈|呢|嘛|吧){0,2}$'
const POSITIVE = new RegExp(`^(?:${DEGREE}像${PERSON}|(?:很|挺|蛮|真|更|越来越)?有人味(?:儿)?|有(?:点|些)人味(?:儿)?|${NEGATION}${MACHINE}|(?:这才|才|终于)?像人话)${END}`, 'iu')
const NEGATIVE = new RegExp(`^(?:${NEGATION}${PERSON}|(?:一点也|一点都|完全|真|很)?(?:没有|没)人味(?:儿)?|${DEGREE}像${MACHINE}|(?:一股AI味(?:儿)?|AI味(?:儿)?(?:太重|很重|重)))${END}`, 'iu')

export function readerVote(text, source) {
  if (source?.kind !== 'user' || typeof source.rpcId !== 'string' || !REQUEST_ID.test(source.rpcId)) return 0
  if (typeof text !== 'string' || !text || text.length > 200) return 0
  const line = text.normalize('NFKC').trim().replace(/[。.!！]+$/u, '').replace(INTRO, '').replace(SUBJECT, '').replace(/^[，,]\s*/u, '').replace(LEAD, '').trim()
  if (!line || /[?？“”「」《》"'`\r\n]/u.test(line)) return 0
  if (NEGATIVE.test(line)) return -1
  return POSITIVE.test(line) ? 1 : 0
}

export function projectReaderFeedback(rows) {
  const positions = new Map(), result = rows.map(row => {
    if (!Object.hasOwn(row, 'readerFeedback')) return row
    const { readerFeedback: _derived, ...original } = row
    return original
  })
  const keyOf = (session, turn) => JSON.stringify([session, turn])
  for (const [index, row] of rows.entries()) {
    const key = keyOf(row.session, row.turn)
    positions.set(key, positions.has(key) ? -1 : index)
  }
  for (const [index, row] of rows.entries()) {
    const vote = row.feedbackToPrevious
    if (typeof row.session !== 'string' || !row.session || vote?.version !== 1 || ![-1, 1].includes(vote.points) || !Number.isSafeInteger(row.turn) || vote.targetTurn !== row.turn - 1) continue
    if (positions.get(keyOf(row.session, row.turn)) !== index) continue
    const where = positions.get(keyOf(row.session, vote.targetTurn))
    if (!(where > index)) continue
    const target = rows[where]
    if (target.endReason !== 'completed' || target.outcome !== 'with-final-text' || target.finalBoundary !== 'assistant' || !(target.finalAssistantChars > 0)) continue
    const base = target.scores?.humanity
    const baseScore = base?.genre === 'chat' && Number.isFinite(base.humanityScore) && base.humanityScore >= 0 && base.humanityScore <= 100 ? base.humanityScore : null
    result[where] = { ...target, readerFeedback: { fromTurn: row.turn, points: vote.points, baseScore, adjustedScore: baseScore === null ? null : Math.max(0, Math.min(100, baseScore + vote.points)) } }
  }
  return result
}
