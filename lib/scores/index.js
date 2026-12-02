import { contributionSignals } from './contribution.js'
import { humanityFeatures, humanityScore } from './humanity.js'

export function scoreReply(text, options = {}) {
  const genre = ['chat', 'doc'].includes(options.genre) ? options.genre : 'unknown'
  const humanity = humanityFeatures(text)
  const reference = humanityScore(humanity, { genre })
  return {
    humanity: { ...humanity, genre, humanityScore: reference.score, calibration: reference.method ?? (genre === 'doc' ? 'no-document-baseline' : genre === 'chat' ? 'no-eligible-prose' : 'genre-unspecified') },
    contribution: contributionSignals(text),
  }
}
