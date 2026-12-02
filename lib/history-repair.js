import { randomUUID } from 'node:crypto'
import { replayRepetition } from './replay-repetition.js'

const COMMAND = 'loop-repair'
const MAX_TURNS = 32
const MAX_REGION_TOKENS = 32768
const PREVIEW_TTL = 15 * 60_000
const PROVIDERS = new Set(['deepseek-account', 'deepseek-official'])
const ok = text => ({ kind: 'success', text })
const fail = text => ({ kind: 'error', text })

function routeOf(agent, selection = agent.model.current()) {
  const previous = agent.session.requestHeader()?.config
  if (agent.session.header?.origin === 'subagent' || !PROVIDERS.has(selection?.provider) || selection.model !== 'deepseek-flash' || previous?.provider !== selection.provider || previous?.model !== selection.model) return null
  return { provider: selection.provider, model: selection.model, effort: selection.reasoningEffort ?? '' }
}

function localBackend(agent, route) {
  const engine = agent.ctx.get('compaction')
  const config = engine?.config
  if (typeof engine?.compactRegion !== 'function' || !Array.isArray(config?.modelPolicies) || typeof config.summarizationProvider !== 'string' || typeof config.summarizationModel !== 'string') return null
  const policy = config.modelPolicies.find(row => row.provider === route.provider && row.model === route.model)
  const provider = policy?.summarizationProvider ?? config.summarizationProvider
  const model = policy?.summarizationModel ?? config.summarizationModel
  return ((!provider && !model) || (provider === route.provider && model === route.model)) ? engine : null
}

function fingerprint(session, route) {
  const surface = session.surface
  return JSON.stringify([surface.contentGeneration, surface.nodes.length, surface.nodes.at(-1), route.provider, route.model, route.effort])
}

function outranks(span, turns, newer, best) {
  if (!best || span.hits !== best.hits) return !best || span.hits > best.hits
  if (span.tokens !== best.tokens) return span.tokens < best.tokens
  if (turns !== best.turns) return turns < best.turns
  return newer < best.newer
}

export function analyzeHistoryRegions(session, meter, route, requested = 4) {
  if (!Number.isSafeInteger(requested) || requested < 1 || requested > MAX_TURNS) throw new RangeError('invalid turn limit')
  const nodes = meter.measure(session).nodes
  const surface = session.surface.nodes
  const messages = session.deriveMessages()
  if (surface.length !== nodes.length || nodes.some((node, index) => node.seq !== surface[index] || !Number.isSafeInteger(node.tokens) || node.tokens < 0) || nodes.filter(node => node.heuristicTokens > 0).length !== messages.length) return { valid: false, plan: null }

  const groups = []
  let group = null
  let position = 0
  let outstanding = 0
  let totalHits = 0
  let totalClock = 0
  for (const node of nodes) {
    const message = node.heuristicTokens > 0 ? messages[position++] : null
    if (message?.role === 'user' && message.source?.kind === 'user') {
      if (group && outstanding !== 0) group.safe = false
      group = { start: node.seq, end: node.seq, tokens: 0, items: 0, reasoningChars: 0, tools: 0, hits: 0, clock: 0, safe: outstanding === 0, pending: new Set() }
      groups.push(group)
    }
    if (message?.role === 'assistant') {
      const sameRoute = message.source?.provider === route.provider && message.source?.model === route.model
      for (const block of message.content) {
        if (block.type === 'tool-call') outstanding++
        if (sameRoute && block.type === 'reasoning') {
          const { hits, clock } = replayRepetition(block.text)
          totalHits += hits
          totalClock += clock
          if (group) { group.hits += hits; group.clock += clock }
        }
      }
    } else if (message?.role === 'tool') {
      outstanding--
      if (outstanding < 0) return { valid: false, plan: null }
    }
    if (!group) continue
    group.end = node.seq
    group.items++
    group.tokens += node.tokens
    if (!message || !['user', 'tool', 'assistant'].includes(message.role) || message.source?.kind === 'compact-checkpoint' || message.content.some(block => !['text', 'tool-call', 'reasoning'].includes(block.type))) {
      group.safe = false
      continue
    }
    if (message.role === 'assistant') {
      if (message.source?.provider !== route.provider || message.source?.model !== route.model || group.pending.size) group.safe = false
      for (const block of message.content) {
        if (block.type === 'reasoning') group.reasoningChars += block.text.length
        if (block.type === 'tool-call') {
          if (!block.id || group.pending.has(block.id)) group.safe = false
          group.pending.add(block.id)
        }
      }
    } else if (message.role === 'tool') {
      if (message.isError || !group.pending.delete(message.toolCallId)) group.safe = false
      group.tools++
    } else if (group.pending.size) group.safe = false
  }

  if (group && outstanding !== 0) group.safe = false
  let plan = null
  for (let start = 0; start < groups.length; start++) {
    if (!groups[start].hits) continue
    const span = { start: groups[start].start, tokens: 0, items: 0, reasoningChars: 0, tools: 0, hits: 0, clock: 0 }
    for (let end = start; end < groups.length && end - start < requested; end++) {
      const item = groups[end]
      if (!item.safe || item.pending.size || !item.reasoningChars || span.tokens + item.tokens > MAX_REGION_TOKENS) break
      for (const key of ['tokens', 'items', 'reasoningChars', 'tools', 'hits', 'clock']) span[key] += item[key]
      if (!item.hits) continue
      const turns = end - start + 1
      const newer = groups.length - end - 1
      if (outranks(span, turns, newer, plan)) {
        plan = { ...span, end: item.end, turns, newer, totalHits, totalClock }
      }
    }
  }
  return { valid: true, plan, totalHits, totalClock }
}

