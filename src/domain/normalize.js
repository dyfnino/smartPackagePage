import { createWorkflowRun, createWorkflowStep } from './model'
import { srcForDisplayUrl } from '../api/imageSrc'

const PARAM_AGENTS = new Set(['A3', 'A4', 'A5', 'A6', 'A7'])
const DIALOGUE_AGENTS = new Set(['A3', 'A4', 'A5', 'A6', 'A7'])

export function agentFromSubtaskId(subtaskId) {
  if (!subtaskId) return null
  const m = String(subtaskId).match(/-(A\d|CEO|INGEST)$/i)
  return m ? m[1].toUpperCase() : null
}

function stepIdOf(item) {
  if (item.kind === 'step') return item.step_id || `${item.subtask_id}-${item.seq}`
  return item.event_id || `${item.ts}-${item.event_type}-${item.actor}`
}

function parseEventType(item) {
  if (item.kind === 'step') return 'AGENTIC_STEP'
  return String(item.event_type || '').toUpperCase() || 'AGENTIC_STEP'
}

/** 子 Agent 循环里的行为名。只翻译行为本身，工具名和正文不动。 */
const AGENT_ACTION_ZH = {
  perceive: '观察',
  observe: '观察',
  plan: '规划',
  act: '行动',
  reflect: '反思',
  escalate: '升级',
  conclude: '结论',
  retry: '重试',
}

/** 【act · tool】→ { text: 【行动 · tool】, tone: 'action' }；不是行为行则返回 null */
export function styleAgentActionLine(text) {
  const raw = String(text || '')
  const m = raw.match(/^【\s*([A-Za-z_]+)\s*(?:[·•]\s*([^】]*))?】([\s\S]*)$/)
  if (!m) return null
  const zh = AGENT_ACTION_ZH[m[1].toLowerCase()]
  if (!zh) return null
  const tool = String(m[2] || '').trim()
  const tail = m[3] || ''
  return { text: `【${zh}${tool ? ` · ${tool}` : ''}】${tail}`, tone: 'action' }
}

/** 子 Agent 步骤 → 大屏对话正文（thought / 工具 / 结果，不截成一行摘要） */
export function dialogueText(item) {
  if (!item) return ''
  const parts = []
  const phase = String(item.phase || '').trim()
  const tool = String(item.tool_name || '').trim()
  const head = [phase, tool].filter(Boolean).join(' · ')
  if (head) parts.push(`【${head}】`)
  const thought = String(item.thought || '').trim()
  if (thought) parts.push(thought)
  const summary = String(item.tool_result_summary || '').trim()
  if (summary && summary !== thought) {
    parts.push(summary.length > 800 ? `${summary.slice(0, 800)}…` : summary)
  }
  if (!parts.length && item.kind === 'event') {
    const bare = eventReasonBare(item)
    if (bare) parts.push(bare)
  }
  return parts.join('\n')
}

/** 任务时间线里 CEO 写入 ``进入⑤`` / ``to_status=REVIEW`` → A5 领工单 */
export function eventReasonBare(item) {
  const r = String(item.reason || '')
  const pipe = r.indexOf('|')
  return pipe >= 0 ? r.slice(pipe + 1) : r
}

/** CEO 时间线「派②审图」等 → 对应子 Agent（无 agentic step 时供面板展示） */
export function ceoDispatchTargetFromReason(reason) {
  const bare = eventReasonBare({ reason })
  if (!bare) return null
  if (!/派|进入[①②③④⑤⑥⑦]/.test(bare)) return null
  if (/[②２2]|审图/.test(bare)) return 'A2'
  if (/[③３3]|综合查验/.test(bare)) return 'A4'
  if (/[⑥６6]|知识库|报关知识/.test(bare)) return 'A6'
  if (/[①１1]|申报|核对/.test(bare)) return 'A1'
  if (/[⑤５5]|终裁|人工/.test(bare)) return 'A5'
  if (/[⑦７7]|出报|日报/.test(bare)) return 'A7'
  return null
}

/** 时间线已到达的流水线阶段序号（用于 A4/A6 等待提示） */
const STAGE_RANK = { A1: 1, A2: 2, A4: 3, A6: 4, A5: 5, A7: 7 }

export function pipelineStageRank(items) {
  let max = 0
  for (const item of items || []) {
    if (item.kind === 'step') {
      const a = agentFromSubtaskId(item.subtask_id)
      if (a && STAGE_RANK[a]) max = Math.max(max, STAGE_RANK[a])
      continue
    }
    if (item.kind !== 'event') continue
    if (parseEventType(item) === 'INGEST') max = Math.max(max, 1)
    const target = ceoDispatchTargetFromReason(item.reason || '')
    if (target && STAGE_RANK[target]) max = Math.max(max, STAGE_RANK[target])
    if (String(item.actor || '').toUpperCase() === 'A4') max = Math.max(max, STAGE_RANK.A4)
    if (String(item.actor || '').toUpperCase() === 'A6') max = Math.max(max, STAGE_RANK.A6)
  }
  return max
}

