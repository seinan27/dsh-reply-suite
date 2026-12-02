import { createEmptyTurnObserver } from './checks/empty.js'
import { observeLiveStream } from './checks/stall.js'
import { getSummary, logPath, readRecent } from './store.js'
import { registerHistoryRepair } from './history-repair.js'

export const name = 'dsh-reply-quality'

function sendJson(res, status, value) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(value))
}

export function apply(root) {
  const observe = createEmptyTurnObserver()
  const historyRepair = registerHistoryRepair(root)

  root.effect(() => {
    const off = root.on('llm/stream', (options, next) => {
      const upstream = next()
      const sessionId = String(options?.sessionId ?? '')
      if (!sessionId || options?.purpose) return upstream
      const route = { provider: options?.provider, model: options?.model }
      return observeLiveStream(upstream, (pulse) => observe.noteLiveStall(sessionId, route, pulse))
    })
    return () => {
      try { off() } catch {}
    }
  }, 'dsh-reply-quality: live stall observer')

  root.inject(['sessions'], (ctx) => {
    const off = ctx.on('session/event', (session, event) => {
      try {
        observe(session, event)
      } catch {
        // Observation must never affect the conversation.
      }
    })
    ctx.effect(() => () => {
      try { off() } catch {}
    }, 'dsh-reply-quality: turn observer')
  })

  root.inject(['webServer'], (ctx) => {
    const server = ctx.webServer || (typeof ctx.get === 'function' ? ctx.get('webServer') : undefined)
    if (!server || typeof server.register !== 'function') return

    const handler = async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1')
      const path = url.pathname.replace(/^\/api\/reply-quality/u, '') || '/'
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
      if (path === '/' || path === '/status') {
        const result = getSummary(url.searchParams.get('limit'))
        if (result.storage.snapshot === 'unavailable') return sendJson(res, 503, { ok: false, error: 'log-unavailable', ...result })
        return sendJson(res, 200, { ok: true, logPath, ...result, live: observe.getLiveSummary(), historyRepair })
      }
      if (path === '/recent') {
        const result = readRecent(url.searchParams.get('limit'))
        if (result.rows === null) return sendJson(res, 503, { ok: false, error: 'log-unavailable', storage: result.storage })
        return sendJson(res, 200, { ok: true, ...result })
      }
      return sendJson(res, 404, { ok: false, error: 'not-found' })
    }

    ctx.effect(
      () => server.register({
        kind: 'prefix',
        path: '/api/reply-quality',
        handler: (req, res) => Promise.resolve(handler(req, res)).catch(() => {
          try { sendJson(res, 500, { ok: false, error: 'observer-api-error' }) } catch {}
        }),
      }),
      'dsh-reply-quality: status API',
    )
  })
}
