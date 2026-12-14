import { reactive } from 'vue'
import { api } from '../api/client.js'
import { fetchStreamToken } from '../api/sseToken.js'
import { loadTaskMedia, pickHttpUrl, mapXrayObjects } from '../api/taskMedia.js'
import { srcForDisplayUrl } from '../api/imageSrc.js'
import { agentFromSubtaskId, buildRunFromTimeline, isReportTaskId, styleAgentActionLine } from '../domain/normalize.js'
import { DOCK_AGENTS, panelKindOf } from '../constants/agents.js'
import { isTaskNotFoundError } from './mediaGate.js'
import {
  pushImageUnit,
  feedImageAgentStep,
  createImageQueueHelpers,
} from './imageAgentFeed.js'
import { feedA5A6Panels } from './agentPanelFeed.js'
import {
  engine, ensureLogUnit, appendLogLines, pushCeoActivity, setCeoParcel,
  hasLogUnit, hasMediaUnit, patchLogTitlesForTask, setAgentFocus, setA1Candidates,
} from './displayEngine.js'
import {
  OPS_DISPLAY, OPS_QUEUE_POLL_MS, OPS_ACTIVE_POLL_MS, OPS_LIST_POLL_MS,
} from './opsDisplay.js'
import {
  BOOTH_MODE, BOOTH_K, seedBoothFromQueue, allBoothTaskIds, noteBoothTask,
} from './boothDisplay.js'
import { recentTaskIds, syncRecentToBooth } from './recentTasks.js'

/**
 * 任务追踪器：发现任务 → 拉 timeline → 差分 → 按 Agent 喂展示引擎。
 *
 * 运维大屏：以各 Agent `/queue` 队首为焦点，独立拉取与展示（见 opsDisplay.js）。
 * SSE notify/command → 防抖拉 timeline。
 */

const LIST_POLL_MS = OPS_DISPLAY ? OPS_LIST_POLL_MS : 12000
const ACTIVE_POLL_MS = OPS_DISPLAY ? OPS_ACTIVE_POLL_MS : 5000
const META_POLL_MS = 20000
const QUEUE_POLL_MS = OPS_DISPLAY ? OPS_QUEUE_POLL_MS : 15000
const PULL_DEBOUNCE_MS = 800
const MAX_TRACKED = 24
const LIST_LIMIT = 28
const LIST_SOFT_TIMEOUT_MS = 45000
const DETECTION_REFRESH_MS = 15000
const REPORT_TAB_TIMEOUT_MS = 3000
const TERMINAL_API_STATUSES = new Set(['PASS', 'FAIL', 'ARCHIVED', 'REVISED'])
const QUEUE_HEAD_SCAN = 3

export const trackerState = reactive({
  sse: 'connecting',        // connecting | online | retrying
  discovered: 0,            // 已发现任务数
  activeTasks: 0,           // 在途任务数
  lastTaskId: '',
  lastError: '',
})