export function selectHistoryRegion(session, meter, route, requested) {
  return analyzeHistoryRegions(session, meter, route, requested).plan
}

function fraction(hits, total) {
  return total ? `${hits}/${total}（${(100 * hits / total).toFixed(1)}%）` : '0/0（没有此信号）'
}

export function registerHistoryRepair(root) {
  const status = { registered: false, command: `/${COMMAND}`, mode: 'human-only-once', selection: 'max-repeat-coverage-v2' }
  root.inject(['commands', 'tokenMeter'], ctx => {
    const states = new Map()
    const stop = new AbortController()
    const active = new Set()
    const note = (phase, text) => ({ phase, text })

    function handle({ agent, rawInput, signal }) {
      signal.throwIfAborted()
      const action = rawInput.trim()
      let state = states.get(agent.id)
      if (state && ['armed', 'preview'].includes(state.phase) && Date.now() >= state.expires) {
        state = note('expired', '预约或预览已过期，未执行整理。')
        states.set(agent.id, state)
      }
      if (action === 'status') return ok(state?.text ?? '未挂起整理。')
      if (state?.phase === 'running') return fail('原生整理已经开始；不会重复启动。')
      if (action === 'cancel') {
        states.delete(agent.id)
        return ok('预览或预约已取消。已完成的摘要不会撤销。')
      }
      if (agent.status !== 'idle' || agent.inbox.nextTurn.length || agent.inbox.nextStep.length) return fail('请在会话空闲、队列为空时预览或确认。')
      const route = routeOf(agent)
      if (!route || !localBackend(agent, route)) return fail('仅支持最近一次及当前均使用同一原生 DeepSeek Flash 路由、且摘要不转给别的模型的会话。')
      const stamp = fingerprint(agent.session, route)
      if (action.startsWith('apply')) {
        if (state?.phase !== 'preview' || action !== `apply ${state.ticket}`) return fail('请先输入 /loop-repair 预览，再输入预览给出的确认命令。')
        if (state.stamp !== stamp || Date.now() >= state.expires) {
          states.delete(agent.id)
          return fail('预览已失效，未整理；请重新预览。')
        }
        state.phase = 'armed'
        state.text = '已预约一次，仅在本会话下一条人工消息前整理所选旧区间。可用 /loop-repair cancel 撤回。'
        return ok(state.text)
      }
      if (action && !/^(?:[1-9]|[12][0-9]|3[0-2])$/u.test(action)) return fail('用法：/loop-repair [1–32]，或 status、cancel。')
      states.delete(agent.id)
      const { valid, plan, totalHits, totalClock } = analyzeHistoryRegions(agent.session, ctx.tokenMeter, route, Number(action || 4))
      if (!valid) return fail('无法对齐有效历史或工具配对不完整，未生成确认码。')
      if (!plan) {
        const detail = totalClock ? ` 对照字样覆盖 ${fraction(0, totalClock)}。` : ''
        return ok(`安全区间覆盖 ${fraction(0, totalHits)}。${totalHits ? '信号所在区间不符合安全或预算边界。' : '没有成串的短句重复。'}${detail} 未生成确认码，未改动。`)
      }
      const ticket = randomUUID().slice(0, 8)
      const text = [
        `仅预览。全段有效推理中，所选安全区间的重复短句覆盖 ${fraction(plan.hits, totalHits)}；区间外尚有 ${totalHits - plan.hits} 次。`,
        ...(totalClock ? [`单独对照：“时间=收尾”字样覆盖 ${fraction(plan.clock, totalClock)}。这是历史输入占比，不是复发率。`] : []),
        `${plan.turns} 个连续旧发言区间（seq ${plan.start} 至 ${plan.end}），${plan.items} 条消息、${plan.tools} 个已配对工具结果；其后 ${plan.newer} 个区间不动。选区约 ${plan.tokens} tokens，不含系统提示、工具定义及摘要输出。`,
        `确认后才经当前 Flash 发起有损摘要，消耗额度；不删原始日志，不截断输出。15 分钟内输入 /loop-repair apply ${ticket} 预约一次。`,
      ].join('\n')
      states.set(agent.id, { phase: 'preview', text, plan, stamp, ticket, expires: Date.now() + PREVIEW_TTL })
      return ok(text)
    }

    async function repair(payload, next) {
      const state = states.get(payload.agent.id)
      if (state?.phase !== 'armed') return next()
      const decision = await next()
      if (states.get(payload.agent.id) !== state || state.phase !== 'armed') return decision
      const { agent, signal, modelSelection } = payload
      try {
        const route = routeOf(agent, modelSelection)
        const engine = route && localBackend(agent, route)
        if (decision.kind !== 'enter' || payload.step !== 1 || !decision.messages.some(message => message.source?.kind === 'user') || signal.aborted || stop.signal.aborted || Date.now() >= state.expires || !engine || state.stamp !== fingerprint(agent.session, route)) {
          states.set(agent.id, note('expired', '预约失效：轮次、路由或历史已变，未执行本次整理。'))
          return decision
        }
        state.phase = 'running'
        state.text = '正在整理已确认的旧区间。'
        const operation = engine.compactRegion(state.plan.start, state.plan.end, agent, AbortSignal.any([signal, stop.signal]))
        active.add(operation)
        let result
        try { result = await operation } finally { active.delete(operation) }
        states.set(agent.id, note('done', `已整理 ${result.shadowedSeqs.length} 条旧消息，摘要事件 ${result.summarySeq}。未重跑工具。`))
      } catch {
        states.set(agent.id, note('failed', '整理未成功完成，不自动重试。请在会话轨迹核对压缩状态。'))
      }
      return decision
    }

    ctx.on('agent/pre-step', repair, { prepend: true })
    ctx.on('agent/disposed', ({ agent }) => states.delete(agent.id))
    ctx.commands.register({
      name: COMMAND,
      description: '只在本人确认后整理本会话已结束的推理历史，不截断输出',
      input: { hint: '[1–32 | apply 确认码 | status | cancel]' },
      recordInput: false,
      handler: handle,
    })
    status.registered = true
    ctx.effect(() => async () => {
      status.registered = false
      stop.abort()
      await Promise.allSettled(active)
      states.clear()
    }, 'reply-quality: release one-shot history requests')
  })
  return status
}