export function isHandoffToA5(item) {
  if (item.kind !== 'event') return false
  const bare = eventReasonBare(item)
  if (bare.includes('⑤终裁') || /^终裁/.test(bare)) return false
  const to = String(item.to_status || item.to || '').toUpperCase()
  return to === 'REVIEW' || bare.includes('进入⑤')
}

export function isReportTaskId(taskId) {
  return String(taskId || '').startsWith('RPT')
}

/** ⑦ 在 ``RPT*`` 任务下的步骤 / A7 状态事件 → 上台 */
function isA7ReportStage(item) {
  if (item.kind === 'step') return agentFromSubtaskId(item.subtask_id) === 'A7'
  if (item.kind !== 'event') return false
  const actor = String(item.actor || '').toUpperCase()
  const bare = eventReasonBare(item)
  if (actor === 'CEO' && /daily_report/i.test(bare)) return false
  if (actor === 'A7') return true
  return bare.includes('⑦') || /出报/.test(bare)
}

function payloadKindFor(item, agentId, extras = {}) {
  const et = parseEventType(item)
  if (et === 'INGEST') return 'image'
  if (et === 'HUMAN') return 'none'
  if (et === 'COMMAND') return 'none'
  if (et === 'PATROL' || et === 'SECURITY') return 'none'

  // 流水线语义：审图 step 的 payload 为 detection；大屏哪一列画框由 agents.panel + imageAgentFeed 决定
  if (agentId === 'A2' && extras.xrayRaw?.objects?.length) return 'detection'
  if (item.kind === 'step' && agentId === 'A2') return 'detection'
  if (agentId && PARAM_AGENTS.has(agentId)) {
    if (DIALOGUE_AGENTS.has(agentId) && dialogueText(item)) return 'dialogue'
    return 'param_diff'
  }
  if (et === 'INGEST' || (item.actor === 'INGEST')) return 'image'
  return 'none'
}

function cueTypeFor(et, agentId, payloadKind) {
  if (et === 'COMMAND') return 'dispatch'
  if (et === 'HUMAN') return 'human'
  if (et === 'PATROL' || et === 'SECURITY') return 'toast'
  if (payloadKind === 'none' && agentId === 'CEO') return 'dispatch'
  return 'stage'
}

/**
 * timeline API → WorkflowRun
 * @param {string} taskId
 * @param {Array} items
 * @param {object} extras  task detail, xray raw, ingest
 */
export function buildRunFromTimeline(taskId, items, extras = {}) {
  const sorted = [...(items || [])].sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')))
  if (extras.imageUrl && !sorted.some(it => parseEventType(it) === 'INGEST')) {
    sorted.unshift({
      kind: 'event',
      event_type: 'INGEST',
      actor: 'INGEST',
      reason: 'xray_image',
      ts: sorted[0]?.ts || new Date().toISOString(),
      event_id: `${taskId}-ingest-synth`,
    })
  }
  const run = createWorkflowRun({ runId: taskId, taskId, title: extras.title || taskId })
  if (sorted.length) run.startedAt = sorted[0].ts

  for (const item of sorted) {
    let agentId = item.kind === 'step'
      ? agentFromSubtaskId(item.subtask_id) || String(item.actor || '').toUpperCase()
      : String(item.actor || 'CEO').toUpperCase()
    const et0 = parseEventType(item)
    if (et0 === 'INGEST') agentId = 'A1'
    if (et0 === 'COMMAND') agentId = 'CEO'
    const et = parseEventType(item)
    let payloadKind = payloadKindFor(item, agentId, extras)
    let cueType = cueTypeFor(et, agentId, payloadKind)
    if (isHandoffToA5(item)) {
      agentId = 'A5'
      payloadKind = 'param_diff'
      cueType = 'stage'
    } else if (isA7ReportStage(item) || (isReportTaskId(taskId) && agentId === 'A7')) {
      agentId = 'A7'
      payloadKind = dialogueText(item) ? 'dialogue' : 'param_diff'
      cueType = 'stage'
    }
    if (isReportTaskId(taskId) && cueType === 'stage' && agentId !== 'A7' && agentId !== 'CEO') {
      continue
    }
    const payload = buildPayload(payloadKind, item, extras, taskId, agentId)
    run.steps.push(createWorkflowStep({
      stepId: stepIdOf(item),
      agentId: agentId || 'CEO',
      eventType: et,
      taskId,
      payloadKind,
      payload,
      ts: item.ts,
      cueType,
    }))
  }
  const last = sorted[sorted.length - 1]
  if (last?.to === 'PASS' || last?.to === 'FAIL' || extras.taskStatus === 'PASS' || extras.taskStatus === 'FAIL') {
    run.status = 'done'
    run.endedAt = last?.ts
    run.steps.push(createWorkflowStep({
      stepId: `${taskId}-finalize`,
      agentId: 'CEO',
      eventType: 'FINALIZE',
      taskId,
      payloadKind: 'none',
      payload: {},
      cueType: 'finalize',
      ts: last?.ts,
    }))
  }
  return run
}

