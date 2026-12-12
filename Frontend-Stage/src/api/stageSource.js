import { api } from './client'
import { fetchStreamToken } from './sseToken'
import { loadTaskMedia } from './taskMedia'
import { DOCK_AGENTS } from '../constants/agents'
import { buildRunFromTimeline, isReportTaskId } from '../domain/normalize'
import { diffRuns, collapseAgentVisits, visitsToCues } from '../domain/diff'
import { isDemoMode } from '../stage/playbackMode'

const POLL_MS = 25000
const PULL_DEBOUNCE_MS = 800

export function createStageSource({ onCues, onAgentMeta, onError, onLanes, onFocusTaskId, isStageHold }) {
  const held = () => (typeof isStageHold === 'function' ? isStageHold() : false)
  let pollTimer = null
  let es = null
  let lastEventId = 0
  let pullTimer = null
  let a7PullTimer = null
  let focusTaskId = null
  let lastA7PullKey = ''
  let prevRun = null
  let ctxLastStageAgent = null
  const playedStepIds = new Set()
  const runs = new Map()
  const reportRuns = new Map()
  let didBootPull = false

  async function fetchOverviewSoft() {
    const ms = 12000
    try {
      return await Promise.race([
        api.get('/api/v1/overview'),
        new Promise((_, reject) => setTimeout(() => reject(new Error('overview_timeout')), ms)),
      ])
    } catch {
      return null
    }
  }

  async function pullOverview() {
    try {
      const [ov, details, queues, ceoDetail] = await Promise.all([
        fetchOverviewSoft(),
        Promise.all(DOCK_AGENTS.map(a => api.get(`/api/v1/agents/${a.id}`).catch(() => null))),
        Promise.all(DOCK_AGENTS.map(a => api.get(`/api/v1/agents/${a.id}/queue`, { limit: 10 }).catch(() => null))),
        api.get('/api/v1/agents/CEO').catch(() => null),
      ])
      const meta = {}
      DOCK_AGENTS.forEach((a, i) => {
        meta[a.id] = {
          detail: details[i],
          queue: queues[i],
          overview: ov,
        }
      })
      meta.CEO = { detail: ceoDetail, overview: ov }
      onAgentMeta?.(meta, ov)
      maybePullA7Report(meta).catch(reportSoftError)
      if (!focusTaskId) {
        const hint = focusFromOverview(ov, meta)
        if (hint) adoptFocus(hint)
      }
      if (!focusTaskId) await bootstrapFocusFromTasks()
      return ov
    } catch (e) {
      onError?.(e)
      return null
    }
  }

  function adoptFocus(tid) {
    if (!tid) return false
    focusTaskId = tid
    onFocusTaskId?.(tid)
    return true
  }

  function focusFromOverview(ov, meta) {
    if (ov?.last_task_id) return ov.last_task_id
    const ceo = meta?.CEO?.detail?.heartbeat?.last_task_id
    if (ceo) return ceo
    const alert = ov?.alerts?.find?.(a => a?.task_id)?.task_id
    if (alert) return alert
    return null
  }

  async function bootstrapFocusFromTasks() {
    try {
      const list = await api.get('/api/v1/tasks', { limit: 1 })
      const tid = list?.items?.[0]?.task_id
      return adoptFocus(tid) ? tid : null
    } catch {
      return null
    }
  }

  async function ensureFocus() {
    if (focusTaskId) return focusTaskId
    return bootstrapFocusFromTasks()
  }

  async function initialTimelineIfReady() {
    if (!focusTaskId || isDemoMode() || didBootPull) return
    didBootPull = true
    await pullTimeline(focusTaskId)
  }

  function clearPlayedForTask(taskId) {
    const run = runs.get(taskId)
    if (run?.steps) {
      for (const s of run.steps) playedStepIds.delete(s.stepId)
    }
    playedStepIds.delete(`${taskId}-finalize`)
    reportRuns.delete(taskId)
    if (isReportTaskId(taskId)) lastA7PullKey = ''
    if (prevRun?.taskId === taskId) {
      prevRun = null
      ctxLastStageAgent = null
    }
  }

  function collapseByAgent(steps) {
    const out = []
    for (const step of steps) {
      const prev = out[out.length - 1]
      if (prev && prev.agentId === step.agentId && prev.cueType === step.cueType && step.cueType === 'stage') {
        prev.payload = step.payload
        prev.payloadKind = step.payloadKind
        prev.stepId = step.stepId
        prev._merged = prev._merged || [prev.stepId]
        prev._merged.push(step.stepId)
      } else {
        out.push({ ...step })
      }
    }
    return out
  }

  function selectStepsToPlay(added) {
    if (added.length <= 12) return added
    const tail = added.slice(-8)
    const mediaSteps = added.filter(s => s.payloadKind === 'image' || s.payloadKind === 'detection')
    const anchor = mediaSteps[mediaSteps.length - 1]
    if (anchor && !tail.some(s => s.stepId === anchor.stepId)) {
      return [anchor, ...tail]
    }
    return tail
  }

  function emitCues(cueOrList) {
    if (isDemoMode() || held()) return
    const list = Array.isArray(cueOrList) ? cueOrList : [cueOrList]
    if (list.length) onCues(list)
  }

  function rptTaskIdFromNotify(data) {
    if (isReportTaskId(data?.task_id)) return data.task_id
    const d = data?.date
    if (!d) return null
    const compact = String(d).slice(0, 10).replace(/-/g, '')
    return compact.length === 8 ? `RPT${compact}-day` : null
  }

  function latestRptFromMeta(meta) {
    const rows = meta?.A7?.detail?.recent_tasks || []
    const hit = rows.find(r => isReportTaskId(r?.task_id))
    return hit?.task_id || rows[0]?.task_id || null
  }

  async function reportExtras(taskId) {
    const [tab, detail] = await Promise.all([
      api.get('/api/v1/tabs/report').catch(() => null),
      api.get(`/api/v1/tasks/${taskId}`).catch(() => null),
    ])
    return {
      title: taskId,
      taskStatus: detail?.task?.status,
      reportTab: tab,
      imageUrl: '',
      displayImageUrl: '',
      xrayRaw: {},
    }
  }

  async function maybePullA7Report(meta) {
    if (isDemoMode()) return
    const q = await api.get('/api/v1/agents/A7/queue').catch(() => null)
    const running = q?.items?.find(it => isReportTaskId(it?.task_id))?.task_id
    const rpt = running || latestRptFromMeta(meta)
    if (!rpt) return
    const key = running ? `${rpt}:run` : rpt
    if (!running && key === lastA7PullKey) return
    const n = await pullTimeline(rpt, { adoptFocus: false, reportSideQuest: true })
    if (n > 0 || !running) lastA7PullKey = key
  }

  async function pullTimeline(taskId, opts = {}) {
    if (!taskId) return 0
    if (held() && !opts.force) return 0
    const adopt = opts.adoptFocus !== false
    const reportSide = opts.reportSideQuest || isReportTaskId(taskId)
    if (adopt) adoptFocus(taskId)
    try {
      let extras
      if (reportSide) {
        extras = await reportExtras(taskId)
      } else {
        const media = await loadTaskMedia(taskId, {
          hintImageUrl: opts.hintImageUrl,
        })
        extras = {
          title: media?.title || taskId,
          taskStatus: media?.taskStatus,
          imageUrl: media?.imageUrl || '',
          displayImageUrl: media?.displayImageUrl || '',
          imageKey: media?.imageKey || '',
          xrayRaw: media?.xrayRaw || {},
          workOrder: media?.workOrder || null,
          verify: media?.verify || null,
        }
        if (extras.displayImageUrl) await preloadImage(extras.displayImageUrl)
      }
      const tl = await api.get(`/api/v1/tasks/${taskId}/timeline`)
      const run = buildRunFromTimeline(taskId, tl?.items || [], extras)
      const prevForDiff = adopt
        ? (prevRun?.taskId === taskId ? prevRun : null)
        : (reportRuns.get(taskId) || null)
      const addedSteps = diffRuns(prevForDiff, run, playedStepIds)
      for (const step of addedSteps) playedStepIds.add(step.stepId)
      runs.set(taskId, run)
      if (adopt) prevRun = run
      else if (reportSide) reportRuns.set(taskId, run)
      let cues = visitsToCues(collapseAgentVisits(addedSteps))
      if (reportSide) cues = cues.filter(c => c.agentId === 'A7')
      const last = [...cues].reverse().find(c => c.type === 'stage' || c.type === 'handoff')
      if (last) ctxLastStageAgent = last.agentId
      if (cues.length && !opts.silent) emitCues(cues)
      syncLanes()
      if (opts.silent) return { extras, steps: run.steps || [] }
      return cues.length
    } catch (e) {
      onError?.(e)
      return opts.silent ? null : 0
    }
  }

  function syncLanes() {
    const lane = [...runs.values()].filter(r => r.status === 'running').slice(0, 3)
    onLanes?.(lane)
  }

  function scheduleA7Pull(taskId) {
    clearTimeout(a7PullTimer)
    a7PullTimer = setTimeout(() => {
      if (isDemoMode() || held()) return
      const tid = taskId || null
      if (tid) pullTimeline(tid, { adoptFocus: false, reportSideQuest: true }).catch(reportSoftError)
      else pullOverview().catch(reportSoftError)
    }, PULL_DEBOUNCE_MS)
  }

  function schedulePull(hint) {
    if (held()) return
    if (hint?.task_id && !isReportTaskId(hint.task_id)) adoptFocus(hint.task_id)
    if (hint?.a7 || isReportTaskId(hint?.task_id)) {
      scheduleA7Pull(hint?.task_id || rptTaskIdFromNotify(hint || {}))
    }
    clearTimeout(pullTimer)
    pullTimer = setTimeout(() => {
      if (isDemoMode() || held()) return
      if (focusTaskId) pullTimeline(focusTaskId)
    }, PULL_DEBOUNCE_MS)
  }

  function reportSoftError(e) {
    const msg = e?.message || String(e)
    if (/HTTP 5\d\d|overview_timeout|限流/.test(msg)) return
    onError?.(e)
  }

  async function connectSSE() {
    try {
      const token = await fetchStreamToken()
      if (es) es.close()
      const url = `/api/v1/stream?token=${encodeURIComponent(token)}${lastEventId ? `&last_event_id=${lastEventId}` : ''}`
      es = new EventSource(url)
      es.onmessage = ev => {
        if (ev.lastEventId) lastEventId = Number(ev.lastEventId) || lastEventId
        let data
        try { data = JSON.parse(ev.data) } catch { return }
        const kind = data.kind
        if (kind === 'notify') {
          const daily = data.kind === 'DAILY' || /查验日报|日报/.test(data.title || '')
          schedulePull({
            task_id: data.task_id,
            a7: daily,
            date: data.date,
            title: data.title,
          })
        } else if (kind === 'command') {
          const rerun = data.type === 'RERUN_REPORT'
          schedulePull({ task_id: data.task_id, a7: rerun })
        }
      }
      es.onerror = () => {
        es?.close()
        setTimeout(connectSSE, Math.min(30000, 2000 + Math.random() * 3000))
      }
    } catch (e) {
      reportSoftError(e)
    }
  }

  function start() {
    pullOverview().then(async () => {
      if (!focusTaskId) await bootstrapFocusFromTasks()
    })
    pollTimer = setInterval(() => {
      pullOverview()
      if (focusTaskId && !isDemoMode() && !held()) pullTimeline(focusTaskId)
    }, POLL_MS)
    connectSSE()
  }

  function stop() {
    clearInterval(pollTimer)
    clearTimeout(pullTimer)
    clearTimeout(a7PullTimer)
    es?.close()
  }

  function setFocusTask(id) {
    adoptFocus(id)
    if (!isDemoMode()) return pullTimeline(id)
    return Promise.resolve(0)
  }

  function replayTimeline(taskId, opts = {}) {
    const tid = taskId || focusTaskId
    if (!tid) return Promise.resolve(0)
    clearPlayedForTask(tid)
    adoptFocus(tid)
    didBootPull = false
    return pullTimeline(tid, { ...opts, force: true })
  }

  /** 拉取时间线与媒体，标记步骤已读，不推送 Cue（进页静默加载） */
  async function primeFocusTask(taskId, opts = {}) {
    if (!taskId) return null
    adoptFocus(taskId)
    didBootPull = true
    return pullTimeline(taskId, { ...opts, silent: true })
  }

  return {
    start,
    stop,
    setFocusTask,
    schedulePull,
    pullTimeline,
    replayTimeline,
    primeFocusTask,
    clearPlayedForTask,
    getFocusTaskId: () => focusTaskId,
    adoptFocus,
  }
}

function preloadImage(url) {
  if (!url) return Promise.resolve()
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => img.decode().then(resolve).catch(resolve)
    img.onerror = resolve
    img.src = url
  })
}