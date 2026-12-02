import { countChars, round } from '../text.js'
import { templateEvidence, TEMPLATE_CLASSES } from './template.js'

const LIST_ITEM = /^\s*(?:[-*•]\s+|\d+[.)、]\s+|[一二三四五六七八九十]+[、.)]\s*)/u
const SENTENCE_END = /[\r\n。！？!?；;]+/u

function sentenceLengths(text) {
  return String(text ?? '')
    .split(SENTENCE_END)
    .map((part) => countChars(part.trim()))
    .filter((length) => length > 0)
}

function punctuationCount(text) {
  let count = 0
  for (const ch of String(text ?? '')) {
    if (/[\p{P}\p{S}]/u.test(ch)) count++
  }
  return count
}

function repeatedNgramRate(text, n = 3) {
  const compact = Array.from(
    String(text ?? '').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu, ''),
  )
  if (compact.length < n * 2) return 0
  const seen = new Set()
  let total = 0
  let repeated = 0
  for (let i = 0; i + n <= compact.length; i++) {
    const gram = compact.slice(i, i + n).join('')
    total++
    if (seen.has(gram)) repeated++
    else seen.add(gram)
  }
  return total ? round(repeated / total, 4) : 0
}

/**
 * Raw, uncalibrated distribution features.
 * A comparable human-chat baseline is required before producing a single
 * humanity score; this function deliberately returns features only.
 */
export function humanityFeatures(text) {
  const src = String(text ?? '').trim()
  const lines = src.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean)
  const lengths = sentenceLengths(src)
  const average = lengths.length
    ? lengths.reduce((sum, length) => sum + length, 0) / lengths.length
    : 0
  const variance = lengths.length
    ? lengths.reduce((sum, length) => sum + (length - average) ** 2, 0) / lengths.length
    : 0
  const chars = countChars(src)
  const marks = punctuationCount(src)

  return {
    calibrated: false,
    calibration: 'genre-unspecified',
    humanityScore: null,
    chars,
    lineCount: lines.length,
    sentenceCount: lengths.length,
    averageSentenceChars: round(average),
    sentenceCharsStdDev: round(Math.sqrt(variance)),
    punctuationPer1000Chars: chars ? round((marks / chars) * 1000) : 0,
    listItemCount: lines.filter((line) => LIST_ITEM.test(line)).length,
    repeatedNgramRate: repeatedNgramRate(src),
    template: templateEvidence(src),
  }
}

/**
 * 真人基线（2026-12-01 实测）。
 *
 * 来源：F:\DSH\out\qq-export\莎莎扣扣群-语风.md 里的代码块。
 *   · 只取代码块 —— 那份文档是"分析 + 例子"的混合体，分析文字算进去会把基线拉长
 *   · 排除引用块（> 开头的反例）
 *   · 去掉昵称前缀
 *   → 154 条，2206 字
 *
 * 体裁：群聊。**只适用于对话，不适用于技术文档。**
 * 技术文档本来就该长、该列条目，用它判技术文档等于判错对象。
 *
 * 第一次算错过：拿整份文档当语料，量出均长 20.6、标点 64.8。
 * 真人实际是 12.5 和 116.5（后者按本文件的 \p{P}\p{S} 口径）。
 */
const BASELINE = {
  genre: 'group-chat',
  measuredAt: '2026-12-01',
  samples: 154,
  chars: 2206,
  averageSentenceChars: { p10: 3, p25: 6, p50: 10, p75: 19, p90: 27, sd: 9.4 },
  punctuationPer1000Chars: { p10: 0, p50: 96.77, p75: 200, p90: 333.33 },
  listItemRatio: { p50: 0, p90: 0 },
  /** 种子里没见过的指标，先不给权重 */
  untested: ['repeatedNgramRate'],
};

/**
 * 一项指标偏离基线多少。0 = 不超过 P75，1 = 到了 P90 以上。
 *
 * **只罚偏高，不罚偏低。**
 * 第一版是双向的，结果真人短句只拿了 35 分——基线里本来就有很多条没标点、
 * 很多条只有两三个字，把它们判成"偏离"等于用 AI 的毛病去罚真人。
 * 而且 A 的毛病从来不是太短太素，是太长太密太整齐。
 */
function deviation(value, band) {
  if (!Number.isFinite(value) || value <= band.p75) return 0
  const span = Math.max(1, (band.p90 ?? band.p75 * 1.6) - band.p75)
  return Math.min(1, (value - band.p75) / span)
}

export function humanityScore(features, opts = {}) {
  const genre = opts.genre || 'unknown'
  if (genre !== 'chat' || !features?.chars || features.template?.version !== 1 || !features.template.eligible) {
    return {
      score: null,
      calibrated: false,
      reason: genre === 'doc'
        ? '基线是群聊，判技术文档会判错对象'
        : genre === 'chat' ? '没有可评的完整正文或缺少新版特征' : '体裁未知，不能与群聊比较',
      baseline: BASELINE.genre,
    }
  }

  // 三项权重：列表最干净（真人恒为 0），标点次之，句长最弱
  const parts = []
  const avg = Number(features?.averageSentenceChars ?? 0)
  const ppk = Number(features?.punctuationPer1000Chars ?? 0)
  const listRatio = Number(features?.listItemCount ?? 0) / Math.max(1, Number(features?.lineCount ?? 1))

  parts.push({ key: 'averageSentenceChars', weight: 0.3, dev: deviation(avg, BASELINE.averageSentenceChars) })
  parts.push({ key: 'punctuationPer1000Chars', weight: 0.35, dev: deviation(ppk, BASELINE.punctuationPer1000Chars) })
  // 列表：真人恒为 0，出现即偏离
  parts.push({ key: 'listItemRatio', weight: 0.35, dev: listRatio > 0 ? 1 : 0 })

  const totalWeight = parts.reduce((s, p) => s + p.weight, 0)
  const weightedDev = parts.reduce((s, p) => s + p.weight * p.dev, 0) / totalWeight

  const shapeScore = Math.round((1 - weightedDev) * 100)
  const templateCeiling = Math.round(100 * (1 - features.template.categories / TEMPLATE_CLASSES))
  return {
    score: Math.min(shapeScore, templateCeiling),
    shapeScore,
    templateCeiling,
    calibrated: false,
    method: 'chat-rule-index-v1',
    genre,
    baseline: BASELINE.genre,
    samples: BASELINE.samples,
    parts: parts.map((p) => ({ key: p.key, dev: round(p.dev, 2), weight: p.weight })),
    caveat: '聊天规则参考，不是作者身份概率；模板类目等权，尚无独立同体裁模型集校准。',
  }
}
