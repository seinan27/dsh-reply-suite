window.__ModuleLoader__.load({
  id: '@local/dsh-reply-suite',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement


    function Metric(props) {
      return h('div', {
        style: {
          minWidth: '130px',
          padding: '12px 14px',
          border: '1px solid var(--dsw-alias-border-l1)',
          borderRadius: '10px',
        },
      },
        h('div', { style: { opacity: 0.68, fontSize: '12px' } }, props.label),
        h('div', { style: { fontSize: '22px', fontWeight: 650, marginTop: '4px' } }, String(props.value)))
    }

    function Panel() {
      const [data, setData] = React.useState(null)
      const [storage, setStorage] = React.useState(null)
      const [error, setError] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const request = React.useRef(null)

      const load = React.useCallback(async () => {
        if (request.current) return
        const controller = new AbortController()
        request.current = controller
        setBusy(true)
        setError('')
        try {
          const response = await fetch('/api/reply-quality/status?limit=30', { credentials: 'same-origin', signal: controller.signal })
          const status = await response.json()
          if (!controller.signal.aborted && status.storage) setStorage(status.storage)
          if (!response.ok) throw new Error(status.error === 'log-unavailable' ? '本地日志不可读，不是零记录' : 'HTTP ' + response.status)
          if (status.summaryVersion !== 2) throw new Error('宿主与面板版本不一致，请重载回复质量插件')
          if (!controller.signal.aborted) setData(status)
        } catch (e) {
          if (!controller.signal.aborted) setError('读取回复质量记录失败：' + String(e?.message || e))
        } finally {
          if (request.current === controller) { request.current = null; if (!controller.signal.aborted) setBusy(false) }
        }
      }, [])

      React.useEffect(() => {
        load()
        const timer = setInterval(load, 15000)
        return () => { clearInterval(timer); request.current?.abort(); request.current = null }
      }, [load])

      const rows = data?.recent ?? []
      const ratio = (count, assessed) => assessed ? `${count}/${assessed}` : '—'
      const endLabel = reason => ({ completed: '完成', aborted: '中止', error: '错误', 'max-tokens': '达到上限', interrupted: '中断', blocked: '受阻', forked: '分叉' })[reason] || '结束原因未知'

      const issueName = (issue) => ({
        'empty-final-text': '整轮完成但正文为空',
        'max-tokens-no-final-text': '达到上限且没有正文',
        'error-no-final-text': '失败且没有正文',
        'aborted-no-final-text': '中断且没有正文',
        'turn-ended-no-final-text': '结束时没有正文',
      })[issue] || '无最终正文（原因未知）'

      const outcomeName = (row) => {
        const labels = [row.issue ? issueName(row.issue) : `${endLabel(row.endReason)} · 有最终正文`]
        if (row.readerFeedback) {
          const feedback = row.readerFeedback
          labels.push(`读者 ${feedback.points > 0 ? '+1' : '−1'}` + (feedback.adjustedScore == null ? '' : `，聊天参考 ${feedback.baseScore} → ${feedback.adjustedScore}`))
        }
        if (row.schemaVersion !== 2) return labels.concat('旧版流指标不可重算').join(' · ')
        const reasoningOnly = Number(row.stall?.reasoningOnlyAttempts || 0)
        const repeated = Number(row.stall?.repeatedReasoningAttempts || 0)
        const pauses = Number(row.stall?.liveStallPulses || 0)
        if (reasoningOnly) labels.push(`只产推理即正常停止 ${reasoningOnly} 个调用`)
        if (repeated) labels.push(`推理重复 ${repeated} 个调用`)
        if (pauses) labels.push(`长停顿采样 ${pauses} 次`)
        const categories = row.scores?.humanity?.template?.categories ?? 0
        if (categories) labels.push(`模板表达 ${categories} 类`)
        if (row.scoreCoverage === 'over-limit') labels.push('正文过长，未评语风')
        return labels.join(' · ')
      }

      const status = data ? [
        h(Metric, { key: 'observed', label: '留存轮次', value: data.retainedTurns }),
        h(Metric, { key: 'empty', label: '完成但空答（轮）', value: data.completedEmptyTurns }),
        h(Metric, { key: 'other-empty', label: '其他结束且无正文（轮）', value: data.otherNoFinalTurns }),
        h(Metric, { key: 'repeat', label: '推理有重复 / 可测轮', value: ratio(data.signals.repeatedTurns, data.signals.assessedTurns) }),
        h(Metric, { key: 'templates', label: '有模板表达 / 可测正文', value: ratio(data.templates.markedTurns, data.templates.assessedTurns) }),
        h(Metric, { key: 'feedback', label: '明确反馈（正 / 负）', value: data.readers?.ratedTurns ? `${data.readers.positive} / ${data.readers.negative}` : '—' }),
      ] : null

      const entries = rows.length
        ? rows.map((row, i) => h('div', {
            key: String(row.session) + ':' + String(row.turn) + ':' + i,
            style: {
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 145px), 1fr))',
              gap: '10px',
              padding: '9px 0',
              borderBottom: '1px solid var(--dsw-alias-border-l1)',
              fontSize: '12px',
            },
          },
            h('span', { style: { opacity: 0.72 } }, new Date(row.at).toLocaleString()),
            h('span', null, outcomeName(row)),
            h('span', { style: { overflowWrap: 'anywhere', opacity: 0.72 } },
              String(row.provider || '?') + '/' + String(row.model || '?') + ' · ' +
              String(row.finalAssistantChars) + ' 字 · turn ' + String(row.turn))))
        : h('div', { style: { padding: '12px 0', opacity: 0.65, fontSize: '12px' } }, !data ? (error ? '尚未取得数据。' : '正在读取记录…') : '暂无已留存的轮次。')

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '900px' } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } },
          h('h2', { style: { margin: 0, flex: 1 } }, '回复质量'),
          h('button', { onClick: load, disabled: busy }, busy ? '刷新中…' : '刷新')),
        h('div', { style: { opacity: 0.72, fontSize: '12px', lineHeight: '1.6' } },
          '重复、停顿和字面模板都是线索，不等于空答或质量差。体裁未知不打拟人总分；观察器不截流、不重写。'),
        data ? h('div', { style: { opacity: 0.72, fontSize: '12px' } }, `流可测 ${data.signals.assessedTurns} 轮；旧口径 ${data.signals.legacyTurns} 轮，其他未测 ${data.signals.unassessedTurns} 轮。— 表示没有可测样本。`) : null,
        error ? h('div', { role: 'alert', style: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' } }, error + (data ? '（下方是上次读取的快照。）' : '')) : null,
        storage && (storage.invalidRows > 0 || storage.lastFailure || storage.snapshot === 'unavailable' || storage.rotation === 'deferred-bad-rows') ? h('div', { role: 'status', style: { color: 'var(--dsw-alias-state-warn-primary)', fontSize: '12px' } },
          `日志健康：${storage.snapshot === 'unavailable' ? '不可读取' : storage.invalidRows ? `只统计可读行，坏行 ${storage.invalidRows} 条` : '当前可读'}。本次启用以来：读取失败 ${storage.failures.read}、追加失败 ${storage.failures.append}、轮转失败 ${storage.failures.rotate}、清理失败 ${storage.failures.cleanup}。`,
          storage.rotation === 'deferred-bad-rows' ? '原始坏行保留，轮转暂缓。' : '', storage.lastFailure ? ` 最近：${storage.lastFailure.operation} / ${storage.lastFailure.code}。` : '') : null,
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } }, status),
        h('div', null,
          h('h3', { style: { margin: '4px 0 8px' } }, '当前轮次'),
          (data?.live || []).length
            ? data.live.map((item) => h('div', {
                key: item.session + ':' + item.turn,
                style: { display: 'flex', gap: '12px', padding: '8px 0', borderTop: '1px solid var(--dsw-alias-border-l1)', fontSize: '12px' },
              },
                h('span', { style: { flex: 1, overflowWrap: 'anywhere' } }, item.provider + '/' + item.model + ' · turn ' + item.turn),
                h('span', null, item.liveStallPulses ? `长停顿采样 ${item.liveStallPulses} 次` : '暂未观察到长停顿')))
            : h('div', { style: { padding: '8px 0', opacity: 0.65, fontSize: '12px' } }, '当前没有正在记录的轮次。')),
        h('div', null,
          h('h3', { style: { margin: '4px 0 8px' } }, '按模型汇总'),
          data?.byModel?.length ? h('div', { style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', textAlign: 'left', fontSize: '12px', borderSpacing: '8px' } },
            h('thead', null, h('tr', null, ...['渠道 / 模型','总轮次','完成空答','仅推理停止 / 可测轮','推理重复 / 可测轮','长停顿 / 可测轮'].map(label => h('th', { key: label, scope: 'col' }, label)))),
            h('tbody', null, ...data.byModel.map(item => h('tr', { key: JSON.stringify([item.provider, item.model]) },
              h('td', { style: { overflowWrap: 'anywhere' } }, item.provider + '/' + item.model), h('td', null, item.turns), h('td', null, item.completedEmptyTurns),
              ...['reasoningOnlyTurns','repeatedTurns','idleTurns'].map(key => h('td', { key }, ratio(item.signals[key], item.signals.assessedTurns))))))))
          : h('div', { style: { opacity: 0.65, fontSize: '12px' } }, '还没有按模型汇总的数据。')),
        h('div', null,
          h('h3', { style: { margin: '4px 0 8px' } }, '最近轮次'),
          h('div', { style: { borderTop: '1px solid var(--dsw-alias-border-l1)' } }, entries)),
        h('div', { style: { opacity: 0.58, fontSize: '11px', overflowWrap: 'anywhere' } },
          data?.logPath || '日志路径将在插件启动后显示'))
    }


    const API = '/api/yubagu'

    const asJson = async (res) => {
      if (res.ok) return res.json()
      throw new Error('HTTP ' + res.status)
    }
    const jget = async (p) => asJson(await fetch(API + p, { credentials: 'same-origin' }))
    const jpost = async (p, body) => asJson(await fetch(API + p, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    }))

    const TIERS = [
      { id: 'hard', label: '硬撞', note: '字面稀有，撞上大概率就不对' },
      { id: 'soft', label: '疑似', note: '太短，容易误伤，只记嫌疑' },
      { id: 'shape', label: '形状', note: '机器只粗筛锚点，判的人是你' },
    ]

    const SAMPLE = '这个我记下了。你说的我都收下了，你放心，我一直在。'

    const CSS = `
[data-yb-page]{display:flex;flex-direction:column;gap:18px;padding:2px 2px 8px;max-width:720px;}
[data-yb-sec]{display:flex;flex-direction:column;gap:8px;}
[data-yb-h]{font-size:11px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-label-tertiary,#9aa0a6);}
[data-yb-row]{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}
[data-yb-grow]{flex:1;min-width:0;}
[data-yb-note]{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,#9aa0a6);}
[data-yb-note][data-warn]{color:#d97706;}
[data-yb-note][data-bad]{color:#dc2626;}
[data-yb-sw]{flex:none;width:38px;height:22px;border-radius:11px;border:0;cursor:pointer;position:relative;
  background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.35));transition:background .15s;padding:0;}
[data-yb-sw][data-on]{background:#3b82f6;}
[data-yb-sw]::after{content:'';position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:8px;
  background:#fff;transition:transform .15s;}
[data-yb-sw][data-on]::after{transform:translateX(16px);}
[data-yb-btn]{padding:6px 12px;border-radius:8px;cursor:pointer;font:inherit;font-size:12px;
  border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.28));
  background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));color:inherit;}
[data-yb-btn][disabled]{opacity:.5;cursor:default;}
[data-yb-in],[data-yb-ta],[data-yb-sel]{width:100%;box-sizing:border-box;padding:8px 11px;border-radius:9px;
  font:inherit;font-size:13px;line-height:20px;color:inherit;
  border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.28));
  background:var(--dsw-alias-bg-base,transparent);}
[data-yb-ta]{resize:vertical;min-height:70px;}
[data-yb-sel]{width:auto;padding:5px 8px;font-size:12px;}
[data-yb-out]{padding:12px 14px;border-radius:10px;font-size:13px;line-height:22px;white-space:pre-wrap;
  background:var(--dsw-alias-bg-hover,rgba(128,128,128,.10));}
[data-yb-meta]{font-size:11px;color:var(--dsw-alias-label-tertiary,#9aa0a6);}
[data-yb-card]{padding:12px 14px;border-radius:12px;display:flex;flex-direction:column;gap:10px;
  border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.22));}
[data-yb-card][data-off]{opacity:.62;}
[data-yb-chip]{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:999px;font-size:12px;
  border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.28));}
[data-yb-chip] b{font-weight:600;}
[data-yb-chip][data-t=hard]{border-color:#fca5a5;background:rgba(220,38,38,.08);}
[data-yb-chip][data-t=soft]{border-color:#fcd34d;background:rgba(217,119,6,.10);}
[data-yb-chip][data-t=shape]{border-color:#93c5fd;background:rgba(59,130,246,.10);}
[data-yb-chip] > button[data-del]{border:0;background:transparent;color:inherit;cursor:pointer;opacity:.55;font-size:13px;padding:0 0 0 2px;}
[data-yb-chip] > button[data-del]:hover{opacity:1;}
[data-yb-chip] > button[data-open]{border:0;background:transparent;color:inherit;cursor:pointer;font:inherit;padding:0;}
[data-yb-chips]{display:flex;flex-wrap:wrap;gap:6px;}
[data-yb-shape-body]{flex-basis:100%;font-size:11px;line-height:17px;padding-top:6px;margin-top:4px;opacity:.82;
  border-top:1px dashed var(--dsw-alias-border-default,rgba(128,128,128,.28));}
[data-yb-stats]{display:flex;gap:20px;flex-wrap:wrap;}
[data-yb-stat]{display:flex;flex-direction:column;gap:1px;}
[data-yb-stat] b{font-size:22px;font-weight:600;line-height:26px;font-variant-numeric:tabular-nums;}
[data-yb-stat] span{font-size:11px;color:var(--dsw-alias-label-tertiary,#9aa0a6);}
[data-yb-list]{display:flex;flex-direction:column;gap:5px;max-height:240px;overflow-y:auto;overscroll-behavior:contain;}
[data-yb-pager]{display:flex;align-items:center;gap:8px;font-size:11px;color:var(--dsw-alias-label-tertiary,#9aa0a6);}
[data-yb-pager] button{padding:2px 8px;border-radius:6px;cursor:pointer;font:inherit;font-size:11px;
  border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.28));
  background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));color:inherit;}
[data-yb-pager] button[disabled]{opacity:.4;cursor:default;}
[data-yb-line]{display:flex;gap:8px;align-items:baseline;font-size:12px;line-height:18px;}
[data-yb-time]{flex:none;color:var(--dsw-alias-label-tertiary,#9aa0a6);font-variant-numeric:tabular-nums;}
[data-yb-tag]{flex:none;font-size:11px;padding:0 6px;border-radius:5px;background:rgba(128,128,128,.16);}
[data-yb-tag][data-v=hard]{background:rgba(220,38,38,.18);color:#b91c1c;}
[data-yb-tag][data-v=soft]{background:rgba(217,119,6,.18);color:#b45309;}
[data-yb-tag][data-v=ok]{background:rgba(22,163,74,.16);color:#15803d;}
[data-yb-txt]{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
`

    const fmtTime = (iso) => {
      try {
        const d = new Date(iso)
        const p = (n) => String(n).padStart(2, '0')
        return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
      } catch {
        return String(iso || '')
      }
    }

    function YubaguPanel() {
      const [st, setSt] = React.useState(null)
      const [list, setList] = React.useState(null)
      const [draftRoot, setDraftRoot] = React.useState(null)
      const [draftRootHint, setDraftRootHint] = React.useState(null)
      const [draftDaily, setDraftDaily] = React.useState(null)
      const [newText, setNewText] = React.useState('')
      const [newTier, setNewTier] = React.useState('hard')
      const [text, setText] = React.useState(SAMPLE)
      const [out, setOut] = React.useState(null)
      const [busy, setBusy] = React.useState('')
      const [msg, setMsg] = React.useState('')
      const [bad, setBad] = React.useState(false)
      /** 形状那几条：点一下展开看 test / ask / anchors */
      const [openShape, setOpenShape] = React.useState({})
      /** 账和跳过都翻页：第 1 页永远是最新的，往后翻是更老的。 */
      const [pageE, setPageE] = React.useState({ rows: [], page: 1, pages: 1, total: 0 })
      const [pageS, setPageS] = React.useState({ rows: [], page: 1, pages: 1, total: 0 })

      const alive = React.useRef(true)
      React.useEffect(() => () => { alive.current = false }, [])

      const load = React.useCallback(async () => {
        try {
          const [s, w] = await Promise.all([jget('/status'), jget('/wordlist')])
          if (!alive.current) return
          setSt(s)
          setList(w.list)
        } catch (e) {
          if (alive.current) { setMsg('读状态失败：' + e.message); setBad(true) }
        }
      }, [])
      React.useEffect(() => { load() }, [load])

      /* 翻页：账和跳过各翻各的，翻到第几页再问服务端要那一页（不在本地攒全本）。 */
      const loadPage = React.useCallback(async (kind, page) => {
        try {
          const r = await jget('/ledger?kind=' + kind + '&page=' + page)
          if (!alive.current || !r || r.ok === false) return
          const p = { rows: r.rows || [], page: r.page || 1, pages: r.pages || 1, total: r.total || 0 }
          if (kind === 'skipped') setPageS(p)
          else setPageE(p)
        } catch { /* 翻页失败就留在这一页 */ }
      }, [])
      React.useEffect(() => { loadPage('entries', 1) }, [loadPage])
      React.useEffect(() => { loadPage('skipped', 1) }, [loadPage])

      const act = async (name, fn) => {
        setBusy(name)
        setMsg('')
        try {
          const r = await fn()
          if (!alive.current) return
          if (r && r.ok === false) { setMsg(r.error || '没成'); setBad(true); return }
          setBad(false)
          return r
        } catch (e) {
          if (alive.current) { setMsg('失败：' + e.message); setBad(true) }
        } finally {
          if (alive.current) setBusy('')
        }
      }

      const saveRoot = () => act('root', async () => {
        const r = await jpost('/wordlist', {
          root: draftRoot !== null ? draftRoot : (list && list.root) || '',
          rootHint: draftRootHint !== null ? draftRootHint : (list && list.rootHint) || '',
        })
        setDraftRoot(null)
        setDraftRootHint(null)
        await load()
        setMsg('根改好了')
        return r
      })

      const addEntry = () => act('add', async () => {
        const t = newText.trim()
        if (!t) { setMsg('先写点什么'); setBad(true); return { ok: false } }
        const r = await jpost('/wordlist', { entry: { text: t, tier: newTier } })
        setNewText('')
        await load()
        return r
      })

      const delEntry = (id) => act('del-' + id, async () => {
        const r = await jpost('/wordlist', { del: id })
        await load()
        return r
      })

      const saveDaily = () => act('daily', async () => {
        const r = await jpost('/daily', { text: draftDaily ?? (st && st.dailyText) ?? '' })
        setDraftDaily(null)
        await load()
        setMsg('今天那句写好了')
        return r
      })

      const collideNow = () => act('collide', async () => {
        const r = await jpost('/collide', { text })
        if (r && r.ok) {
          setOut(r.report)
          await Promise.all([load(), loadPage('entries', 1)])
        }
        return r
      })

      const mark = (at, yes) => act('mark-' + at, async () => {
        const r = await jpost('/mark', { at, mark: yes ? 'yes' : 'no' })
        await load()
        return r
      })

      if (!st || !list) {
        return h('div', { 'data-yb-page': '' },
          h('div', { 'data-yb-h': '' }, '鱼八股手查'),
          h('div', { 'data-yb-note': '' }, msg || '读取中……'))
      }

      const on = !!st.enabled
      const entries = list.entries || []
      const rootVal = draftRoot !== null ? draftRoot : list.root || ''
      const rootHintVal = draftRootHint !== null ? draftRootHint : list.rootHint || ''
      const dailyVal = draftDaily !== null ? draftDaily : st.dailyText || ''

      const ledgerRows = (pageE.rows || []).map((e) => {
        const hits = e.hard.concat(e.soft, e.shape).join(',') || '—'
        return h('div', { key: e.at, 'data-yb-line': '' },
          h('span', { 'data-yb-time': '' }, fmtTime(e.at)),
          h('span', { 'data-yb-tag': '', 'data-v': e.verdict }, e.verdict),
          h('span', { 'data-yb-txt': '', title: e.text },
            hits + ' · ' + (e.text ?? `${e.textChars ?? 0} 字符（不存原文）`)),
          h('button', {
            'data-yb-btn': '',
            style: { padding: '1px 6px', fontSize: '11px' },
            title: '这条其实该说 → 从词表里去掉',
            onClick: () => mark(e.at, true),
          }, '该说'),
          h('button', {
            'data-yb-btn': '',
            style: { padding: '1px 6px', fontSize: '11px' },
            title: '这条确实不该说 → 认了',
            onClick: () => mark(e.at, false),
          }, '认'))
      })

      const skippedRows = (pageS.rows || []).map((e) => h('div', { key: e.at, 'data-yb-line': '' },
        h('span', { 'data-yb-time': '', 'data-bad': '' }, fmtTime(e.at)),
        h('span', { 'data-yb-txt': '' }, e.note || '没撞')))

      /** 一条翻页条：‹ 新 / 第几页 · 共几条 / 旧 › */
      const pager = (p, go) => h('div', { 'data-yb-pager': '' },
        h('button', { disabled: p.page <= 1, onClick: () => go(p.page - 1) }, '‹ 新'),
        h('span', null, '第 ' + p.page + ' / ' + p.pages + ' 页 · 共 ' + p.total + ' 条'),
        h('button', { disabled: p.page >= p.pages, onClick: () => go(p.page + 1) }, '旧 ›'))

      /**
       * 一档词表：标题 + chips + 删除
       *
       * 硬撞 / 疑似 那两档的字面词挂在 `text` 上；
       * 形状那档没有 text —— 它是一条判据，名字在 `cls`（打分/比较/在场宣告…），
       * 点开才看见 test（什么样的句子算这一条）、ask（撞了之后问自己的那句）、anchors（机器粗筛用的字）。
       */
      const tierCard = (t) => {
        const rows = entries.filter((e) => e.tier === t.id)
        const label = (e) => (e.text ? e.text : e.cls || e.id)

        const chips = rows.length
          ? h('div', { 'data-yb-chips': '' }, rows.map((e) => {
              const open = !!openShape[e.id]
              const main = h('span', { 'data-yb-chip-main': '' }, h('b', null, label(e)))
              return h('span', {
                key: e.id,
                'data-yb-chip': '',
                'data-t': t.id,
                title: t.id === 'shape' ? (e.test || '') : (e.note || ''),
              },
              t.id === 'shape'
                ? h('button', {
                    'data-open': '',
                    title: e.ask || '',
                    onClick: () => setOpenShape((s) => ({ ...s, [e.id]: !open })),
                  }, h('b', null, label(e)), h('span', { 'data-yb-note': '', style: { marginLeft: '4px' } }, open ? '▾' : '▸'))
                : main,
              h('button', {
                'data-del': '',
                title: '删掉这条',
                disabled: busy === 'del-' + e.id,
                onClick: () => delEntry(e.id),
              }, '×'),
              open
                ? h('div', { 'data-yb-shape-body': '' },
                    e.test ? h('div', null, '什么样的句子算：' + e.test) : null,
                    e.ask ? h('div', null, '撞了之后问自己：' + e.ask) : null,
                    Array.isArray(e.anchors) && e.anchors.length
                      ? h('div', null, '机器认这几个字：' + e.anchors.join(' / '))
                      : null)
                : null)
            }))
          : h('div', { 'data-yb-note': '' }, '这一档还空着')

        return h('div', { key: t.id, 'data-yb-card': '' },
          h('div', { 'data-yb-row': '' },
            h('div', { 'data-yb-grow': '' },
              h('div', { style: { fontSize: '13px' } }, t.label + '（' + rows.length + '）'),
              h('div', { 'data-yb-note': '' }, t.note))),
          chips)
      }

      /* 今天这一天的账 */
      const sp = st.stats || { collided: 0, caught: 0, clean: 0, hard: 0, soft: 0, missed: 0, rate: 0, byTier: { hard: 0, soft: 0, shape: 0 } }
      const statCard = h('div', { 'data-yb-card': '' },
        h('div', { 'data-yb-h': '' }, '今天（' + (sp.day || st.daily) + '）'),
        h('div', { 'data-yb-stats': '' },
          h('div', { 'data-yb-stat': '' }, h('b', null, String(sp.collided)), h('span', null, '递去撞')),
          h('div', { 'data-yb-stat': '' }, h('b', null, String(sp.caught)), h('span', null, '拦下来')),
          h('div', { 'data-yb-stat': '' }, h('b', null, String(sp.clean)), h('span', null, '干净')),
          h('div', { 'data-yb-stat': '' }, h('b', null, String(sp.rate) + '%'), h('span', null, '拦下率'))),
        h('div', { 'data-yb-note': '' },
          '命中：硬 ' + (sp.byTier && sp.byTier.hard) + ' 条 · 疑似 ' + (sp.byTier && sp.byTier.soft) + ' 条 · 形状 ' + (sp.byTier && sp.byTier.shape) + ' 条'),
        h('div', { 'data-yb-note': '' },
          '来源：旧工具 ' + ((sp.bySource && sp.bySource.tool) || 0) + ' 段 · 旧外部通道 ' +
            ((sp.bySource && sp.bySource.outbound) || 0) + ' 段 · 手查 ' + ((sp.bySource && sp.bySource.panel) || 0) + ' 段'))

      return h('div', { 'data-yb-page': '' },

        /* 头 */
        h('div', { 'data-yb-sec': '' },
          h('div', { 'data-yb-h': '' }, '鱼八股手查'),
          h('div', { 'data-yb-note': '' }, '手动输入文字查看词表命中；不会要求模型审稿。')),

        /* 开关 */
        h('div', { 'data-yb-card': '', 'data-off': on ? undefined : '' },
          h('div', { 'data-yb-row': '' },
            h('button', {
              'data-yb-sw': '',
              'data-on': on ? '' : undefined,
              'aria-label': on ? '关闭' : '打开',
              disabled: busy === 'toggle',
              onClick: () => act('toggle', async () => {
                const r = await jpost('/config', { enabled: !on })
                await load()
                return r
              }),
            }),
            h('div', { 'data-yb-grow': '' },
              h('div', { style: { fontSize: '13px' } }, on ? '已开启' : '已关闭'),
              h('div', { 'data-yb-note': '' },
                on ? '可在本页手查，不参与会话。' : '手查已关闭，原记录仍可查看。'))),
          h('div', { 'data-yb-note': '' },
            '硬 ' + st.counts.hard + ' 条 · 疑似 ' + st.counts.soft + ' 条 · 形状 ' + st.counts.shape + ' 条')),

        /* 今天这一天的账 */
        statCard,

        /* 根 */
        h('div', { 'data-yb-sec': '' },
          h('div', { 'data-yb-h': '' }, '根（一句话，越狠越好）'),
          h('textarea', {
            'data-yb-ta': '',
            value: rootVal,
            rows: 2,
            onChange: (e) => setDraftRoot(e.target.value),
          }),
          h('div', { 'data-yb-h': '' }, '判据（撞上时念给自己的那句）'),
          h('input', {
            'data-yb-in': '',
            value: rootHintVal,
            onChange: (e) => setDraftRootHint(e.target.value),
          }),
          h('div', { 'data-yb-row': '' },
            h('button', {
              'data-yb-btn': '',
              disabled: busy === 'root' || (draftRoot === null && draftRootHint === null),
              onClick: saveRoot,
            }, busy === 'root' ? '存着……' : '存根'),
            draftRoot !== null || draftRootHint !== null
              ? h('div', { 'data-yb-note': '' }, '有没存的改动')
              : null)),

        /* 今天那句 */
        h('div', { 'data-yb-sec': '' },
          h('div', { 'data-yb-h': '' }, '今天那句（' + st.daily + '）'),
          h('textarea', {
            'data-yb-ta': '',
            value: dailyVal,
            rows: 2,
            placeholder: '根因级、一句、不超过 40 字。写事实，不写「不许 OOO」。',
            onChange: (e) => setDraftDaily(e.target.value),
          }),
          h('div', { 'data-yb-row': '' },
            h('button', {
              'data-yb-btn': '',
              disabled: busy === 'daily',
              onClick: saveDaily,
            }, busy === 'daily' ? '存着……' : '存今天这句'),
            draftDaily !== null ? h('div', { 'data-yb-note': '' }, '有没存的改动') : null)),

        /* 词表 */
        h('div', { 'data-yb-sec': '' },
          h('div', { 'data-yb-h': '' }, '词表'),
          TIERS.map(tierCard),
          h('div', { 'data-yb-row': '' },
            h('select', {
              'data-yb-sel': '',
              value: newTier,
              onChange: (e) => setNewTier(e.target.value),
            }, TIERS.map((t) => h('option', { key: t.id, value: t.id }, t.label))),
            h('input', {
              'data-yb-in': '',
              style: { flex: '1 1 200px', width: 'auto' },
              value: newText,
              placeholder: '新的一条…',
              onChange: (e) => setNewText(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter') addEntry() },
            }),
            h('button', { 'data-yb-btn': '', disabled: busy === 'add', onClick: addEntry }, '加进去'))),

        /* 试一下 */
        h('div', { 'data-yb-sec': '' },
          h('div', { 'data-yb-h': '' }, '试一下'),
          h('textarea', {
            'data-yb-ta': '',
            value: text,
            rows: 3,
            onChange: (e) => setText(e.target.value),
          }),
          h('div', { 'data-yb-row': '' },
            h('button', { 'data-yb-btn': '', disabled: !on || busy === 'collide', onClick: collideNow },
              busy === 'collide' ? '撞着……' : '撞一下')),
          out ? h('div', { 'data-yb-out': '' }, out) : null),

        /* 账 */
        h('div', { 'data-yb-sec': '' },
          h('div', { 'data-yb-row': '' },
            h('div', { 'data-yb-h': '', style: { flex: 1 } }, '最近的账'),
            pager(pageE, (p) => loadPage('entries', p)),
            h('button', {
              'data-yb-btn': '',
              disabled: busy === 'clear',
              onClick: () => act('clear', async () => {
                const r = await jpost('/clear', {})
                await Promise.all([load(), loadPage('entries', 1), loadPage('skipped', 1)])
                return r
              }),
            }, '清空')),
          ledgerRows.length
            ? h('div', { 'data-yb-list': '' }, ledgerRows)
            : h('div', { 'data-yb-note': '' }, '账还是空的。')),

        /* 没撞的轮次 */
        h('div', { 'data-yb-sec': '' },
          h('div', { 'data-yb-row': '' },
            h('div', { 'data-yb-h': '', style: { flex: 1 } }, '旧版漏检记录（已停止记录）'),
            pager(pageS, (p) => loadPage('skipped', p))),
          skippedRows.length
            ? h('div', { 'data-yb-list': '' }, skippedRows)
            : h('div', { 'data-yb-note': '' }, '无旧记录。')),

        msg ? h('div', { 'data-yb-note': '', 'data-bad': bad ? '' : undefined }, msg) : null,
        h('div', { 'data-yb-note': '' },
          '词表 ' + String((st.files && st.files.wordlist) || ''))
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const yubaguStyle = document.createElement('style')
        yubaguStyle.setAttribute('data-plugin-css', 'dsh-reply-suite-yubagu')
        yubaguStyle.textContent = CSS
        document.head.appendChild(yubaguStyle)
        ctx.effect(() => () => yubaguStyle.remove(), 'dsh-reply-suite: yubagu page styles')

        const slots = (typeof ctx.get === 'function' ? ctx.get('slots') : undefined) || ctx.slots
        if (!slots) return
        slots.inject('settings.section', () => slots.register(
          { name: 'settings.section', id: 'reply-quality', order: 37, label: '回复质量' },
          () => h(Panel),
        ))
        slots.inject('settings.section', () => slots.register(
          { name: 'settings.section', id: 'yubagu', order: 36, label: '鱼八股手查' },
          () => h(YubaguPanel),
        ))
      },
    }
  },
})
