/**
 * dsh-loop-guard —— LLM 流观察器。
 *
 * 精确重复判据只产生日志信号，不控制模型流。所有上游 chunk 原样透传，
 * 同时记录 finish reason、推理/正文长度、可用 token usage 和进展间隔。
 */
export const name = 'loop-guard'

import fs from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const LOG = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'loop-guard-observation.log')

const LINE_REPEAT = 15 // 同一行连续出现这么多次才算退化
const UNIT_MIN_CHARS = 20 // 单元重复检测的最短单元（20 字 × 6 次 = 120 字，正常写作不会这样）
const UNIT_REPEAT = 6 // 同一单元连续重复这么多次才算退化
const WINDOW = 20000 // 只看尾部这么多字符
const STALL_AFTER_MS = 30000

let streamSequence = 0

function log(line) {
  try {
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`)
  } catch {
    /* 日志写不进去不影响主流程 */
  }
}

function countChars(text) {
  let count = 0
  for (const _ of text) count++
  return count
}

function shortErrorName(error) {
  return String(error?.name ?? 'Error').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 48) || 'Error'
}

function finishKind(chunk) {
  const reason = chunk?.reason ?? chunk?.finishReason
  if (typeof reason === 'string') return reason.slice(0, 48)
  if (typeof reason?.kind === 'string') return reason.kind.slice(0, 48)
  return 'unknown'
}

function usageSummary(usage) {
  if (!usage || typeof usage !== 'object') return 'none'
  const fields = ['inputTokens', 'outputTokens', 'reasoningTokens', 'totalTokens']
  const parts = fields
    .filter((key) => Number.isFinite(usage[key]))
    .map((key) => `${key}:${usage[key]}`)
  return parts.length ? parts.join(',') : 'present'
}

/** 尾部同一行连续重复了几次（逐字相同，不归一化） */
function trailingLineRepeat(buf) {
  const lines = buf.split('\n')
  // 最后一行可能还没写完，从倒数第二行开始数。
  // 比的是 trim 之后的内容 —— 行首空格、缩进不同不该算作不同行，
  // 否则 markdown 缩进列表会被判成「每次都不一样」，漏掉真正的重复。
  const norm = lines.map((l) => l.trim())
  let i = norm.length - 2
  if (i < 0) return { count: 0, line: '' }
  const target = norm[i]
  if (!target) return { count: 0, line: '' }
  let count = 1
  while (i - 1 >= 0 && norm[i - 1] === target) {
    count++
    i--
  }
  return { count, line: target.slice(0, 60) }
}

/** 尾部某段文本连续重复了几次 */
function trailingUnitRepeat(buf) {
  const tail = buf.slice(-UNIT_MIN_CHARS * UNIT_REPEAT * 2)
  const maxUnit = Math.floor(tail.length / UNIT_REPEAT)
  for (let unit = UNIT_MIN_CHARS; unit <= Math.min(400, maxUnit); unit++) {
    const pat = tail.slice(-unit)
    if (!pat.trim()) continue
    let count = 0
    let pos = tail.length
    while (pos - unit >= 0 && tail.slice(pos - unit, pos) === pat) {
      count++
      pos -= unit
    }
    if (count >= UNIT_REPEAT) return { count, unit }
  }
  return { count: 0, unit: 0 }
}

export function apply(ctx) {
  ctx.on('llm/stream', (options, next) => {
    const run = ++streamSequence
    const route = `${String(options?.provider ?? '?')}/${String(options?.model ?? '?')}`
    const startedAt = Date.now()

    let upstream
    try {
      upstream = next()
    } catch (error) {
      log(`STREAM run=${run} route=${route} outcome=error-before-stream error=${shortErrorName(error)}`)
      throw error
    }

    async function* observed() {
      let buf = ''
      let reasoningChars = 0
      let textChars = 0
      let chunkCount = 0
      let toolChunkCount = 0
      let finish = 'missing'
      let sawFinish = false
      let usage = null
      let repeatSignal = 'none'
      let pendingReasoningLine = ''
      let reasoningLineCount = 0
      let shortLineCount = 0
      let shortLineStreak = 0
      let maxShortLineStreak = 0
      let firstProgressMs = null
      let previousProgressAt = null
      let lastProgressAt = startedAt
      let lastStallLogAt = startedAt
      let maxProgressGapMs = 0
      let streamEnded = false
      let streamError = ''
      let lastPatternCheckAt = 0
      let heartbeatTimer = null

      const countReasoningLine = (line) => {
        const core = line.trim().replace(/[\p{P}\p{S}\s]/gu, '')
        if (!core) return
        reasoningLineCount++
        if (countChars(core) <= 8) {
          shortLineCount++
          shortLineStreak++
          maxShortLineStreak = Math.max(maxShortLineStreak, shortLineStreak)
        } else {
          shortLineStreak = 0
        }
      }

      heartbeatTimer = setInterval(() => {
        const now = Date.now()
        const idleMs = now - lastProgressAt
        if (idleMs < STALL_AFTER_MS || now - lastStallLogAt < STALL_AFTER_MS) return
        lastStallLogAt = now
        log(
          `STALL run=${run} route=${route} idleMs=${idleMs}` +
          ` reasoningChars=${reasoningChars} textChars=${textChars}` +
          ` repeat=${repeatSignal} durationMs=${now - startedAt}`,
        )
      }, STALL_AFTER_MS)
      heartbeatTimer.unref?.()

      try {
        for await (const chunk of upstream) {
          chunkCount++
          const type = String(chunk?.type ?? '')
          const now = Date.now()

          if (type === 'reasoning-delta' && typeof chunk.text === 'string') {
            buf += chunk.text
            reasoningChars += countChars(chunk.text)
            if (buf.length > WINDOW) buf = buf.slice(-WINDOW)

            const lines = (pendingReasoningLine + chunk.text).split('\n')
            pendingReasoningLine = lines.pop() ?? ''
            for (const line of lines) countReasoningLine(line)

            const checkLine = chunk.text.includes('\n')
            const checkUnit = reasoningChars - lastPatternCheckAt >= 512
            if (repeatSignal === 'none' && (checkLine || checkUnit)) {
              const line = checkLine ? trailingLineRepeat(buf) : { count: 0, line: '' }
              const unit = checkUnit ? trailingUnitRepeat(buf) : { count: 0, unit: 0 }
              if (line.count >= LINE_REPEAT) repeatSignal = `line:${line.count}`
              else if (unit.count >= UNIT_REPEAT) repeatSignal = `unit:${unit.count}x${unit.unit}`
              if (repeatSignal !== 'none') {
                log(`REPEAT run=${run} route=${route} pattern=${repeatSignal} reasoningChars=${reasoningChars}`)
              }
              if (checkUnit) lastPatternCheckAt = reasoningChars
            }
          } else if (type === 'text-delta' && typeof chunk.text === 'string') {
            textChars += countChars(chunk.text)
          }

          if (type.startsWith('tool-call')) toolChunkCount++
          if (type === 'finish') {
            sawFinish = true
            finish = finishKind(chunk)
          }
          if (chunk?.usage && typeof chunk.usage === 'object') usage = chunk.usage

          if ((type === 'reasoning-delta' || type === 'text-delta') && chunk.text) {
            if (firstProgressMs === null) firstProgressMs = now - startedAt
            if (previousProgressAt !== null) maxProgressGapMs = Math.max(maxProgressGapMs, now - previousProgressAt)
            previousProgressAt = now
            lastProgressAt = now
          }

          // 只观察：每个上游 chunk 均原样透传。
          yield chunk
        }
        streamEnded = true
      } catch (error) {
        streamError = shortErrorName(error)
        throw error
      } finally {
        if (heartbeatTimer) clearInterval(heartbeatTimer)
        if (pendingReasoningLine) countReasoningLine(pendingReasoningLine)
        let outcome
        if (streamError) outcome = `error:${streamError}`
        else if (!streamEnded) outcome = 'consumer-closed'
        else if (!sawFinish) outcome = 'missing-finish'
        else if (textChars > 0) outcome = 'with-text'
        else if (finish === 'tool-calls') outcome = 'tool-step-no-text'
        else if (finish === 'max-tokens') outcome = 'token-limit-no-text'
        else if (finish === 'aborted') outcome = 'aborted-no-text'
        else if (finish === 'error') outcome = 'finish-error-no-text'
        else if (finish === 'stop' && reasoningChars > 0) outcome = 'reasoning-only-stop'
        else outcome = 'empty-no-text'

        log(
          `STREAM run=${run} route=${route} outcome=${outcome} finish=${finish}` +
          ` reasoningChars=${reasoningChars} textChars=${textChars}` +
          ` chunks=${chunkCount} toolChunks=${toolChunkCount}` +
          ` usage=${usageSummary(usage)} firstProgressMs=${firstProgressMs ?? 'none'}` +
          ` reasoningLines=${reasoningLineCount} shortLines=${shortLineCount}` +
          ` maxShortLineStreak=${maxShortLineStreak}` +
          ` maxProgressGapMs=${maxProgressGapMs} repeat=${repeatSignal}` +
          ` durationMs=${Date.now() - startedAt}`,
        )
      }
    }

    return observed()
  })
}
