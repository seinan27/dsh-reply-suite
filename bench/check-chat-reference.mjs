import { readFileSync } from 'node:fs'
import { humanityFeatures } from '../lib/scores/humanity.js'

if (process.argv.length !== 3) throw new Error('Usage: node bench/check-chat-reference.mjs <clean one-message-per-line corpus>')
const lines = readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/u, '').split(/\r?\n/u).filter(line => line.trim())
const rows = lines.map(humanityFeatures)
const withSentences = rows.filter(row => row.sentenceCount > 0)
function quantiles(key) {
  const values = withSentences.map(row => row[key]).sort((left, right) => left - right)
  return Object.fromEntries([10, 25, 50, 75, 90].map(percent => [`p${percent}`, values[Math.floor(values.length * percent / 100)] ?? null]))
}
console.log(JSON.stringify({
  samples: rows.length, sentenceBearing: withSentences.length,
  templateEligible: rows.filter(row => row.template.eligible).length,
  templateMarked: rows.filter(row => row.template.categories > 0).length,
  listItems: rows.reduce((sum, row) => sum + row.listItemCount, 0),
  averageSentenceChars: quantiles('averageSentenceChars'), punctuationPer1000Chars: quantiles('punctuationPer1000Chars'),
}, null, 2))
