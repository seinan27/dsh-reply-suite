import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

import { collide, renderCollision } from './match.js'
import {
  DATA_DIR,
  ROOT,
  WORDLIST_FILE,
  appendCollision,
  clearLedger,
  pageOf,
  readDailyHistory,
  readLedger,
  readWordlist,
  stampEntry,
  statsForDay,
  todayKey,
  todaySummary,
  writeDaily,
  writeWordlist,
} from './yubagu-store.js'
import { loadSchemastery } from './hostmods.js'

export const name = 'reply-suite-yubagu'

const LOG_FILE = join(DATA_DIR, 'yubagu.log')
const CONFIG_FILE = join(DATA_DIR, 'config.json')
const LEDGER_PAGE_SIZE = 10

const z = await loadSchemastery()
export const Config = z
  ? z.object({
      enabled: z.boolean().default(true),
      context: z.boolean().default(false),
      judge: z.boolean().default(false),
      judgeProvider: z.string().default(''),
      judgeModel: z.string().default(''),
      trackSkipped: z.boolean().default(false),
      outboundTools: z.string().default(''),
      reminder: z.string().default(''),
      order: z.number().default(9250),
    })
  : undefined

function logLine(message) {
  try {
    mkdirSync(DATA_DIR, { recursive: true })
    const lines = existsSync(LOG_FILE) ? readFileSync(LOG_FILE, 'utf8').split('\n').filter(Boolean) : []
    lines.push(`${new Date().toISOString()} ${message}`)
    writeFileSync(LOG_FILE, `${lines.slice(-400).join('\n')}\n`, 'utf8')
  } catch {}
}

function readConfigFile() {
  try {
    const raw = JSON.parse(readFileSync(CONFIG_FILE, 'utf8'))
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  } catch {
    return {}
  }
}

function sendJson(res, code, value) {
  res.statusCode = code
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(value))
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
      if (raw.length > 1_000_000) req.destroy()
    })
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}) } catch { resolve({}) }
    })
    req.on('error', () => resolve({}))
  })
}

