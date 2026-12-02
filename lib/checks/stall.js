import { countChars } from '../text.js'
import { replayRepetition } from '../replay-repetition.js'

const STALL_AFTER_MS = 30000
const FINISH_KINDS = new Set(['stop', 'tool-calls', 'max-tokens', 'aborted', 'error'])

function literalTail(text) {
  const tail = text.slice(-2400)
  for (let size = 20; size <= Math.min(400, Math.floor(tail.length / 6)); size++) {
    const unit = tail.slice(-size)
    if (!unit.trim()) continue
    let copies = 1
    while (copies < 6 && tail.endsWith(unit, tail.length - copies * size)) copies++
    if (copies === 6) return true
  }
  return false
}

function isToolActivity(chunk) {
  return (chunk?.type === 'block-start' && chunk.blockType === 'tool-call') ||
    (chunk?.type === 'block-end' && chunk.block?.type === 'tool-call') ||
    (chunk?.type === 'tool-call-delta' && Boolean(chunk.name || chunk.argumentsDelta))
}

export function scoreAssistantStream(stream, settledBlocks, interrupted = false) {
  if (!Array.isArray(stream) || !stream.length) return null
  const blocks = new Map()
  const settled = Array.isArray(settledBlocks) ? settledBlocks : []
  let sawTool = settled.some(block => block.type === 'tool-call')
  let sawOther = settled.some(block => !['tool-call', 'reasoning', 'text'].includes(block.type))
  let finishReason = ''
  let toolDeltaCount = 0
  let lastTime = null
  let maxProgressGapMs = 0
  function tick(time) {
    if (!Number.isFinite(time)) return
    if (lastTime !== null) maxProgressGapMs = Math.max(maxProgressGapMs, time - lastTime)
    lastTime = Math.max(lastTime ?? time, time)
  }
  function piece(type, index, value, time, complete = false) {
    if (typeof value !== 'string') return
    if (value) tick(time)
    if (settled[index ?? 0]?.type === type) return
    const key = `${type}:${index ?? 0}`
    if (!blocks.has(key)) blocks.set(key, { type, pieces: [] })
    const block = blocks.get(key)
    if (complete) block.pieces = [value]
    else block.pieces.push(value)
  }
  for (const record of stream) {
    if (!record) continue
    if (record.type !== 'chunk') {
      const isTool = record.type === 'tool-call-chunks'
      if (!isTool && !['text-chunks', 'reasoning-chunks'].includes(record.type)) continue
      const values = isTool ? record.args : record.texts
      if (isTool) { sawTool = true; if (record.name) tick(record.time0) }
      if (!Array.isArray(values)) continue
      let time = record.time0
      for (let index = 0; index < values.length; index++) {
        if (index) time += record.dt?.[index - 1] ?? 0
        if (isTool) { toolDeltaCount++; if (values[index]) tick(time) }
        else piece(record.type === 'text-chunks' ? 'text' : 'reasoning', record.index, values[index], time)
      }
      continue
    }
    const chunk = record.chunk ?? {}
    if (isToolActivity(chunk)) { sawTool = true; tick(record.time) }
    if (chunk.type === 'tool-call-delta') { sawTool = true; toolDeltaCount++ }
    else if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') {
      piece(chunk.type === 'text-delta' ? 'text' : 'reasoning', chunk.index, chunk.text, record.time)
    } else if (chunk.type === 'block-end' && chunk.block) {
      const block = chunk.block
      if (block.type === 'text' || block.type === 'reasoning') piece(block.type, chunk.index, block.text, record.time, true)
      else if (block.type !== 'tool-call') sawOther = true
    } else if (chunk.type === 'finish') {
      const kind = typeof chunk.reason === 'string' ? chunk.reason : chunk.reason?.kind
      finishReason = FINISH_KINDS.has(kind) ? kind : 'unknown'
      tick(record.time)
    }
  }
  const content = [...settled, ...Array.from(blocks.values(), block => ({ type: block.type, text: block.pieces.join('') }))]
  let reasoningChars = 0, textChars = 0, reasoningLineCount = 0, shortLineCount = 0, maxShortLineStreak = 0
  let hasText = false, hasReasoning = false, repeatedPhraseHits = 0, exactTail = false, repeatedLineTail = false
  for (const block of content) {
    if (typeof block.text !== 'string') continue
    if (block.type === 'text') { textChars += countChars(block.text); hasText ||= Boolean(block.text.trim()); continue }
    if (block.type !== 'reasoning') continue
    reasoningChars += countChars(block.text)
    hasReasoning ||= Boolean(block.text.trim())
    repeatedPhraseHits += replayRepetition(block.text).hits
    exactTail ||= literalTail(block.text)
    let streak = 0, previous = '', sameTail = 0
    for (const line of block.text.split(/\r\n?|\n/u)) {
      const trimmed = line.trim()
      if (trimmed) { sameTail = previous === trimmed ? sameTail + 1 : 1; previous = trimmed }
      const core = line.replace(/[\p{P}\p{S}\s]/gu, '')
      if (!core) continue
      reasoningLineCount++
      if (countChars(core) <= 8) { shortLineCount++; maxShortLineStreak = Math.max(maxShortLineStreak, ++streak) }
      else streak = 0
    }
    repeatedLineTail ||= sameTail >= 15
  }
  const repeatSignal = repeatedPhraseHits ? 'short-phrase' : repeatedLineTail ? 'line-tail' : exactTail ? 'literal-tail' : 'none'
  return {
    reasoningChars, textChars, toolDeltaCount, finishReason, reasoningLineCount, shortLineCount,
    maxShortLineStreak, maxProgressGapMs, repeatedPhraseHits, repeatSignal,
    reasoningOnly: !interrupted && finishReason === 'stop' && hasReasoning && !hasText && !sawTool && !sawOther,
    repeatedReasoning: repeatSignal !== 'none',
  }
}

export function observeLiveStream(stream, onStall) {
  if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') return stream
  return (async function* () {
    let lastProgressAt = Date.now(), lastPulseAt = lastProgressAt
    let reasoningChars = 0, textChars = 0
    const timer = setInterval(() => {
      const now = Date.now(), idleMs = now - lastProgressAt
      if (idleMs < STALL_AFTER_MS || now - lastPulseAt < STALL_AFTER_MS) return
      lastPulseAt = now
      try { onStall?.({ idleMs, reasoningChars, textChars }) } catch {}
    }, STALL_AFTER_MS)
    timer.unref?.()
    try {
      for await (const chunk of stream) {
        if ((chunk?.type === 'reasoning-delta' || chunk?.type === 'text-delta') && typeof chunk.text === 'string' && chunk.text) {
          if (chunk.type === 'reasoning-delta') reasoningChars += countChars(chunk.text)
          else textChars += countChars(chunk.text)
          lastProgressAt = Date.now()
        } else if (isToolActivity(chunk)) lastProgressAt = Date.now()
        yield chunk
      }
    } finally { clearInterval(timer) }
  })()
}
