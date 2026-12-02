const QUOTES = new Map([['“','”'], ['「','」'], ['『','』'], ['"','"']])
export const TEMPLATE_CLASSES = 4

function prose(text) {
  const lines = []
  let fence = '', quote = '', ticks = 0
  for (const raw of String(text ?? '').split(/\r\n?|\n/u)) {
    const line = raw.trim()
    const delimiter = /^(?:`{3,}|~{3,})/u.exec(line)?.[0]
    if (fence) { if (delimiter?.startsWith(fence) && line === delimiter) fence = ''; continue }
    if (delimiter) { fence = delimiter; continue }
    if (!line || /^(?: {4}|\t)/u.test(raw) || /^(?:>|#{1,6}\s)/u.test(line)) continue
    let plain = ''
    for (let index = 0; index < line.length; index++) {
      const ch = line[index]
      if (quote) { if (ch === quote) quote = ''; continue }
      if (ch === '`') {
        let end = index + 1
        while (line[end] === '`') end++
        const size = end - index
        if (!ticks) { ticks = size; plain += ' ' } else if (ticks === size) ticks = 0
        index = end - 1
      } else if (!ticks) {
        if (QUOTES.has(ch)) { quote = QUOTES.get(ch); plain += ' ' } else plain += ch
      }
    }
    lines.push(plain.replace(/^[\s*-]*\d+[.)、]\s*|^[-*•]\s+/u, '').replace(/\*\*/gu, ''))
  }
  return lines.join('\n').normalize('NFKC')
}

export function templateEvidence(text) {
  const parts = prose(text).split(/[。！？!?；;，,：:\n]+/u).map(value => value.trim()).filter(value => /[\p{L}\p{N}]/u.test(value))
  const beginning = parts[0] ?? ''
  const tail = parts.slice(-3)
  const opening = /^(?:我(?:完全|非常)?(?:理解|了解|明白)(?:了)?(?:你|您)的(?:需求|问题|诉求|顾虑)|感谢(?:你|您)的(?:提问|咨询))$/u.test(beginning)
  const conclusion = tail.some(part => /^(?:综上所述|综上|综合上述(?:分析|内容))$/u.test(part))
  const ordered = parts.findIndex(part => /^首先/u.test(part))
  const sequence = parts.some(part => /^(?:(?:我们|我)(?:可以|将|会))?(?:从以下(?:几个|三个|两|四个)(?:方面|角度)(?:来)?(?:展开|分析|说明)|具体(?:分为|包括)以下几点)$/u.test(part)) ||
    (ordered >= 0 && parts.slice(ordered + 1).some(part => /^(?:其次|最后)/u.test(part)))
  const closing = tail.some(part => /^(?:希望(?:这(?:些(?:信息|建议|内容))?|上述(?:内容|建议)|以上(?:内容|信息|建议|回答)|我的回答)(?:能够|能|可以)?(?:对[你您](?:有所帮助|有帮助)|帮(?:到|助)[你您])|(?:欢迎|请)(?:您|你)?随时(?:向我)?(?:提问|咨询))$/u.test(part))
  return { version: 1, eligible: Boolean(parts.length), opening, sequence, conclusion, closing, categories: [opening, sequence, conclusion, closing].filter(Boolean).length }
}
