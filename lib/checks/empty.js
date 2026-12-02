import { scoreReply } from '../scores/index.js'
import { readerVote } from '../scores/reader-feedback.js'
import { scoreAssistantStream } from './stall.js'
import { appendTurn } from '../store.js'
import { countChars, textOf } from '../text.js'

const MAX_SESSIONS = 128
const MAX_TEXT_CHARS = 50000

function isChildSession(session) {
  try {
    const header = session?.header
    return Boolean(header?.parentSession || header?.origin === 'subagent')
  } catch {
    return false
  }
}

function createState(turn) {
  return {
    turn,
    sawUser: false,
    userMessages: 0,
    feedbackPoints: 0,
    userChars: 0,
    assistantMessages: 0,
    assistantChars: 0,
    lastAssistantChars: 0,
    lastAssistantText: '',
    lastActivity: '',
    toolCalls: 0,
    toolResults: 0,
    steps: 0,
    attempts: 0,
    streamAttempts: 0,
    reasoningChars: 0,
    streamTextChars: 0,
    toolDeltaCount: 0,
    reasoningLines: 0,
    shortReasoningLines: 0,
    reasoningOnlyAttempts: 0,
    repeatedReasoningAttempts: 0,
    repeatedPhraseHits: 0,
    liveStallPulses: 0,
    maxLiveIdleMs: 0,
    repeatSignals: {},
    maxProgressGapMs: 0,
    maxShortLineStreak: 0,
    finishReasons: {},
    provider: '',
    model: '',
  }
}

function applyRoute(state, route) {
  if (!route || typeof route !== 'object') return
  if (typeof route.provider === 'string' && route.provider) state.provider = route.provider
  if (typeof route.model === 'string' && route.model) state.model = route.model
}

function routeFromSession(session) {
  try {
    const context = typeof session.requestContext === 'function' ? session.requestContext() : null
    if (typeof context?.provider === 'string' && typeof context?.model === 'string') return context
  } catch {}
  try {
    const header = typeof session.requestHeader === 'function' ? session.requestHeader() : null
    return header?.config ?? null
  } catch {
    return null
  }
}

function recordStream(state, event) {
  const metrics = scoreAssistantStream(event?.data?.stream, event?.data?.message?.content, event?.data?.interrupted === true)
  if (!metrics) return

  state.streamAttempts++
  state.reasoningChars += metrics.reasoningChars
  state.streamTextChars += metrics.textChars
  state.toolDeltaCount += metrics.toolDeltaCount
  state.reasoningLines += metrics.reasoningLineCount
  state.shortReasoningLines += metrics.shortLineCount
  state.maxProgressGapMs = Math.max(state.maxProgressGapMs, metrics.maxProgressGapMs)
  state.maxShortLineStreak = Math.max(state.maxShortLineStreak, metrics.maxShortLineStreak)
  if (metrics.reasoningOnly) state.reasoningOnlyAttempts++
  if (metrics.repeatedReasoning) state.repeatedReasoningAttempts++
  state.repeatedPhraseHits += metrics.repeatedPhraseHits
  if (metrics.repeatSignal !== 'none') {
    state.repeatSignals[metrics.repeatSignal] = (state.repeatSignals[metrics.repeatSignal] || 0) + 1
  }
  if (metrics.finishReason) {
    state.finishReasons[metrics.finishReason] = (state.finishReasons[metrics.finishReason] || 0) + 1
  }
}

function limitMap(map) {
  while (map.size > MAX_SESSIONS) {
    map.delete(map.keys().next().value)
  }
}

function turnOf(event) {
  const n = event?.data?.turn
  return Number.isSafeInteger(n) && n >= 0 ? n : null
}

function reasonOf(event) {
  const reason = event?.data?.reason ?? event?.data?.endReason
  if (typeof reason === 'string') return reason
  if (typeof reason?.kind === 'string') return reason.kind
  return 'unknown'
}

