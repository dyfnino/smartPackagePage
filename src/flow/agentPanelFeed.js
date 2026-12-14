/**
 * A5 工单 / A6 知识库：从 timeline 与详情接口补齐工作区日志（运维焦点任务）。
 */

import { api } from '../api/client.js'
import { eventReasonBare, isHandoffToA5 } from '../domain/normalize.js'

function parseToolSummary(raw) {
  if (raw == null) return null
  if (typeof raw === 'object') return raw
  const s = String(raw).trim()
  if (!s) return null
  try { return JSON.parse(s) } catch { /* */ }
  try {
    const j = s
      .replace(/'/g, '"')
      .replace(/\bFalse\b/g, 'false')
      .replace(/\bTrue\b/g, 'true')
      .replace(/\bNone\b/g, 'null')
    return JSON.parse(j)
  } catch { return null }
}

function pushFieldLines(lines, fields) {
  for (const f of fields || []) {
    if (!f || f.knowledge_gap) {
      lines.push({ text: `· ${f?.name || '字段'}：查不到`, tone: 'warn' })
      continue
    }
    const v = f.value != null ? String(f.value) : '—'
    const loc = f.locator ? `（${f.locator}）` : ''
    lines.push({ text: `· ${f.name}：${v}${loc}`, tone: '' })
  }
}

export function kbLinesFromStep(item) {
  const tool = String(item.tool_name || '')
  if (!/^(kb\.|a6\.)/.test(tool) || item.phase !== 'act') return []
  const head = `【${tool}】${String(item.thought || '').trim()}`
  const lines = [{ text: head, tone: '' }]
  const data = parseToolSummary(item.tool_result_summary)
  if (!data) return lines

  if (tool === 'kb.products' || tool === 'a6.products') {
    for (const r of data.results || []) {
      const name = r.goodsNameCn || r.goods_name || r.hsCode || '商品'
      lines.push({ text: `— ${name}`, tone: 'info' })
      pushFieldLines(lines, r.fields)
    }
    if (data.knowledge_gap) {
      lines.push({ text: '· 商品库 knowledge_gap（未编造）', tone: 'warn' })
    }
    return lines
  }

  if (tool === 'kb.query' || tool === 'a6.query') {
    const hits = data.hits || data.results || []
    if (!hits.length) lines.push({ text: '· 检索无命中', tone: 'warn' })
    for (const h of hits.slice(0, 5)) {
      const title = h.title || h.page_id || h.locator || '条目'
      const quote = h.quote ? `：${String(h.quote).slice(0, 80)}` : ''
      lines.push({ text: `· ${title}${quote}`, tone: '' })
    }
    return lines
  }

  if (tool === 'kb.check_blacklist' || tool === 'a6.check_blacklist') {
    const hit = data.hit || data
    if (hit?.hit || hit?.matched) {
      lines.push({ text: `· 黑名单命中：${hit.reason || hit.match || JSON.stringify(hit)}`, tone: 'danger' })
    } else {
      lines.push({ text: '· 黑名单未命中', tone: 'ok' })
    }
    return lines
  }

  if (data.results) {
    lines.push({ text: `· 结果条目 ${data.results.length} 条`, tone: 'info' })
  }
  return lines
}

export function workOrderLines(wo, verify, handoffReason) {
  if (!wo) {
    if (handoffReason) {
      return [{ text: `· 已转人工：${handoffReason}`, tone: 'warn' },
        { text: '· 工单详情加载中…', tone: '' }]
    }
    return []
  }
  const ai = wo.ai_decision
    ? `${wo.ai_decision}${wo.ai_risk_level ? ` · ${wo.ai_risk_level}` : ''}`
    : '—'
  const rows = [
    { text: '【人工核查工单】', tone: 'info' },
    { text: `· 工单号：${wo.work_order_id || '—'}`, tone: '' },
    { text: `· 包裹号：${wo.parcel_id || '—'}`, tone: '' },
    { text: `· 状态：${wo.status || 'OPEN'}`, tone: '' },
    { text: `· AI 建议：${ai}`, tone: wo.ai_decision === 'FAIL' ? 'warn' : '' },
    { text: `· ④ 风险：${verify?.risk_level || wo.risk_level || '—'}`, tone: '' },
  ]
  if (handoffReason) rows.push({ text: `· 转人工原因：${handoffReason}`, tone: 'warn' })
  if (wo.reason || wo.summary) {
    rows.push({ text: `· 说明：${wo.reason || wo.summary}`, tone: '' })
  }
  rows.push({ text: '· 待复核人终裁（PASS / FAIL）', tone: 'info' })
  return rows
}

export async function fetchWorkOrderForTask(taskId, extras = {}) {
  let wo = extras.workOrder || null
  let parcel = wo?.parcel_id || extras.task?.parcel_id || ''
  if (!wo?.work_order_id) {
    const detail = await api.get(`/api/v1/tasks/${taskId}`).catch(() => null)
    wo = detail?.work_order || wo
    parcel = parcel || detail?.task?.parcel_id || detail?.task?.barcode || ''
  }
  if (wo?.work_order_id) return wo
  if (!parcel) return null
  try {
    return await api.get(`/api/v1/work-orders/${encodeURIComponent(parcel)}`)
  } catch {
    return wo
  }
}

function handoffReasonFromTimeline(items) {
  for (const item of items || []) {
    if (!isHandoffToA5(item)) continue
    return eventReasonBare(item).replace(/^进入⑤[：:]\s*/, '') || '综合查验转人工'
  }
  return ''
}

/**
 * @param {object} ctx
 * @param {string} ctx.taskId
 * @param {object[]} ctx.items timeline items
 * @param {object} ctx.extras
 * @param {Set<string>|null} ctx.forAgents
 * @param {Map} ctx.tasks task map (for dedupe flags)
 * @param {function} ctx.ensureLogUnit
 * @param {function} ctx.appendLogLines
 */
export async function feedA5A6Panels(ctx) {
  const { taskId, items, extras, forAgents, tasks, ensureLogUnit, appendLogLines } = ctx
  const t = tasks.get(taskId)
  if (!t) return

  const title = extras.title || taskId

  if (!forAgents || forAgents.has('A6')) {
    if (!t.kbStepFed) t.kbStepFed = new Set()
    const unit = ensureLogUnit({ taskId, agentId: 'A6', title })
    for (const item of items || []) {
      if (item.kind !== 'step') continue
      const key = item.step_id || `${item.ts}|${item.tool_name}`
      if (t.kbStepFed.has(key)) continue
      const lines = kbLinesFromStep(item)
      if (!lines.length) continue
      t.kbStepFed.add(key)
      appendLogLines(unit, lines)
    }
  }

  if (!forAgents || forAgents.has('A5')) {
    const handoff = handoffReasonFromTimeline(items)
    const wo = await fetchWorkOrderForTask(taskId, extras)
    const sig = `${wo?.work_order_id || ''}|${handoff}`
    if (!sig.replace(/\|/g, '')) return
    if (t.a5FedSig === sig) return
    t.a5FedSig = sig
    const lines = workOrderLines(wo, extras.verify, handoff)
    if (!lines.length) return
    const unit = ensureLogUnit({ taskId, agentId: 'A5', title })
    appendLogLines(unit, lines)
  }
}