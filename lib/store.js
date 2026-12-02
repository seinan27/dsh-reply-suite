import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createTurnLog } from './turn-log.js'
import { projectReaderFeedback } from './scores/reader-feedback.js'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DATA_DIR = join(ROOT, 'data')
const LOG_FILE = join(DATA_DIR, 'turns.jsonl')
const MAX_ROWS = 5000
const journal = createTurnLog({ file: LOG_FILE, maxRows: MAX_ROWS })
export const appendTurn = journal.append

export function readRecent(limit = 50) {
  const { rows, storage } = journal.read()
  return { rows: rows === null ? null : projectReaderFeedback(rows.slice(-MAX_ROWS).reverse()).slice(0, limitOf(limit, 50)), storage }
}

function limitOf(limit, fallback) {
  const parsed = Math.trunc(Number(limit))
  return limit == null || limit === '' || !Number.isFinite(parsed) ? fallback : Math.max(1, Math.min(200, parsed))
}

function group() {
  return {
    turns: 0, missingFinalText: 0, completedEmptyTurns: 0, otherNoFinalTurns: 0,
    pseudoProgressSignals: 0,
    signals: { assessedTurns: 0, legacyTurns: 0, unassessedTurns: 0, anyTurns: 0, reasoningOnlyTurns: 0, repeatedTurns: 0, idleTurns: 0 },
    templates: { assessedTurns: 0, markedTurns: 0 },
    readers: { ratedTurns: 0, positive: 0, negative: 0, netPoints: 0 },
  }
}

function addTurn(target, row) {
  target.turns++
  if (row.readerFeedback) {
    target.readers.ratedTurns++
    target.readers[row.readerFeedback.points > 0 ? 'positive' : 'negative']++
    target.readers.netPoints += row.readerFeedback.points
  }
  if (row.issue) {
    target.missingFinalText++
    if (row.issue === 'empty-final-text' && row.endReason === 'completed') target.completedEmptyTurns++
    else target.otherNoFinalTurns++
  }
  target.pseudoProgressSignals += row.scores?.contribution?.pseudoProgressLines ?? 0
  const template = row.scores?.humanity?.template
  if (row.schemaVersion === 2 && row.scoreCoverage === 'assessed' && template?.version === 1 && template.eligible) {
    target.templates.assessedTurns++
    if (template.categories > 0) target.templates.markedTurns++
  }
  const { signals } = target
  if (row.schemaVersion === 1 || row.schemaVersion === undefined) { signals.legacyTurns++; return }
  if (row.schemaVersion !== 2 || !(row.stall?.streamAttempts > 0)) { signals.unassessedTurns++; return }
  signals.assessedTurns++
  const only = row.stall.reasoningOnlyAttempts > 0
  const repeated = row.stall.repeatedReasoningAttempts > 0
  const idle = row.stall.liveStallPulses > 0
  if (only) signals.reasoningOnlyTurns++
  if (repeated) signals.repeatedTurns++
  if (idle) signals.idleTurns++
  if (only || repeated || idle) signals.anyTurns++
}

export function summarizeRows(sourceRows, recentLimit = 20) {
  const rows = projectReaderFeedback(sourceRows)
  const limit = limitOf(recentLimit, 20)
  const total = group(), models = new Map()
  let measuredRates = 0, sumRate = 0, withFinalText = 0
  for (const row of rows) {
    const provider = row.provider || '?', model = row.model || '?'
    const key = JSON.stringify([provider, model])
    if (!models.has(key)) models.set(key, { provider, model, ...group() })
    addTurn(total, row)
    addTurn(models.get(key), row)
    if (row.outcome === 'with-final-text') {
      withFinalText++
      const rate = row.scores?.humanity?.repeatedNgramRate
      if (Number.isFinite(rate)) { measuredRates++; sumRate += rate }
    }
  }
  return {
    ...total, summaryVersion: 2, retainedTurns: total.turns, withFinalText, stallSignals: null,
    byModel: [...models.values()].sort((left, right) => right.turns - left.turns),
    averageRepeatedNgramRate: measuredRates ? Math.round(sumRate / measuredRates * 10000) / 10000 : null,
    humanityScore: null, calibration: 'no-cross-genre-score',
    lastAt: rows[0]?.at ?? null, recent: rows.slice(0, limit),
  }
}

export function getSummary(recentLimit) {
  const { rows, storage } = journal.read()
  return rows === null ? { summaryVersion: 2, storage } : { ...summarizeRows(rows.slice(-MAX_ROWS).reverse(), recentLimit), storage }
}

export const logPath = LOG_FILE