export function createEmptyTurnObserver({ save = appendTurn } = {}) {
  const states = new Map()

  const observeSessionEvent = function observeSessionEvent(session, event) {
    if (!session || !event || isChildSession(session)) return
    const id = String(session.id ?? '')
    if (!id) return

    const type = String(event.type ?? '')
    const turn = turnOf(event)
    if (type === 'turn/start') {
      if (turn === null) return
      const state = createState(turn)
      applyRoute(state, routeFromSession(session))
      states.set(id, state)
      limitMap(states)
      return
    }

    if (type === 'turn/end') {
      if (turn === null) return
      const state = states.get(id)
      if (!state || state.turn !== turn) return
      states.delete(id)
      if (!state.sawUser) return

      const finalChars = state.lastActivity === 'assistant' ? state.lastAssistantChars : 0
      const scoreCoverage = !finalChars ? 'no-text' : state.lastAssistantText === null ? 'over-limit' : 'assessed'
      const reason = reasonOf(event)
      let issue = null
      if (!finalChars) {
        if (reason === 'completed') issue = 'empty-final-text'
        else if (reason === 'max-tokens') issue = 'max-tokens-no-final-text'
        else if (reason === 'error') issue = 'error-no-final-text'
        else if (reason === 'aborted') issue = 'aborted-no-final-text'
        else issue = 'turn-ended-no-final-text'
      }

      save({
        session: id,
        turn,
        provider: state.provider,
        model: state.model,
        endReason: reason,
        outcome: finalChars ? 'with-final-text' : issue,
        issue,
        userMessages: state.userMessages,
        userChars: state.userChars,
        assistantMessages: state.assistantMessages,
        assistantChars: state.assistantChars,
        finalAssistantChars: finalChars,
        finalBoundary: state.lastActivity,
        toolCalls: state.toolCalls,
        toolResults: state.toolResults,
        steps: state.steps,
        attempts: state.attempts,
        stall: {
          streamAttempts: state.streamAttempts,
          reasoningChars: state.reasoningChars,
          streamTextChars: state.streamTextChars,
          toolDeltaCount: state.toolDeltaCount,
          reasoningLines: state.reasoningLines,
          shortReasoningLines: state.shortReasoningLines,
          reasoningOnlyAttempts: state.reasoningOnlyAttempts,
          repeatedReasoningAttempts: state.repeatedReasoningAttempts,
          repeatedPhraseHits: state.repeatedPhraseHits,
          liveStallPulses: state.liveStallPulses,
          maxLiveIdleMs: state.maxLiveIdleMs,
          repeatSignals: state.repeatSignals,
          maxProgressGapMs: state.maxProgressGapMs,
          maxShortLineStreak: state.maxShortLineStreak,
          finishReasons: state.finishReasons,
          action: 'observe-only',
        },
        scoreCoverage,
        ...(state.feedbackPoints ? { feedbackToPrevious: { version: 1, targetTurn: turn - 1, points: state.feedbackPoints } } : {}),
        scores: scoreCoverage === 'assessed' ? scoreReply(state.lastAssistantText) : null,
      })
      return
    }

    const state = states.get(id)
    if (!state || (turn !== null && state.turn !== turn)) return

    const data = event.data ?? {}
    if (type === 'user/message') {
      if (data.source?.kind !== 'user') return
      const text = textOf(data.content)
      if (!state.sawUser && !state.lastActivity && state.turn > 0 &&
          (typeof data.content === 'string' || (Array.isArray(data.content) && data.content.every(block => block?.type === 'text')))) {
        state.feedbackPoints = readerVote(text, data.source)
      }
      state.sawUser = true
      state.userMessages++
      state.userChars += countChars(text)
      state.lastActivity = 'user'
      return
    }

    if (type === 'assistant/message') {
      const message = data.message ?? {}
      const text = textOf(message.content).trim()
      state.assistantMessages++
      state.lastAssistantChars = countChars(text)
      state.assistantChars += state.lastAssistantChars
      state.lastAssistantText = state.lastAssistantChars <= MAX_TEXT_CHARS ? text : null
      state.lastActivity = Array.isArray(message.content) && message.content.some(block => block?.type === 'tool-call') ? 'assistant-tool-call' : 'assistant'
      applyRoute(state, message.source ?? { provider: data.provider, model: data.model })
      recordStream(state, event)
      return
    }

    if (type === 'assistant/attempt') {
      state.attempts++
      recordStream(state, event)
      state.lastActivity = 'attempt'
      return
    }

    if (type === 'request/context') {
      applyRoute(state, data)
      return
    }

    if (type === 'request/header') {
      applyRoute(state, data.header?.config)
      return
    }

    if (type === 'step/start') {
      state.steps++
      return
    }

    if (type === 'tool/call') {
      state.toolCalls++
      state.lastActivity = 'tool-call'
      return
    }

    if (type === 'tool/result') {
      state.toolResults++
      state.lastActivity = 'tool-result'
    }
  }

  observeSessionEvent.noteLiveStall = (sessionId, route, pulse) => {
    const state = states.get(String(sessionId ?? ''))
    if (!state) return
    applyRoute(state, route)
    state.liveStallPulses++
    state.maxLiveIdleMs = Math.max(state.maxLiveIdleMs, Number(pulse?.idleMs) || 0)
  }

  observeSessionEvent.getLiveSummary = () => [...states.entries()].map(([session, state]) => ({
    session,
    turn: state.turn,
    provider: state.provider || '?',
    model: state.model || '?',
    userMessages: state.userMessages,
    liveStallPulses: state.liveStallPulses,
    maxLiveIdleMs: state.maxLiveIdleMs,
  }))

  return observeSessionEvent
}