export function apply(root, config = {}) {
  let enabled = (readConfigFile().enabled ?? config?.enabled) !== false
  const status = () => ({ enabled, context: false, judge: false, trackSkipped: false, mode: 'manual-only' })

  root.inject(['webServer'], (ctx) => {
    const server = ctx.webServer || (typeof ctx.get === 'function' ? ctx.get('webServer') : undefined)
    if (!server || typeof server.register !== 'function') return

    const handler = async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1')
      const path = url.pathname.replace(/^\/api\/yubagu/u, '') || '/'

      if (req.method === 'GET' && (path === '/' || path === '/status')) {
        const list = readWordlist()
        const ledger = readLedger()
        const entries = pageOf(ledger.entries, { page: 1, size: LEDGER_PAGE_SIZE })
        const skipped = pageOf(ledger.skipped, { page: 1, size: LEDGER_PAGE_SIZE })
        return sendJson(res, 200, {
          ok: true,
          ...status(),
          root: list.root || '',
          rootHint: list.rootHint || '',
          counts: {
            hard: (list.entries || []).filter((entry) => entry.tier === 'hard').length,
            soft: (list.entries || []).filter((entry) => entry.tier === 'soft').length,
            shape: (list.entries || []).filter((entry) => entry.tier === 'shape').length,
          },
          daily: todayKey(),
          dailyText: todaySummary(),
          stats: statsForDay(),
          ledger: entries.rows,
          ledgerPage: entries.page,
          ledgerPages: entries.pages,
          ledgerTotal: entries.total,
          skipped: skipped.rows,
          skippedPage: skipped.page,
          skippedPages: skipped.pages,
          skippedTotal: skipped.total,
          pageSize: LEDGER_PAGE_SIZE,
          files: { wordlist: WORDLIST_FILE, data: DATA_DIR, root: ROOT },
        })
      }

      if (req.method === 'GET' && path === '/ledger') {
        const ledger = readLedger()
        const kind = url.searchParams.get('kind') === 'skipped' ? 'skipped' : 'entries'
        const page = Number(url.searchParams.get('page')) || 1
        const size = Number(url.searchParams.get('size')) || LEDGER_PAGE_SIZE
        return sendJson(res, 200, { ok: true, ...pageOf(ledger[kind], { page, size }) })
      }

      if (req.method === 'GET' && path === '/stats') {
        const day = url.searchParams.get('day') || todayKey()
        return sendJson(res, 200, { ok: true, ...statsForDay(day) })
      }

      if (req.method === 'POST' && path === '/config') {
        const body = await readBody(req)
        if (typeof body?.enabled === 'boolean' && body.enabled !== enabled) {
          const saved = { ...readConfigFile(), enabled: body.enabled }
          mkdirSync(DATA_DIR, { recursive: true })
          writeFileSync(CONFIG_FILE, `${JSON.stringify(saved, null, 2)}\n`, 'utf8')
          enabled = body.enabled
          logLine(`CONFIG enabled=${enabled}`)
        }
        return sendJson(res, 200, { ok: true, ...status(), saved: { enabled } })
      }

      if (req.method === 'GET' && path === '/wordlist') {
        return sendJson(res, 200, { ok: true, list: readWordlist() })
      }

      if (req.method === 'POST' && path === '/wordlist') {
        const body = await readBody(req)
        if (body?.entry) {
          const list = readWordlist()
          const entry = body.entry
          if (!entry.text) return sendJson(res, 200, { ok: false, error: '这条没有 text' })
          const id = entry.id || `w${Date.now().toString(36)}`
          list.entries = (list.entries || []).filter((existing) => existing.id !== id)
          list.entries.push({ ...entry, id })
          writeWordlist(list)
          return sendJson(res, 200, { ok: true, id })
        }
        if (body?.del) {
          const list = readWordlist()
          list.entries = (list.entries || []).filter((entry) => entry.id !== body.del)
          writeWordlist(list)
          return sendJson(res, 200, { ok: true })
        }
        if (body?.root !== undefined || body?.rootHint !== undefined) {
          const list = readWordlist()
          if (body.root !== undefined) list.root = String(body.root)
          if (body.rootHint !== undefined) list.rootHint = String(body.rootHint)
          writeWordlist(list)
          return sendJson(res, 200, { ok: true })
        }
        return sendJson(res, 200, { ok: false, error: '没说要改什么' })
      }

      if (req.method === 'POST' && path === '/daily') {
        const body = await readBody(req)
        const saved = writeDaily(body?.text ?? '')
        return sendJson(res, 200, { ok: true, day: todayKey(), text: saved.text })
      }

      if (req.method === 'GET' && path === '/daily') {
        return sendJson(res, 200, { ok: true, history: readDailyHistory() })
      }

      if (req.method === 'POST' && path === '/collide') {
        if (!enabled) return sendJson(res, 200, { ok: false, error: '手查已关闭' })
        const body = await readBody(req)
        const text = String(body?.text ?? '')
        if (!text.trim()) return sendJson(res, 200, { ok: false, error: '没有文字' })
        const list = readWordlist()
        const result = collide(text, list)
        appendCollision(result, { source: 'panel', textChars: text.length })
        logLine(`COLLIDE ${result.verdict} hard=${result.hard.length} soft=${result.soft.length} shape=${result.shape.length} len=${text.length}`)
        return sendJson(res, 200, {
          ok: true,
          verdict: result.verdict,
          report: renderCollision(result, list),
          hits: { hard: result.hard, soft: result.soft, shape: result.shape },
        })
      }

      if (req.method === 'POST' && path === '/mark') {
        const body = await readBody(req)
        const entry = stampEntry(String(body?.at ?? ''), body?.mark === 'yes' ? 'yes' : 'no', body?.note ?? '')
        return sendJson(res, 200, entry ? { ok: true } : { ok: false, error: '没找到这条账' })
      }

      if (req.method === 'POST' && path === '/clear') {
        clearLedger()
        logLine('LEDGER cleared')
        return sendJson(res, 200, { ok: true })
      }

      return sendJson(res, 404, { ok: false, error: `unknown ${req.method} ${path}` })
    }

    ctx.effect(
      () => server.register({
        kind: 'prefix',
        path: '/api/yubagu',
        handler: (req, res) => Promise.resolve(handler(req, res)).catch((error) => {
          try { sendJson(res, 500, { ok: false, error: error?.message ?? String(error) }) } catch {}
        }),
      }),
      'dsh-yubagu: manual panel',
    )
  })
}