function buildA7ReportPayload(item, extras, taskId) {
  const tab = extras.reportTab || {}
  const today = tab.today_realtime || {}
  const last = tab.last_report || {}
  const phase = item.phase || item.tool_name || '—'
  const thought = item.thought || item.tool_result_summary || eventReasonBare(item) || '代码聚合台账并出报（A7-03）'
  const m = String(taskId).match(/^RPT(\d{8})-(\w+)/)
  const period = m?.[2] || extras.reportPeriod || 'day'
  const date = m
    ? `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6, 8)}`
    : (extras.reportDate || '—')
  return {
    title: 'A7 日报出报',
    rows: [
      { name: '报表任务', old: '—', neu: taskId, verdict: 'info' },
      { name: '统计周期', old: '—', neu: `${period} · ${date}`, verdict: 'info' },
      { name: '当前步骤', old: '—', neu: phase, verdict: 'info' },
      { name: '今日票数', old: '—', neu: String(today.total ?? last.parcel_total ?? '—'), verdict: 'ok' },
      { name: '合格 / 异常', old: '—', neu: `${today.pass ?? '—'} / ${(today.fail ?? 0) + (today.review ?? 0)}`, verdict: 'info' },
      { name: '说明', old: '—', neu: thought.length > 96 ? `${thought.slice(0, 96)}…` : thought, verdict: 'ok' },
    ],
  }
}

function buildA5WorkOrderPayload(item, extras) {
  const wo = extras.workOrder || {}
  const why = eventReasonBare(item).replace(/^进入⑤[：:]\s*/, '') || '综合查验转人工'
  const ai = wo.ai_decision
    ? `${wo.ai_decision}${wo.ai_risk_level ? ` · ${wo.ai_risk_level}` : ''}`
    : '—'
  const verifyRisk = extras.verify?.risk_level
  return {
    title: 'A5 接收人工核查工单',
    rows: [
      { name: '工单号', old: '—', neu: wo.work_order_id || item.ref_id || '—', verdict: 'info' },
      { name: '工单状态', old: '—', neu: wo.status || 'OPEN', verdict: 'info' },
      { name: 'AI 建议', old: '—', neu: ai, verdict: wo.ai_decision === 'FAIL' ? 'warn' : 'ok' },
      { name: '④ 风险', old: '—', neu: verifyRisk || wo.risk_level || '—', verdict: 'info' },
      { name: '转人工原因', old: '—', neu: why, verdict: 'warn' },
      { name: '下一步', old: '—', neu: '等待复核人终裁（PASS / FAIL）', verdict: 'info' },
    ],
  }
}

function buildPayload(kind, item, extras, taskId, agentId) {
  if (kind === 'image') {
    const imageUrl = extras.imageUrl || ''
    return {
      imageUrl,
      displayImageUrl: extras.displayImageUrl || srcForDisplayUrl(imageUrl),
      imageKey: extras.imageKey || '',
      title: 'X 光原图接入',
    }
  }
  if (kind === 'detection') {
    const raw = extras.xrayRaw || {}
    const objects = (raw.objects || []).map((o, i) => ({
      id: o.object_id || `o${i}`,
      label: o.label || o.category,
      category: o.category,
      confidence: o.confidence,
      count: o.count,
      bbox_x: o.bbox?.x ?? o.bbox_x,
      bbox_y: o.bbox?.y ?? o.bbox_y,
      bbox_w: o.bbox?.w ?? o.bbox_w,
      bbox_h: o.bbox?.h ?? o.bbox_h,
      zoom_recheck: o.zoom_recheck,
    }))
    const imageUrl = extras.imageUrl || ''
    return {
      imageUrl,
      displayImageUrl: extras.displayImageUrl || srcForDisplayUrl(imageUrl),
      objects,
      title: 'AI 审图检测框',
    }
  }
  if (kind === 'param_diff' && agentId === 'A5' && isHandoffToA5(item)) {
    return buildA5WorkOrderPayload(item, extras)
  }
  if (kind === 'param_diff' && agentId === 'A7' && (isA7ReportStage(item) || isReportTaskId(taskId))) {
    return buildA7ReportPayload(item, extras, taskId)
  }
  if (kind === 'param_diff') {
    return {
      rows: [
        { name: 'Agent', old: '—', neu: agentId, verdict: 'info' },
        { name: '阶段', old: '—', neu: item.phase || item.tool_name || '—', verdict: 'info' },
        { name: '结果摘要', old: '—', neu: item.tool_result_summary || item.reason || '—', verdict: 'ok' },
      ],
      title: `${agentId} 参数比对`,
    }
  }
  if (kind === 'dialogue') {
    return {
      text: dialogueText(item),
      title: `${agentId} 推理对话`,
      mode: 'reveal',
    }
  }
  return {
    title: item.reason || `${agentId} ${taskId}`,
    summary: item.tool_result_summary || '',
  }
}