export function createTracker({ onToast, onError } = {}) {
  const tasks = new Map()   // taskId -> { seen:Set, status, media, mediaPromise, detectionRefreshed, lastPull }
  // 永久记录已跟踪过的任务：任务被内存上限清理后再次出现时不再重复拉取，避免日志重复刷屏
  const trackedOnce = new Set()
  const notFoundToasted = new Set()
  let pollListTimer = null
  let pollActiveTimer = null
  let pollMetaTimer = null
  let pollQueueTimer = null
  let es = null
  let lastEventId = 0
  let pullTimer = null
  const pendingPulls = new Set()
  let stopped = false

  const toast = msg => onToast?.(msg)

  function markTaskApiStatus(taskId, apiStatus) {
    if (!taskId || !apiStatus) return false
    const t = tasks.get(taskId)
    if (t) t.apiStatus = apiStatus
    if (TERMINAL_API_STATUSES.has(apiStatus)) {
      if (t) t.status = 'done'
      return true
    }
    return false
  }

  function isKnownTerminalTask(taskId) {
    const t = tasks.get(taskId)
    if (!t) return false
    if (t.status === 'done') return true
    return TERMINAL_API_STATUSES.has(t.apiStatus)
  }

  async function ensureTaskTerminalKnown(taskId) {
    if (!taskId || isKnownTerminalTask(taskId)) return
    try {
      const data = await api.get(`/api/v1/tasks/${taskId}`)
      markTaskApiStatus(taskId, data?.task?.status)
    } catch (e) {
      if (isTaskNotFoundError(e)) markTaskApiStatus(taskId, 'FAIL')
    }
  }

  async function prefetchQueueTerminalFlags(queues) {
    const ids = new Set()
    for (const q of queues) {
      for (const it of (q?.items || []).slice(0, QUEUE_HEAD_SCAN)) {
        const id = it?.task_id ? String(it.task_id) : ''
        if (id && !isKnownTerminalTask(id)) ids.add(id)
      }
    }
    if (!ids.size) return
    await Promise.all([...ids].map(id => ensureTaskTerminalKnown(id)))
  }

  function pickOpsQueueHead(items) {
    let fallback = null
    for (const it of items || []) {
      const taskId = it?.task_id ? String(it.task_id) : ''
      if (!taskId) continue
      if (!fallback) fallback = { taskId, it }
      if (isKnownTerminalTask(taskId)) continue
      return { taskId, it }
    }
    return fallback || { taskId: '', it: null }
  }

  /* ---------- 步骤 → 展示区 ---------- */

  function stepToLines(step) {
    const p = step.payload || {}
    const lines = []
    const push = (text, tone = '') => {
      const s = String(text || '').trim()
      if (s) lines.push({ text: s, tone })
    }
    if (step.payloadKind === 'param_diff' && Array.isArray(p.rows)) {
      for (const r of p.rows) {
        const old = r.old && r.old !== '—' ? `${r.old} → ` : ''
        const tone = r.verdict === 'warn' ? 'warn' : r.verdict === 'danger' ? 'danger' : ''
        push(`· ${r.name}：${old}${r.neu}`, tone)
      }
    } else if (step.payloadKind === 'dialogue') {
      const text = String(p.text || '').trim()
      if (!text || text === '（无文本）') return lines
      text.split(/\r?\n/).forEach(t => {
        const styled = styleAgentActionLine(t)
        if (styled) push(styled.text, styled.tone)
        else push(t)
      })
    } else {
      push(p.title)
      push(p.summary)
    }
    if (!lines.length) push(`${step.eventType || 'STEP'}`)
    return lines
  }

  function ceoLineFromItem(item) {
    if (!item) return ''
    if (item.kind === 'step') {
      const actor = agentFromSubtaskId(item.subtask_id) || String(item.actor || '').toUpperCase()
      if (actor !== 'CEO') return ''
      const thought = String(item.thought || item.tool_result_summary || '').trim()
      if (!thought || /daily_report/i.test(thought)) return ''
      const tool = String(item.tool_name || item.phase || '').trim()
      return tool ? `【${tool}】${thought}` : thought
    }
    if (item.kind !== 'event') return ''
    const actor = String(item.actor || '').toUpperCase()
    const et = String(item.event_type || '').toUpperCase()
    if (actor === 'CEO') {
      const r = String(item.reason || '')
      const bare = r.includes('|') ? r.slice(r.indexOf('|') + 1) : r
      if (/daily_report/i.test(bare)) return ''
      return bare.trim() || r.trim()
    }
    if (actor === 'COMMAND' || et === 'COMMAND') {
      return String(item.reason || '派单指令').replace(/^[^|]+\|/, '')
    }
    return ''
  }

  /** 派给某个子 Agent 的行。优先看「派 / 进入 / 进」后面的环节号。 */
  function ceoDispatchAgent(text) {
    const s = String(text || '')
    const directed = s.match(/(?:派|进入|进)\s*([①②③④⑤⑥⑦１２３４５６７])/)
    const token = directed ? directed[1] : ''
    const byMark = {
      '①': 'A1', '１': 'A1',
      '②': 'A2', '２': 'A2',
      '③': 'A3', '３': 'A3',
      '④': 'A4', '４': 'A4',
      '⑤': 'A5', '５': 'A5',
      '⑥': 'A6', '６': 'A6',
      '⑦': 'A7', '７': 'A7',
    }
    if (byMark[token]) return byMark[token]
    if (/出报|日报/.test(s)) return 'A7'
    if (/知识库|报关知识/.test(s)) return 'A6'
    if (/终裁|人工工单/.test(s)) return 'A5'
    if (/综合查验/.test(s)) return 'A4'
    if (/商品库/.test(s)) return 'A3'
    if (/审图/.test(s)) return 'A2'
    if (/申报核对|申报/.test(s)) return 'A1'
    return ''
  }

  function feedCeoFromItems(items, t) {
    if (!t.ceoSeen) t.ceoSeen = new Set()
    const sorted = [...(items || [])].sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')))
    for (const item of sorted) {
      const key = item.step_id || item.event_id || `${item.ts}|${item.actor}|${item.reason}|${item.thought || ''}`
      if (t.ceoSeen.has(key)) continue
      const line = ceoLineFromItem(item)
      if (!line) continue
      t.ceoSeen.add(key)
      pushCeoActivity(line, item.ts, {
        taskId: t.taskId,
        parcel: t.parcelNo || '',
        toAgent: ceoDispatchAgent(line),
      })
    }
  }

  function feedSteps(taskId, title, extras, steps, forAgents = null) {
    for (const step of steps) {
      const agentId = step.agentId
      if (forAgents && !forAgents.has(agentId)) continue
      if (agentId === 'CEO' || step.cueType === 'dispatch') continue
      if (step.cueType === 'toast') {
        toast(step.payload?.title || '系统通知')
        continue
      }
      if (!DOCK_AGENTS.some(a => a.id === agentId)) continue
      if (agentId === 'A1' || agentId === 'A2') {
        if (feedImageAgentStep(taskId, title, extras, step, { ensureMedia, tasks, extrasFromMedia })) continue
      } else {
        const unit = ensureLogUnit({ taskId, agentId, title: title || taskId })
        const lines = stepToLines(step)
        if (lines.length) appendLogLines(unit, lines)
      }
    }
  }

  /* ---------- 单任务拉取 ---------- */

  async function ensureMedia(taskId, hintImageUrl, force = false) {
    const t = tasks.get(taskId)
    if (!t) return null
    if (isReportTaskId(taskId)) return t.media
    // 有图且有检测框才视作完整缓存；仅有图无框时继续拉 xray-findings（审图常晚于原图）
    if (t.media && !force && t.media.imageUrl && t.media.objects?.length) return t.media
    if (t.mediaPromise && !force) return t.mediaPromise
    if (t.media?.imageUrl && !force && !t.media.objects?.length) {
      try {
        const xrayRaw = await api.get(`/api/v1/xray-findings/${taskId}`)
        const objects = mapXrayObjects(xrayRaw)
        if (objects.length) {
          t.media.objects = objects
          t.media.xrayRaw = xrayRaw
          return t.media
        }
      } catch { /* 审图未完成 → 404 */ }
    }
    const p = loadTaskMedia(taskId, { hintImageUrl: hintImageUrl || t.hintImageUrl })
      .catch(() => null)
    t.mediaPromise = p
    const media = await p
    t.mediaPromise = null
    // 保留已有的图片/检测框，避免一次失败把之前成功的结果清掉
    if (media) {
      if (!media.imageUrl && t.media?.imageUrl) media.imageUrl = t.media.imageUrl
      if (!media.displayImageUrl && t.media?.displayImageUrl) media.displayImageUrl = t.media.displayImageUrl
      if (!media.objects?.length && t.media?.objects?.length) media.objects = t.media.objects
      t.media = media
    }
    return t.media
  }

  function hasA2Step(items) {
    return (items || []).some(it =>
      it.kind === 'step' && /-A2$/i.test(String(it.subtask_id || '')))
  }

  function partialExtras(taskId, t) {
    const hint = pickHttpUrl(t.hintImageUrl)
    return {
      title: taskId,
      taskStatus: t.status,
      imageUrl: hint,
      displayImageUrl: srcForDisplayUrl(hint),
      imageKey: '',
      xrayRaw: {},
      workOrder: null,
      verify: null,
    }
  }

  function extrasFromMedia(taskId, t, media) {
    if (!media) return partialExtras(taskId, t)
    return {
      title: media.title || taskId,
      taskStatus: media.taskStatus || t.status,
      imageUrl: media.imageUrl || '',
      displayImageUrl: media.displayImageUrl || '',
      imageKey: media.imageKey || '',
      xrayRaw: media.xrayRaw || {},
      workOrder: media.workOrder || null,
      verify: media.verify || null,
      objects: media.objects || mapXrayObjects(media.xrayRaw),
    }
  }

  const {
    tryPushDetectionWhenReady,
    primeQueueDisplay,
    pollDetectionPanelMedia,
  } = createImageQueueHelpers({ tasks, ensureMedia, extrasFromMedia, partialExtras })

  function backfillImageUnits(taskId, items, extras, media, forAgents = null) {
    const run = buildRunFromTimeline(taskId, items, extras)
    const objects = media?.objects || extras.objects || mapXrayObjects(media?.xrayRaw || extras.xrayRaw)
    const mediaExtras = { ...extras, objects: objects || [] }
    const agentsInRun = new Set(run.steps.map(s => s.agentId))
    const a2Wanted = agentsInRun.has('A2') || hasA2Step(items) || hasMediaUnit(taskId, 'A2')
    const wantA1 = agentsInRun.has('A1') && (!forAgents || forAgents.has('A1'))
    const wantA2 = a2Wanted && (!forAgents || forAgents.has('A2'))
    if (wantA1) pushImageUnit(taskId, 'A1', extras.title, mediaExtras)
    if (wantA2) {
      pushImageUnit(taskId, 'A2', extras.title, mediaExtras)
    }
    if (wantA1 && !mediaExtras.objects?.length) tryPushDetectionWhenReady(taskId)
    return run
  }

  const LOG_AGENTS = ['A3', 'A4', 'A5', 'A6', 'A7']

  function focusPullPlan() {
    const byTask = new Map()
    for (const a of DOCK_AGENTS) {
      const tid = engine.channels[a.id]?.focusTaskId
      if (!tid) continue
      let s = byTask.get(tid)
      if (!s) { s = new Set(); byTask.set(tid, s) }
      s.add(a.id)
    }
    return byTask
  }

  function stampA4Verdict(taskId, extras) {
    const v = extras?.verify
    if (!v || typeof v !== 'object') return
    const unit = ensureLogUnit({ taskId, agentId: 'A4', title: extras.title || taskId })
    if (!unit) return
    const reason = (Array.isArray(v.reasons) && v.reasons.find(Boolean)) || v.risk_desc || ''
    unit.verdict = {
      risk: String(v.risk_level || ''),
      reason: String(reason).replace(/\s+/g, ' ').trim().slice(0, 72),
    }
  }

  function enrichLogSteps(taskId, items, extras, forAgents = null) {
    const t = tasks.get(taskId)
    if (!t) return
    if (!t.enrichedSteps) t.enrichedSteps = new Set()
    const run = buildRunFromTimeline(taskId, items, extras)
    for (const s of run.steps) {
      if (s.cueType === 'finalize') continue
      if (!t.seen.has(s.stepId)) continue
      if (t.enrichedSteps.has(s.stepId)) continue
      const agentId = s.agentId
      if (forAgents && !forAgents.has(agentId)) continue
      if (!LOG_AGENTS.includes(agentId)) continue
      const a7 = agentId === 'A7' && s.payloadKind === 'param_diff' && isReportTaskId(taskId)
        && extras.reportTab
      if (!a7) continue
      const unit = ensureLogUnit({ taskId, agentId, title: extras.title || taskId })
      appendLogLines(unit, stepToLines(s))
      t.enrichedSteps.add(s.stepId)
    }
    if (run.status === 'done') t.status = 'done'
    else if (extras.taskStatus === 'PASS' || extras.taskStatus === 'FAIL') t.status = 'done'
  }

  async function loadEnrichmentInBackground(taskId, items, forAgents = null) {
    const t = tasks.get(taskId)
    if (!t || stopped) return

    let extras = partialExtras(taskId, t)
    let media = null

    if (isReportTaskId(taskId)) {
      extras.reportTab = await Promise.race([
        api.get('/api/v1/tabs/report').catch(() => null),
        new Promise(resolve => setTimeout(() => resolve(null), REPORT_TAB_TIMEOUT_MS)),
      ])
    } else {
      media = await ensureMedia(taskId)
      if (hasA2Step(items) && !(media?.objects?.length)
        && Date.now() - (t.detectionRefreshedAt || 0) > DETECTION_REFRESH_MS) {
        t.detectionRefreshedAt = Date.now()
        media = await ensureMedia(taskId, '', true)
      }
    }

    const t2 = tasks.get(taskId)
    if (!t2 || stopped) return
    if (!isReportTaskId(taskId)) {
      extras = extrasFromMedia(taskId, t2, media)
      learnParcel(t2, media?.title)
      learnParcel(t2, media?.task?.barcode)
      learnParcel(t2, media?.task?.versions_json?.parcel_id)
    }
    stampA4Verdict(taskId, extras)
    enrichLogSteps(taskId, items, extras, forAgents)
    await feedA5A6Panels({
      taskId, items, extras, forAgents, tasks,
      ensureLogUnit, appendLogLines,
    })
    patchLogTitlesForTask(taskId, extras.title)
    const run = backfillImageUnits(taskId, items, extras, media || t2.media, forAgents)
    if (run.status === 'done') t2.status = 'done'
    else if (extras.taskStatus === 'PASS' || extras.taskStatus === 'FAIL') t2.status = 'done'
    refreshStats()
  }

  async function pullTimeline(taskId, { forAgents = null, ceoOnly = false } = {}) {
    const t = tasks.get(taskId)
    if (!t || stopped) return
    t.lastPull = Date.now()
    try {
      const tl = await api.get(`/api/v1/tasks/${taskId}/timeline`)
      const items = tl?.items || []
      feedCeoFromItems(items, t)
      if (ceoOnly) return
      const extras = partialExtras(taskId, t)
      const run = buildRunFromTimeline(taskId, items, extras)
      const added = []
      for (const s of run.steps) {
        if (s.cueType === 'finalize') continue
        if (t.seen.has(s.stepId)) continue
        t.seen.add(s.stepId)
        added.push(s)
      }
      const mediaExtras = { ...extras, objects: [] }
      if (added.length) feedSteps(taskId, extras.title, mediaExtras, added, forAgents)
      backfillImageUnits(taskId, items, extras, null, forAgents)
      void feedA5A6Panels({
        taskId, items, extras, forAgents, tasks,
        ensureLogUnit, appendLogLines,
      })
      if (run.status === 'done') t.status = 'done'
      else if (extras.taskStatus === 'PASS' || extras.taskStatus === 'FAIL') {
        markTaskApiStatus(taskId, extras.taskStatus)
      }
      refreshStats()
      void loadEnrichmentInBackground(taskId, items, forAgents)
    } catch (e) {
      if (isTaskNotFoundError(e)) {
        if (!notFoundToasted.has(taskId)) {
          notFoundToasted.add(taskId)
          toast(`任务 ${taskId} 不存在，已忽略`)
        }
        trackedOnce.delete(taskId)
        tasks.delete(taskId)
        return
      }
      const msg = e?.message || String(e)
      if (/Failed to fetch|NetworkError|ECONNREFUSED|请求超时|AbortError|TIMEOUT/i.test(msg)) return
      onError?.(e)
      trackedOnce.delete(taskId)
    }
  }

  /* ---------- 任务发现 ---------- */

  function pickParcel(info) {
    if (!info || typeof info !== 'object') return ''
    const v = info.versions_json || info.task?.versions_json || {}
    return String(info.parcel_id || info.barcode || v.parcel_id || info.task?.barcode || '').trim()
  }

  function learnParcel(t, raw) {
    const parcel = String(raw || '').trim()
    if (!t?.taskId || !parcel || parcel === t.taskId || t.parcelNo === parcel) return
    t.parcelNo = parcel
    setCeoParcel(t.taskId, parcel)
  }

  function track(taskId, info = {}) {
    if (!taskId || tasks.has(taskId) || trackedOnce.has(taskId)) return false
    trackedOnce.add(taskId)
    tasks.set(taskId, {
      taskId: String(taskId),
      parcelNo: pickParcel(info),
      seen: new Set(),
      enrichedSteps: new Set(),
      apiStatus: info.status || '',
      ceoSeen: new Set(),
      status: TERMINAL_API_STATUSES.has(info.status) ? 'done' : (info.status || 'running'),
      hintImageUrl: info.image_url || '',
      media: null,
      mediaPromise: null,
      detectionRefreshedAt: 0,
      lastPull: 0,
    })
    // 控制内存：丢弃最老的已完成任务
    if (tasks.size > MAX_TRACKED) {
      const doneIds = [...tasks.entries()].filter(([, v]) => v.status === 'done').map(([k]) => k)
      for (const id of doneIds.slice(0, tasks.size - MAX_TRACKED)) tasks.delete(id)
    }
    trackerState.discovered += 1
    trackerState.lastTaskId = taskId
    return true
  }

  /** SSE / 队列路径：任务被驱逐出 map 后仍能重新纳入跟踪 */
  function ensureTracked(taskId, info = {}) {
    if (!taskId) return false
    if (tasks.has(taskId)) return false
    trackedOnce.delete(taskId)
    return track(taskId, info)
  }

  async function pullTaskList() {
    try {
      const list = await Promise.race([
        api.get('/api/v1/tasks', { limit: LIST_LIMIT, source_tag: 'prod' }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('list_timeout')), LIST_SOFT_TIMEOUT_MS)),
      ])
      const items = list?.items || []
      setA1Candidates(items.map(it => it?.task_id))
      for (const it of items.slice(0, 40)) {
        const id = it?.task_id ? String(it.task_id) : ''
        if (id && !tasks.has(id)) track(id, it)
      }
      for (const it of [...items].reverse()) {
        if (track(it.task_id, it)) {
          if (!OPS_DISPLAY) {
            primeQueueDisplay(it.task_id, ['A1', 'A2'])
            void pullTimeline(it.task_id)
          }
        } else {
          const t = tasks.get(it.task_id)
          if (t) {
            if (it.status) markTaskApiStatus(it.task_id, it.status)
            if (!t.hintImageUrl && it.image_url) t.hintImageUrl = it.image_url
            learnParcel(t, pickParcel(it))
          }
        }
      }
      refreshStats()
    } catch (e) {
      if (e?.message !== 'list_timeout') onError?.(e)
    }
  }

  function refreshStats() {
    trackerState.activeTasks = [...tasks.values()].filter(t => t.status !== 'done').length
  }

  function needsQueuePull(taskId, agentsWithItem) {
    const t = tasks.get(taskId)
    if (!t) return true
    if (t.status !== 'done') return true
    for (const agentId of agentsWithItem) {
      if (panelKindOf(agentId) === 'log' && !hasLogUnit(taskId, agentId)) return true
    }
    return false
  }

  let opsCeoReplayBusy = false

  function opsAgentQueuesEmpty() {
    return DOCK_AGENTS.every(a => !engine.channels[a.id]?.focusTaskId)
  }

  let ceoRollCursor = 0

  /** 运维：持续从近期 prod 任务补主 Agent 派单行（不要求队列空） */
  async function opsCeoHistoryFallback() {
    if (!OPS_DISPLAY || stopped || opsCeoReplayBusy) return
    opsCeoReplayBusy = true
    try {
      const list = await api.get('/api/v1/tasks', { limit: 24, source_tag: 'prod' }).catch(() => null)
      const items = list?.items || []
      if (!items.length) return
      // 轮询扫一票 CEO 动态；日志由「最近 15」轮询补，避免一次打满连接
      const it = items[ceoRollCursor % items.length]
      ceoRollCursor = (ceoRollCursor + 1) % items.length
      const taskId = it?.task_id ? String(it.task_id) : ''
      if (!taskId) return
      if (!tasks.has(taskId)) ensureTracked(taskId, it) || track(taskId, it)
      await pullTimeline(taskId, { ceoOnly: true })
    } finally {
      opsCeoReplayBusy = false
    }
  }

  /** 队列无队首时：按列表 RUNNING 票错开分配，保证各列可展示不同 task_id */
  async function opsListFocusFallback() {
    if (!OPS_DISPLAY) return
    if (DOCK_AGENTS.every(a => engine.channels[a.id]?.focusTaskId)) return
    const list = await api.get('/api/v1/tasks', { limit: 20, source_tag: 'prod' }).catch(() => null)
    const running = (list?.items || []).filter(it => it.status === 'RUNNING')
    if (!running.length) return
    DOCK_AGENTS.forEach((a, i) => {
      if (a.id === 'A7') return
      const ch = engine.channels[a.id]
      if (ch?.focusTaskId) return
      const pick = running[i % running.length]
      if (!pick?.task_id) return
      const taskId = String(pick.task_id)
      noteBoothTask(a.id, taskId)
      setAgentFocus(a.id, taskId)
      ensureTracked(taskId, pick) || track(taskId, pick)
      primeQueueDisplay(taskId, [a.id])
      void pullTimeline(taskId, { forAgents: BOOTH_MODE ? null : new Set([a.id]) })
    })
    refreshStats()
  }

  let a7ReportSig = ''

  /** A7 不跑单票流水线，工作面是日报台账（GET /tabs/report） */
  async function pullA7Report() {
    const tab = await api.get('/api/v1/tabs/report').catch(() => null)
    if (!tab || stopped) return
    const today = tab.today_realtime || {}
    const last = tab.last_report || {}
    const rec = tab.reconcile || {}
    const sig = [
      today.total, today.pass, today.fail, today.review,
      last.stat_date, last.total_tasks, last.updated_at, rec.ok,
    ].join('|')
    if (sig === a7ReportSig) return
    a7ReportSig = sig
    const taskId = 'A7-DAILY'
    const unit = ensureLogUnit({ taskId, agentId: 'A7', title: '日报台账' })
    const lines = [
      { text: `【日报】${last.stat_date || '今日'} 实时台账`, tone: 'info' },
      { text: `· 今日票数 ${today.total ?? '—'}`, tone: '' },
      { text: `· 合格 ${today.pass ?? '—'} / 不合格 ${today.fail ?? '—'} / 复核 ${today.review ?? '—'}`, tone: '' },
      { text: `· 最近出报 ${last.stat_date || '—'} · 台账 ${last.total_tasks ?? '—'} 票 · 人工 ${last.hitl_cnt ?? '—'}`, tone: '' },
      { text: `· 对账 ${rec.ok ? '通过' : '未通过'}`, tone: rec.ok ? 'ok' : 'warn' },
    ]
    for (const c of (rec.checks || []).slice(0, 4)) {
      lines.push({
        text: `· ${c.name}：${c.left} / ${c.right} ${c.ok ? '一致' : '不符'}`,
        tone: c.ok ? '' : 'warn',
      })
    }
    appendLogLines(unit, lines)
    setAgentFocus('A7', taskId)
  }

  /** 运维：每 Agent 独立以队列队首为焦点；演示：合并后按任务拉取 */
  async function seedBoothFromRecentList() {
    if (!BOOTH_MODE) return
    const list = await api.get('/api/v1/tasks', { limit: Math.max(12, BOOTH_K * DOCK_AGENTS.length), source_tag: 'prod' }).catch(() => null)
    const items = list?.items || []
    if (!items.length) return
    DOCK_AGENTS.forEach((a, col) => {
      if (a.id === 'A7') return
      for (let j = 0; j < BOOTH_K; j += 1) {
        const it = items[(col + j) % items.length]
        if (it?.task_id) noteBoothTask(a.id, String(it.task_id))
      }
    })
    for (const taskId of allBoothTaskIds()) {
      ensureTracked(taskId, {}) || track(taskId, {})
      primeQueueDisplay(taskId, DOCK_AGENTS.map(x => x.id))
      void pullTimeline(taskId, { forAgents: null })
    }
  }

  async function pullAgentQueues() {
    try {
      const queues = await Promise.all(DOCK_AGENTS.map(a =>
        api.get(`/api/v1/agents/${a.id}/queue`, { limit: 60 }).catch(() => null)))

      if (OPS_DISPLAY) {
        await prefetchQueueTerminalFlags(queues)
        for (let i = 0; i < DOCK_AGENTS.length; i++) {
          const agentId = DOCK_AGENTS[i].id
          const items = queues[i]?.items || []
          seedBoothFromQueue(agentId, items)
          const { taskId, it: head } = pickOpsQueueHead(items)
          if (agentId === 'A7' && !taskId) {
            void pullA7Report()
            continue
          }
          setAgentFocus(agentId, taskId)
          if (taskId) {
            const rowStatus = head?.status || 'RUNNING'
            ensureTracked(taskId, { status: rowStatus }) || track(taskId, { status: rowStatus })
            const t = tasks.get(taskId)
            if (t && !t.hintImageUrl && head.image_url) t.hintImageUrl = head.image_url
            primeQueueDisplay(taskId, [agentId])
            if (agentId === 'A1') tryPushDetectionWhenReady(taskId)
          }
          if (!taskId) continue
          const forAgents = BOOTH_MODE ? null : new Set([agentId])
          const agentScope = BOOTH_MODE ? new Set(DOCK_AGENTS.map(a => a.id)) : new Set([agentId])
          const need = needsQueuePull(taskId, agentScope)
          if (need) void pullTimeline(taskId, { forAgents })
          if (panelKindOf(agentId) === 'log') {
            for (const row of items.slice(0, 3)) {
              const id = row?.task_id ? String(row.task_id) : ''
              if (!id || id === taskId) continue
              ensureTracked(id, { status: row.status || '' }) || track(id, { status: row.status || '' })
              if (!hasLogUnit(id, agentId) || (!isKnownTerminalTask(id) && Date.now() - (tasks.get(id)?.lastPull || 0) > 8000)) {
                void pullTimeline(id, { forAgents: BOOTH_MODE ? null : new Set([agentId]) })
              }
            }
          }
        }
        await opsListFocusFallback()
        await opsCeoHistoryFallback()
        refreshStats()
        return
      }

      const byTask = new Map()
      DOCK_AGENTS.forEach((a, i) => {
        for (const it of (queues[i]?.items || [])) {
          if (!it?.task_id) continue
          let row = byTask.get(it.task_id)
          if (!row) {
            row = { it, agents: new Set() }
            byTask.set(it.task_id, row)
          }
          row.agents.add(a.id)
        }
      })
      for (const [taskId, { it, agents }] of byTask) {
        const isNew = ensureTracked(taskId, { status: it.status })
          || track(taskId, { status: it.status })
        primeQueueDisplay(taskId, agents)
        if (agents.has('A1') || agents.has('A2')) tryPushDetectionWhenReady(taskId)
        if (isNew) void pullTimeline(taskId)
        else if (needsQueuePull(taskId, agents)) void pullTimeline(taskId)
      }
      refreshStats()
    } catch (e) {
      onError?.(e)
    }
  }

  /* ---------- Agent 卡片元数据（灯 / 计数） ---------- */

  async function pullMeta() {
    // overview 冷启动可能很慢，加软超时避免 20s 轮询周期被挂起请求堆积
    const overviewSoft = Promise.race([
      api.get('/api/v1/overview').catch(() => null),
      new Promise(resolve => setTimeout(() => resolve(null), 12000)),
    ])
    const [ov, details, queues, ceoDetail] = await Promise.all([
      overviewSoft,
      Promise.all(DOCK_AGENTS.map(a => api.get(`/api/v1/agents/${a.id}`).catch(() => null))),
      Promise.all(DOCK_AGENTS.map(a => api.get(`/api/v1/agents/${a.id}/queue`, { limit: OPS_DISPLAY ? 60 : 10 }).catch(() => null))),
      api.get('/api/v1/agents/CEO').catch(() => null),
    ])
    const meta = {}
    DOCK_AGENTS.forEach((a, i) => {
      meta[a.id] = { detail: details[i], queue: queues[i], overview: ov }
    })
    meta.CEO = { detail: ceoDetail, overview: ov }
    engine.meta = meta
  }

  /* ---------- SSE：事件触发即时拉取 ---------- */

  function schedulePull(taskId) {
    if (taskId) {
      if (ensureTracked(taskId) || tasks.has(taskId)) {
        if (OPS_DISPLAY && BOOTH_MODE) {
          DOCK_AGENTS.forEach(a => noteBoothTask(a.id, taskId))
          primeQueueDisplay(taskId, DOCK_AGENTS.map(a => a.id))
        } else if (OPS_DISPLAY) {
          for (const a of DOCK_AGENTS) {
            if (engine.channels[a.id]?.focusTaskId === taskId) {
              primeQueueDisplay(taskId, [a.id])
            }
          }
        } else {
          primeQueueDisplay(taskId, ['A1', 'A2'])
        }
      }
      pendingPulls.add(taskId)
    }
    clearTimeout(pullTimer)
    pullTimer = setTimeout(() => {
      const ids = [...pendingPulls]
      pendingPulls.clear()
      for (const id of ids) {
        if (!tasks.has(id)) ensureTracked(id)
        if (OPS_DISPLAY) {
          if (BOOTH_MODE) {
            void pullTimeline(id, { forAgents: null })
          } else {
            const agents = new Set()
            for (const a of DOCK_AGENTS) {
              if (engine.channels[a.id]?.focusTaskId === id) agents.add(a.id)
            }
            void pullTimeline(id, { forAgents: agents.size ? agents : null })
          }
        } else {
          void pullTimeline(id)
        }
      }
      if (!ids.length) void pullTaskList()
    }, PULL_DEBOUNCE_MS)
  }

  async function connectSSE() {
    if (stopped) return
    trackerState.sse = 'connecting'
    try {
      const token = await fetchStreamToken()
      if (stopped) return
      if (es) es.close()
      const url = `/api/v1/stream?token=${encodeURIComponent(token)}${lastEventId ? `&last_event_id=${lastEventId}` : ''}`
      es = new EventSource(url)
      es.onopen = () => { trackerState.sse = 'online' }
      es.onmessage = ev => {
        if (ev.lastEventId) lastEventId = Number(ev.lastEventId) || lastEventId
        let data
        try { data = JSON.parse(ev.data) } catch { return }
        if (data.kind === 'notify' || data.kind === 'command') {
          schedulePull(data.task_id || '')
        }
      }
      es.onerror = () => {
        trackerState.sse = 'retrying'
        es?.close()
        if (!stopped) setTimeout(connectSSE, Math.min(30000, 2000 + Math.random() * 3000))
      }
    } catch {
      trackerState.sse = 'retrying'
      if (!stopped) setTimeout(connectSSE, 5000)
    }
  }

  /* ---------- 生命周期 ---------- */

  function start() {
    stopped = false
    void pullTaskList()
    void pullAgentQueues()
    void pullMeta()
    void pullA7Report()
    if (BOOTH_MODE) void seedBoothFromRecentList()
    pollListTimer = setInterval(pullTaskList, LIST_POLL_MS)
    pollQueueTimer = setInterval(() => void pullAgentQueues().catch(() => {}), QUEUE_POLL_MS)
    pollMetaTimer = setInterval(() => {
      void pullMeta().catch(() => {})
      void pullA7Report()
    }, META_POLL_MS)
    pollActiveTimer = setInterval(() => {
      if (OPS_DISPLAY) {
        syncRecentToBooth()
        const recent = recentTaskIds()
        const recentSet = new Set(recent)
        // 每拍只补 2 票，15 票轮着刷，避免和推送抢连接导致 Failed to fetch
        if (!trackerState._recentCursor) trackerState._recentCursor = 0
        const batch = []
        for (let n = 0; n < 2 && recent.length; n += 1) {
          const id = recent[trackerState._recentCursor % recent.length]
          trackerState._recentCursor += 1
          if (id) batch.push(id)
        }
        for (const taskId of batch) {
          ensureTracked(taskId) || track(taskId)
          void pullTimeline(taskId, { forAgents: null })
        }
        if (BOOTH_MODE && !recent.length) {
          for (const taskId of allBoothTaskIds()) {
            if (tasks.has(taskId) && !recentSet.has(taskId)) {
              void pullTimeline(taskId, { forAgents: null })
            }
          }
        }
        for (const [taskId, forAgents] of focusPullPlan()) {
          void pullTimeline(taskId, { forAgents: BOOTH_MODE ? null : forAgents })
        }
      } else {
        for (const [id, t] of tasks) {
          if (t.status !== 'done') void pullTimeline(id)
        }
      }
      pollDetectionPanelMedia()
    }, ACTIVE_POLL_MS)
    void connectSSE()
  }

  function stop() {
    stopped = true
    clearInterval(pollListTimer)
    clearInterval(pollQueueTimer)
    clearInterval(pollActiveTimer)
    clearInterval(pollMetaTimer)
    clearTimeout(pullTimer)
    es?.close()
  }

  return { start, stop, schedulePull, pullTimeline }
}