const MIN_OCCURRENCES = 4
const CLOCK_PATTERN = /时间\s*[=＝]\s*收尾/gu
const SHORT_PHRASE = /^[\p{L}\p{M}][\p{L}\p{M} '\u2019-]*$/u

export function replayRepetition(text) {
  const frequencies = new Map()
  let hits = 0
  let fence = ''
  for (const raw of text.split(/\r\n?|\n/u)) {
    const line = raw.trim()
    const delimiter = /^(?:`{3,}|~{3,})/u.exec(line)?.[0]
    if (fence) {
      if (delimiter?.startsWith(fence) && line === delimiter) fence = ''
      continue
    }
    if (delimiter) { fence = delimiter; continue }
    if (!line || /^(?: {4}|\t)/u.test(raw) || /^(?:>|#{1,6}\s|[-*•]\s|\d+[.)、]\s*)/u.test(line) || line.includes('`')) continue
    for (const fragment of line.split(/[。！？!?；;]+|\.(?=\s|$)/u)) {
      if (fragment.length > 96) continue
      const phrase = fragment.trim().normalize('NFKC').toLowerCase()
        .replace(/^[*_]+|[*_]+$/gu, '').replace(/\s*=\s*/gu, '=').replace(/\s+/gu, ' ').trim()
      if (!phrase || phrase.length > 48 || Array.from(phrase).length > 24) continue
      if (phrase !== '时间=收尾' && !SHORT_PHRASE.test(phrase)) continue
      const count = (frequencies.get(phrase) ?? 0) + 1
      frequencies.set(phrase, count)
      if (count === MIN_OCCURRENCES) hits += count - 1
      else if (count > MIN_OCCURRENCES) hits++
    }
  }
  const clock = text.match(CLOCK_PATTERN)?.length ?? 0
  return { hits, clock }
}
