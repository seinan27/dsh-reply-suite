import { countChars } from '../text.js'

const ACTION = '(?:做|写|查|看|看看|执行|继续|开始|处理|验证|统计|改|修|搜|跑|收尾|推进|排查|整理|核对|确认|优化|落实|分析|补充)'
const ACTION_ONLY = new RegExp(`^(?:(?:先|再|就|那|好|行|然后|接着|又|还)\\s*)?${ACTION}(?:一下|一遍|一会儿|中)?\\s*[。.!！?？]*$`, 'iu')
const ACTION_COMMITMENT = new RegExp(`^(?:(?:让\\s*(?:我|me)|我来|我会|我去|我马上|马上)\\s*)${ACTION}(?:一下|一遍|一会儿|中)?\\s*[。.!！?？]*$`, 'iu')
const STATUS_SHORTHAND = /^[^\s=＝:：]{1,8}\s*[=＝:：]\s*[^\s=＝:：]{1,12}[。.!！?？]*$/u
const LOW_CONTENT_FRAGMENT = /^(?:好|快|停|收到|明白|知道了|执行中|处理中|完成了|结束了)(?:\s*[。.!！?？]*)$/iu

function linesOf(text) {
  return String(text ?? '').split(/\r?\n/u).map((line) => line.trim()).filter(Boolean)
}

/**
 * Low-confidence observations, never blockers.
 * Categories describe function/shape rather than a long blacklist:
 * a bare action, an action promise without an object, or compressed status
 * shorthand. New variants still require review and calibration.
 */
export function contributionSignals(text) {
  const lines = linesOf(text)
  const counts = {
    actionOnlyLines: 0,
    actionCommitmentLines: 0,
    statusShorthandLines: 0,
    lowContentFragmentLines: 0,
  }
  for (const line of lines) {
    if (ACTION_ONLY.test(line)) counts.actionOnlyLines++
    else if (ACTION_COMMITMENT.test(line)) counts.actionCommitmentLines++
    else if (STATUS_SHORTHAND.test(line)) counts.statusShorthandLines++
    else if (LOW_CONTENT_FRAGMENT.test(line)) counts.lowContentFragmentLines++
  }
  const { actionOnlyLines, actionCommitmentLines, statusShorthandLines, lowContentFragmentLines } = counts
  const pseudoProgressLines = actionOnlyLines + actionCommitmentLines + statusShorthandLines + lowContentFragmentLines
  const shortReply = countChars(String(text ?? '').trim()) <= 36

  return {
    actionOnlyLines,
    actionCommitmentLines,
    statusShorthandLines,
    lowContentFragmentLines,
    pseudoProgressLines,
    allContentLooksLikePseudoProgress: shortReply && lines.length > 0 && pseudoProgressLines === lines.length,
    confidence: 'low',
    action: 'observe-only',
  }
}
