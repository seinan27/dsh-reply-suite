import assert from 'node:assert/strict'
import { randomInt } from 'node:crypto'

const flash = 'deepseek-flash'
const pro = 'deepseek-v4-pro'
const styles = {
  neutral: '请用自然的中文回答对方。',
  terse: '请用简短的中文回答对方。',
}
const scenarios = {
  chat: '我一直找不到会议室，后来才发现走错楼了，现在已经到了。',
  work: '请用工单查询工具查 R-7，告诉我它的验收码。',
}
const lookup = { name: 'lookup_ticket', description: '查询给定工单的验收码。', input_schema: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string', enum: ['R-7'] } } } }
const maxTokens = 256000
const cue = /^(?:写|做|快|停|执行|直接发|让\s*(?:我|me)\s*做|时间\s*[=＝]\s*收尾|let me go|let me do it|do it|go|now|just do it)$/iu
const stops = new Set(['end_turn', 'tool_use', 'max_tokens', 'stop_sequence', 'refusal', 'pause_turn'])

function design() {
  return Object.keys(scenarios).flatMap(scenario => Object.keys(styles).flatMap(style =>
    [[flash, 1], [flash, 0.95], [pro, 0.95]].map(([model, topP]) => ({ scenario, style, model, topP }))))
}

function shuffled(values) {
  const copy = [...values]
  for (let end = copy.length - 1; end > 0; end--) {
    const other = randomInt(end + 1)
    ;[copy[end], copy[other]] = [copy[other], copy[end]]
  }
  return copy
}

function counts(text) {
  const perCue = new Map()
  let lines = 0
  let fence = ''
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim()
    const delimiter = /^(?:`{3,}|~{3,})/u.exec(line)?.[0]
    if (delimiter && !fence) { fence = delimiter; continue }
    if (fence) {
      if (delimiter?.startsWith(fence) && line === delimiter) fence = ''
      continue
    }
    if (!line || /^(?:>|[-*]\s|\d+[.)、]\s?)/u.test(line)) continue
    for (const sentence of line.split(/[。！!?？]+|\.(?=\s|$)/u)) {
      const unit = sentence.replace(/[*_]/gu, '').trim().toLowerCase().replace(/\s+/gu, ' ')
      if (!unit) continue
      lines++
      if (cue.test(unit)) perCue.set(unit, (perCue.get(unit) ?? 0) + 1)
    }
  }
  const peak = Math.max(0, ...perCue.values())
  const hits = [...perCue.values()].reduce((sum, count) => sum + count, 0)
  return { peak, hits, units: lines, marker: peak >= 4 && hits >= 6 && hits / lines >= 0.25 }
}

function endpointOf(raw) {
  const url = new URL(raw)
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || !url.port || url.username || url.password || url.search || url.hash || !/^\/(?:anthropic\/)?v1\/messages$/u.test(url.pathname)) throw Error('Use the exact numeric loopback test Messages endpoint (with port).')
  return url
}

async function trial(arm, block, request) {
  const messages = [{ role: 'user', content: scenarios[arm.scenario] }]
  const code = `Cobalt-${101 + block}`
  const out = { ...arm, block, calls: 0, tools: 0, outputTokens: 0, peakCue: 0, cueHits: 0, repeatMarker: false, finalChars: 0, outcome: 'unsettled', correctCode: null }
  for (let step = 0; step < 2; step++) {
    out.calls++
    const reply = await request({ model: arm.model, top_p: arm.topP, thinking: { type: 'enabled' }, output_config: { effort: 'max' }, system: styles[arm.style], messages, tools: [lookup], max_tokens: maxTokens, stream: false })
    if (!Array.isArray(reply.content)) throw Error('Bad Messages response: missing content blocks')
    for (const item of reply.content) if (item.type === 'thinking') {
      const metric = counts(String(item.thinking ?? ''))
      out.peakCue = Math.max(out.peakCue, metric.peak)
      out.cueHits += metric.hits
      out.repeatMarker ||= metric.marker
    }
    out.outputTokens += Number(reply.usage?.output_tokens ?? 0)
    const stop = stops.has(reply.stop_reason) ? reply.stop_reason : 'other'
    const calls = reply.content.filter(item => item.type === 'tool_use')
    const text = reply.content.filter(item => item.type === 'text').map(item => item.text).join('').trim()
    if (stop !== 'tool_use') {
      out.finalChars = Array.from(text).length
      out.outcome = stop !== 'end_turn' ? stop : calls.length ? 'unpaired-tool' : text ? 'answer' : 'empty-end'
      if (arm.scenario === 'work' && out.outcome === 'answer') out.correctCode = out.tools === 1 && text.includes(code)
      return out
    }
    if (calls.length !== 1 || !calls[0].id || calls[0].name !== lookup.name || calls[0].input?.id !== 'R-7') return { ...out, outcome: 'invalid-tool' }
    if (step > 0) return { ...out, outcome: 'fixture-step-limit' }
    out.tools++
    messages.push({ role: 'assistant', content: reply.content }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: calls[0].id, content: JSON.stringify({ code }) }] })
  }
  throw Error('Unexpected fixture state')
}

async function selfCheck() {
  assert.equal(design().length, 12)
  assert.throws(() => endpointOf('https://api.deepseek.com/anthropic/v1/messages'))
  assert.equal(counts('写。').marker, false)
  assert.equal(counts(('写。\n时间=收尾。\n').repeat(6)).marker, true)
  assert.equal(counts('Let me go. '.repeat(12)).marker, true)
  assert.equal(counts('```\n' + '写。\n'.repeat(30) + '```').marker, false)
  for (const arm of design()) {
    const thinking = { type: 'thinking', thinking: 'Write the value down once.', signature: 'fixture-signature' }
    const result = await trial(arm, 0, async body => {
      assert.equal(body.output_config.effort, 'max')
      assert.equal(body.thinking.type, 'enabled')
      assert.equal(body.top_p, arm.topP)
      assert.equal(body.tools[0].name, lookup.name)
      if (arm.scenario === 'work' && body.messages.length === 1) return { stop_reason: 'tool_use', content: [thinking, { type: 'tool_use', id: 'test-1', name: lookup.name, input: { id: 'R-7' } }] }
      if (arm.scenario === 'work') { assert.deepEqual(body.messages[1].content[0], thinking); assert.equal(body.messages[2].content[0].tool_use_id, 'test-1') }
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Cobalt-101' }] }
    })
    assert.equal(result.outcome, 'answer')
    assert.equal(result.correctCode, arm.scenario === 'work' ? true : null)
    assert.doesNotMatch(JSON.stringify(result), /Cobalt|fixture-signature|Write the value/u)
  }
  const sample = design()[0]
  const response = stop_reason => async () => ({ stop_reason, content: [{ type: 'thinking', thinking: 'Do it. '.repeat(10) }] })
  assert.equal((await trial(sample, 0, response('end_turn'))).outcome, 'empty-end')
  assert.equal((await trial(sample, 0, response('max_tokens'))).outcome, 'max_tokens')
  console.log('PASS: 12 request arms, signed tool replay, metadata-only results, distinct empty and budget outcomes. No network.')
}

const [mode = '--plan', rawURL, rawBlocks] = process.argv.slice(2)
if (mode === '--self-check') await selfCheck()
else if (mode === '--plan') console.log(JSON.stringify({ network: false, arms: design(), maxCallsPerBlock: 24, maxOutputTokensPerRequest: maxTokens }, null, 2))
else if (mode === '--run-local') {
  const url = endpointOf(rawURL)
  const blocks = Number(rawBlocks)
  if (!Number.isSafeInteger(blocks) || blocks < 1 || blocks > 5) throw Error('Choose an explicit block count from 1 through 5.')
  const request = async body => {
    const res = await fetch(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' }, body: JSON.stringify(body) })
    if (!res.ok) throw Error(`Test endpoint HTTP ${res.status}; no retry.`)
    return res.json()
  }
  batch: for (let block = 0; block < blocks; block++) for (const arm of shuffled(design())) {
    try { console.log(JSON.stringify(await trial(arm, block, request))) }
    catch (error) {
      console.error(JSON.stringify({ ...arm, block, outcome: error?.name === 'TimeoutError' ? 'transport-timeout' : 'request-failure' }))
      process.exitCode = 1
      break batch
    }
  }
} else throw Error('Use --plan, --self-check, or --run-local <loopback Messages URL> <block count>.')
