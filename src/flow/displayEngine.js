import { reactive } from 'vue'
import { DOCK_AGENTS, panelKindOf } from '../constants/agents.js'
import { hasDetectionAnnotations, isDetectionPanelReadyForStage } from './mediaGate.js'
import { OPS_DISPLAY } from './opsDisplay.js'
import {
  BOOTH_MODE, BOOTH_DWELL_MS, boothCarouselTaskId, noteBoothTask, tickBoothCarousel,
} from './boothDisplay.js'
import { recentTaskIds } from './recentTasks.js'

/**
 * 展示引擎：每个子 Agent 一条展示通道。
 *
 * **运维大屏（OPS_DISPLAY）**
 * - 各列 `focusTaskId` 来自该 Agent 队列队首；只展示焦点任务，列间可不同票。
 * - 图像：焦点单元有图即上屏，无 dwell 轮播。
 * - 日志：焦点任务块逐行/分段 reveal；历史任务块保留在滚动区，新任务在底部追加。
 *
 * **演示模式（OPS_DISPLAY=false）**
 * - 图像 dwell 轮播；日志行级 reveal。
 */

const TICK_MS = 120
const IMAGE_DWELL_MS = 6500   // 单张图默认停留，够看清再换
const MIN_DWELL_MS = 2500     // 积压再多也不低于此值，避免一闪而过
/** 运维/展台 A1·A2：每张至少停留，且下一张可展示后才切换 */
const IMAGE_PANEL_MIN_DWELL_MS = Math.max(
  3000,
  Number(import.meta.env.VITE_IMAGE_PANEL_MIN_DWELL_MS) || 3000,
)
const DWELL_SHRINK_MS = 300   // 每积压 1 个任务缩短的时长
const MAX_LOG_ENTRIES = 36
const MAX_HISTORY = 8
const MAX_CEO_FEED = 80
const CEO_CHARS_PER_TICK = 64
const LOG_LONG_LINE = 72
const LOG_CHARS_PER_TICK = 48
/** 日志打完后隔多久重放下一块，形成不停滚动 */
const LOG_REPLAY_GAP_MS = 900
/** 主 Agent 队列空时隔多久把历史行再刷一遍 */
const CEO_REPLAY_GAP_MS = 1600

let unitSeq = 0
/** @type {{ id: number, text: string, ts: number }[]} */
const ceoQueue = []
/** 主 Agent 历史池：无新派单时循环刷出 */
const ceoArchive = []
let ceoReplayAt = 0
let ceoReplayCursor = 0

function makeChannel(agentId) {
  return {
    agentId,
    kind: panelKindOf(agentId),
    focusTaskId: '',  // 运维：该 Agent 队列队首 task_id
    queue: [],
    current: null,
    spotlight: null,  // 运维：日志通道焦点块
    activatedAt: 0,
    /** A1：底图+框已呈现的任务 id；停留 3s 从该时刻起算 */
    detectionFrameReadyTaskId: '',
    history: [],
    entries: [],
    revealQueue: [],
    /** 日志列轮播重放下标 */
    replayCursor: 0,
    replayAt: 0,
  }
}

export const engine = reactive({
  paused: false,
  tick: 0,            // 每帧 +1，供组件做低开销 watch
  queuedUnits: 0,     // 缓冲中的任务单元数（顶栏展示）
  pendingLines: 0,    // 缓冲中的日志行数
  channels: Object.fromEntries(DOCK_AGENTS.map(a => [a.id, makeChannel(a.id)])),
  ceoFeed: [],        // 主 Agent 最近派单动态 [{ id, text, ts }]
  meta: {},           // pullMeta：各 Agent 状态灯 / 队列（见 taskTracker）
})

// key -> unit。必须存**响应式代理**：若存原始对象，后续回填图片/检测框/日志行时
// 改的是 raw 属性，绕过 Vue 的 set 拦截器，组件不会重渲染（A1/A2 会一直空着）。
const unitIndex = new Map()

export function hasMediaUnit(taskId, agentId) {
  return unitIndex.has(`${taskId}:${agentId}`)
}

export function hasLogUnit(taskId, agentId) {
  const u = unitIndex.get(`${taskId}:${agentId}`)
  return !!u && u.kind === 'log' && u.lines.length > 0
}

function pushHistory(ch, taskId, title) {
  if (!taskId) return
  if (ch.history.some(h => h.taskId === taskId)) return
  ch.history.push({ taskId, title: title || taskId })
  if (ch.history.length > MAX_HISTORY) ch.history.splice(0, ch.history.length - MAX_HISTORY)
}

/**
 * 展示焦点：有「最近处理」展台环时优先轮播（循环最近 15 票）；
 * 否则退回队列队首。
 */
export function resolveDisplayTaskId(ch) {
  if (!ch) return ''
  if (BOOTH_MODE) {
    const car = boothCarouselTaskId(ch.agentId)
    if (car) return car
  }
  return String(ch.focusTaskId || '').trim()
}

function inheritA1ImageFromA2(unit) {
  if (!unit || unit.agentId !== 'A1') return
  const u = String(unit.displayImageUrl || unit.imageUrl || '').trim()
  if (u && u !== '***') return
  const a2 = unitIndex.get(`${unit.taskId}:A2`)
  if (!a2) return
  if (a2.imageUrl) unit.imageUrl = a2.imageUrl
  if (a2.displayImageUrl) unit.displayImageUrl = a2.displayImageUrl
}

function imagePresentable(ch, unit) {
  if (!unit) return false
  if (ch.kind === 'detection') inheritA1ImageFromA2(unit)
  const u = String(unit.displayImageUrl || unit.imageUrl || '').trim()
  return !!u && u !== '***'
}

function detectionDwellElapsed(ch, cur, now) {
  if (ch.kind !== 'detection' || !cur) return true
  const held = now - (ch.activatedAt || 0)
  if (ch.detectionFrameReadyTaskId === cur.taskId) {
    return held >= IMAGE_PANEL_MIN_DWELL_MS
  }
  // 还没有框：有图先展示，短停留后可换票，避免干等标注整段黑屏
  return held >= 1200
}

/** A1 底图 onload 且已有检测框时由面板回调，开始 3s 停留 */
export function notifyDetectionFrameReady(agentId, taskId) {
  const ch = engine.channels[agentId]
  if (!ch || ch.kind !== 'detection') return
  const id = String(taskId || '').trim()
  if (!id) return
  const cur = ch.current
  if (!cur || cur.taskId !== id) return
  if (!hasDetectionAnnotations(cur)) return
  if (ch.detectionFrameReadyTaskId === id) return
  ch.detectionFrameReadyTaskId = id
  ch.activatedAt = Date.now()
}

function promoteImageUnit(ch, unit) {
  if (!unit || !imagePresentable(ch, unit)) return
  const showId = resolveDisplayTaskId(ch)
  if (showId && unit.taskId !== showId) return
  if (ch.current && ch.current !== unit) {
    pushHistory(ch, ch.current.taskId, ch.current.title)
    ch.current.state = 'done'
  }
  unit.state = 'active'
  ch.current = unit
  ch.activatedAt = Date.now()
  if (ch.kind === 'detection') ch.detectionFrameReadyTaskId = ''
}

/** 同票：A1 标注刚齐时才开始上台计时；已有标注时仅 reactive 更新框，不重置停留 */
function promoteImageUnitSameTask(ch, unit) {
  if (!unit) return
  const showId = resolveDisplayTaskId(ch)
  if (showId && unit.taskId !== showId) return
  const cur = ch.current

  if (ch.kind === 'detection') {
    if (!imagePresentable(ch, unit)) return
    if (!cur || cur.taskId !== unit.taskId) {
      promoteImageUnit(ch, unit)
      return
    }
    const hadAnn = hasDetectionAnnotations(cur)
    if (!hadAnn) promoteImageUnit(ch, unit)
    return
  }

  if (!imagePresentable(ch, unit)) return
  if (cur && cur.taskId === unit.taskId && cur !== unit) {
    promoteImageUnit(ch, unit)
    return
  }
  if (cur && cur.taskId === unit.taskId) return
  promoteImageUnit(ch, unit)
}

/**
 * 运维/展台图像列：最短停留 IMAGE_PANEL_MIN_DWELL_MS；换票须下一张已 imagePresentable。
 * @returns {boolean} 是否已切换到 nextUnit
 */
function tryCommitImageChannel(ch, nextUnit, now = Date.now()) {
  if (!nextUnit || !imagePresentable(ch, nextUnit)) return false

  const cur = ch.current
  if (!cur || !imagePresentable(ch, cur)) {
    promoteImageUnit(ch, nextUnit)
    return true
  }

  if (cur.taskId === nextUnit.taskId) {
    promoteImageUnitSameTask(ch, nextUnit)
    return imagePresentable(ch, ch.current)
  }

  const dwellOk = ch.kind === 'detection'
    ? detectionDwellElapsed(ch, cur, now)
    : now - (ch.activatedAt || 0) >= IMAGE_PANEL_MIN_DWELL_MS
  if (!dwellOk) return false
  promoteImageUnit(ch, nextUnit)
  return true
}

function findAnyPresentable(ch) {
  let hit = null
  for (const unit of unitIndex.values()) {
    if (unit.agentId !== ch.agentId) continue
    if (!imagePresentable(ch, unit)) continue
    if (!hit || (unit.seq || 0) > (hit.seq || 0)) hit = unit
  }
  return hit
}

const A1_BOXED_LIMIT = 15
const A1_ROTATE_MS = 3500
const a1Boxed = {
  ids: [],
  index: 0,
  lastSwitch: 0,
  featuredId: '',
  featureUntil: 0,
}
const a1Wait = []
let a1WaitCursor = 0

function a1BoxedUnit(taskId) {
  const unit = unitIndex.get(`${taskId}:A1`)
  if (!unit || !(unit.objects?.length)) return null
  inheritA1ImageFromA2(unit)
  const url = String(unit.displayImageUrl || unit.imageUrl || '').trim()
  if (!url || url === '***') return null
  return unit
}

/** 待补框的历史票，按列表顺序慢慢拉，避免一次打满请求只成功一张 */
export function setA1Candidates(ids) {
  const next = []
  const seen = new Set()
  for (const raw of ids || []) {
    const id = String(raw || '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    next.push(id)
    if (next.length >= 40) break
  }
  a1Wait.splice(0, a1Wait.length, ...next)
}

/** 下一张还没框的历史票；都有框则返回空 */
export function nextA1ToFetch() {
  if (!a1Wait.length) return ''
  if (a1Boxed.ids.length >= A1_BOXED_LIMIT) return ''
  for (let n = 0; n < a1Wait.length; n += 1) {
    const id = a1Wait[a1WaitCursor % a1Wait.length]
    a1WaitCursor += 1
    if (!a1BoxedUnit(id)) return id
  }
  return ''
}

function rememberA1Boxed(taskId, front = false) {
  const id = String(taskId || '').trim()
  if (!id || !a1BoxedUnit(id)) return
  const rest = a1Boxed.ids.filter(x => x !== id)
  if (!front && a1Boxed.ids.includes(id)) return
  a1Boxed.ids = (front ? [id, ...rest] : [...rest, id]).slice(0, A1_BOXED_LIMIT)
}

function forceShowImage(ch, unit) {
  if (!ch || !unit) return
  if (ch.current && ch.current !== unit) ch.current.state = 'done'
  unit.state = 'active'
  ch.current = unit
  ch.activatedAt = Date.now()
  ch.detectionFrameReadyTaskId = ''
}

/** A1：只轮播已有框的最近 15 票；最新一票框一到就插队，没框则回到这 15 票 */
function tickA1Channel(ch, now) {
  for (const unit of unitIndex.values()) {
    if (unit.agentId === 'A1' && unit.objects?.length) rememberA1Boxed(unit.taskId)
  }
  const newest = recentTaskIds()[0] || ''
  const newestUnit = newest ? a1BoxedUnit(newest) : null
  if (newestUnit && a1Boxed.featuredId !== newest) {
    a1Boxed.featuredId = newest
    a1Boxed.featureUntil = now + Math.max(BOOTH_DWELL_MS, IMAGE_PANEL_MIN_DWELL_MS)
    rememberA1Boxed(newest, true)
    forceShowImage(ch, newestUnit)
    return
  }
  if (newestUnit && now < a1Boxed.featureUntil && ch.current?.taskId === newest) return

  const ids = a1Boxed.ids.filter(id => a1BoxedUnit(id)).slice(0, A1_BOXED_LIMIT)
  a1Boxed.ids = ids
  if (!ids.length) return
  const curId = ch.current?.taskId || ''
  const showing = ids.includes(curId)
  if (!a1Boxed.lastSwitch) a1Boxed.lastSwitch = now
  const due = now - a1Boxed.lastSwitch >= A1_ROTATE_MS
  if (!showing) {
    a1Boxed.lastSwitch = now
    const unit = a1BoxedUnit(ids[a1Boxed.index % ids.length])
    if (unit) forceShowImage(ch, unit)
    return
  }
  if (!due || ids.length < 2) return
  a1Boxed.index = (ids.indexOf(curId) + 1) % ids.length
  a1Boxed.lastSwitch = now
  const unit = a1BoxedUnit(ids[a1Boxed.index])
  if (unit && unit.taskId !== curId) forceShowImage(ch, unit)
}

function tickOpsImageChannel(ch, now) {
  if (ch.kind === 'detection') {
    tickA1Channel(ch, now)
    return
  }
  const desiredId = resolveDisplayTaskId(ch)
  const desiredUnit = desiredId ? unitIndex.get(`${desiredId}:${ch.agentId}`) : null
  const desiredReady = desiredUnit && imagePresentable(ch, desiredUnit)

  if (ch.current && imagePresentable(ch, ch.current)) {
    if (!desiredId || ch.current.taskId === desiredId || !desiredReady) return
    tryCommitImageChannel(ch, desiredUnit, now)
    return
  }

  const next = desiredReady ? desiredUnit : findAnyPresentable(ch)
  if (next) tryCommitImageChannel(ch, next, now)
}

function promoteLogSpotlight(ch, unit) {
  if (!unit) return
  const showId = resolveDisplayTaskId(ch)
  if (showId && unit.taskId !== showId) return
  if (ch.spotlight && ch.spotlight !== unit) {
    const prev = ch.spotlight
    prev.shownLines = prev.lines.length
    prev.shownChars = 0
    if (prev.state === 'active') prev.state = 'done'
    pushHistory(ch, prev.taskId, prev.title)
  }
  ch.spotlight = unit
  mountLogUnit(ch, unit)
  unit.state = unit.shownLines > 0
    ? (unit.shownLines < unit.lines.length ? 'active' : 'done')
    : (unit.lines.length ? 'queued' : 'queued')
  if (unit.shownLines < unit.lines.length && !ch.revealQueue.includes(unit)) {
    ch.revealQueue.push(unit)
  }
}

/** 运维：Agent 队列队首变化 → 切换该列焦点任务 */
export function setAgentFocus(agentId, taskId) {
  const ch = engine.channels[agentId]
  if (!ch) return
  const next = String(taskId || '').trim()
  if (ch.focusTaskId === next) return
  ch.focusTaskId = next
  if (!next) {
    if (OPS_DISPLAY && ch.kind === 'log' && ch.spotlight) {
      pushHistory(ch, ch.spotlight.taskId, ch.spotlight.title)
      if (ch.spotlight.state === 'active') ch.spotlight.state = 'done'
      ch.spotlight = null
    }
    return
  }
  noteBoothTask(agentId, next)
  const unit = unitIndex.get(`${next}:${agentId}`)
  if (ch.kind === 'image') tryCommitImageChannel(ch, unit, Date.now())
  else if (ch.kind !== 'detection') promoteLogSpotlight(ch, unit)
}

export function patchLogTitlesForTask(taskId, title) {
  const t = String(title || '').trim()
  if (!t || t === taskId) return
  for (const ch of Object.values(engine.channels)) {
    if (ch.kind !== 'log') continue
    const u = unitIndex.get(`${taskId}:${ch.agentId}`)
    if (u && (!u.title || u.title === taskId)) u.title = t
  }
}

function unitInImageFlow(ch, unit) {
  return ch.current === unit || ch.queue.includes(unit)
}

function newUnit({ taskId, agentId, title, kind }) {
  unitSeq += 1
  return reactive({
    key: `${taskId}:${agentId}`,
    seq: unitSeq,
    taskId,
    agentId,
    title: title || taskId,
    kind,
    imageUrl: '',
    displayImageUrl: '',
    objects: [],
    lines: [],        // [{ id, text, tone }]
    shownLines: 0,
    shownChars: 0,    // 当前行（shownLines）已显示字符数（长行分段 reveal）
    state: 'queued',  // queued | active | done
    requeued: false,
    ts: Date.now(),
  })
}

/**
 * 图像通道：创建或更新一个任务单元（A2 原图 / A1 检测框）。
 * 已展示过的单元也允许回填图片/检测框——审图完成后检测框才生成，
 * 若锁死已展示单元，A1 会永远没有标注框。
 */
export function upsertMediaUnit({ taskId, agentId, title, kind, imageUrl, displayImageUrl, objects, caption }) {
  const ch = engine.channels[agentId]
  if (!ch) return null
  const key = `${taskId}:${agentId}`
  let unit = unitIndex.get(key)
  if (!unit) {
    unit = newUnit({ taskId, agentId, title, kind: kind || ch.kind })
    unitIndex.set(key, unit)
  }
  inheritA1ImageFromA2(unit)
  if (title) unit.title = title
  if (caption) unit.caption = caption
  // 关键数据（图片 / 检测框）从无到有：若该单元已经展示过，重新排队展示一次
  let gained = false
  if (imageUrl && !unit.imageUrl) { unit.imageUrl = imageUrl; gained = true }
  if (displayImageUrl && !unit.displayImageUrl) { unit.displayImageUrl = displayImageUrl; gained = true }
  if (objects && objects.length && !(unit.objects && unit.objects.length)) {
    unit.objects = objects
    gained = true
  } else if (objects && objects.length) {
    unit.objects = objects
    gained = true
  }
  if (agentId === 'A2') {
    const a1 = unitIndex.get(`${taskId}:A1`)
    if (a1) inheritA1ImageFromA2(a1)
  }
  if (agentId === 'A1' && objects?.length) rememberA1Boxed(taskId)
  if ((OPS_DISPLAY || BOOTH_MODE) && ch.kind === 'detection') {
    return unit
  }
  noteBoothTask(agentId, taskId)
  if (OPS_DISPLAY || BOOTH_MODE) {
    const showId = resolveDisplayTaskId(ch)
    if (!showId || unit.taskId === showId) {
      tryCommitImageChannel(ch, unit, Date.now())
    } else if (!unitInImageFlow(ch, unit)) ch.queue.push(unit)
  } else if (!unitInImageFlow(ch, unit) && unit.state !== 'done') {
    ch.queue.push(unit)
  } else if (gained && unit.state === 'done' && !unit.requeued) {
    unit.requeued = true
    unit.state = 'queued'
    if (!unitInImageFlow(ch, unit)) ch.queue.push(unit)
  }
  if (gained && ch.current === unit && ch.kind !== 'detection') {
    ch.activatedAt = Date.now()
  }
  return unit
}

function mountLogUnit(ch, unit) {
  if (!ch || ch.entries.includes(unit)) return
  ch.entries.push(unit)
  trimLogEntries(ch)
}

function trimLogEntries(ch) {
  if (ch.entries.length <= MAX_LOG_ENTRIES) return
  const removed = ch.entries.splice(0, ch.entries.length - MAX_LOG_ENTRIES)
  for (const u of removed) unitIndex.delete(u.key)
}

/** 同一任务继续出日志时，把该块移到滚动区底部 */
function bumpLogUnitToEnd(ch, unit) {
  if (!ch || !unit) return
  const i = ch.entries.indexOf(unit)
  if (i < 0 || i === ch.entries.length - 1) return
  ch.entries.splice(i, 1)
  ch.entries.push(unit)
}

/** 日志通道：注册任务日志块；进入滚动区要等 appendLogLines 有内容后（流式 reveal） */
export function ensureLogUnit({ taskId, agentId, title }) {
  const ch = engine.channels[agentId]
  if (!ch) return null
  const key = `${taskId}:${agentId}`
  let unit = unitIndex.get(key)
  if (!unit) {
    unit = newUnit({ taskId, agentId, title, kind: 'log' })
    unitIndex.set(key, unit)
  }
  if (title) unit.title = title
  return unit
}

let lineSeq = 0

/** 往日志块追加工作日志行；已完成的块会重新排队继续 reveal */
export function appendLogLines(unit, lines, { replay = false } = {}) {
  if (!unit || !lines?.length) return
  const ch = engine.channels[unit.agentId]
  if (!ch) return
  for (const ln of lines) {
    lineSeq += 1
    unit.lines.push({ id: lineSeq, text: String(ln.text ?? ''), tone: ln.tone || '' })
    if (!replay) noteScrollLine(unit.agentId, ln)
  }
  // 不停刷屏：新行一律挂进滚动区，不因非队首而藏起来
  mountLogUnit(ch, unit)
  bumpLogUnitToEnd(ch, unit)
  noteBoothTask(unit.agentId, unit.taskId)
  const hidden = unit.lines.length - unit.shownLines
  if ((OPS_DISPLAY || BOOTH_MODE) && hidden > 4 && !replay) {
    unit.shownLines = Math.max(unit.shownLines, unit.lines.length - 1)
    unit.shownChars = 0
  }
  if ((OPS_DISPLAY || BOOTH_MODE)) {
    const showId = resolveDisplayTaskId(ch)
    if (!showId || unit.taskId === showId) promoteLogSpotlight(ch, unit)
  }
  if (unit.shownLines < unit.lines.length && !ch.revealQueue.includes(unit)) {
    ch.revealQueue.push(unit)
  }
}

/** 把已展示完的日志块从头再刷一遍（展台无新票时保持滚动） */
export function replayLogUnit(unit) {
  if (!unit?.lines?.length) return
  const ch = engine.channels[unit.agentId]
  if (!ch) return
  unit.shownLines = 0
  unit.shownChars = 0
  unit.state = 'queued'
  bumpLogUnitToEnd(ch, unit)
  if (!ch.revealQueue.includes(unit)) ch.revealQueue.push(unit)
  ch.spotlight = unit
}

/** 主 Agent 派单动态（排队后逐条打字机输出） */
export function pushCeoActivity(text, ts, meta = {}) {
  if (!text) return
  const row = {
    id: ++lineSeq,
    text: String(text),
    ts: ts || Date.now(),
    taskId: String(meta.taskId || ''),
    parcel: String(meta.parcel || ''),
    toAgent: String(meta.toAgent || ''),
  }
  ceoQueue.push(row)
  ceoArchive.push(row)
  if (ceoArchive.length > 200) ceoArchive.splice(0, ceoArchive.length - 200)
}

/** 后知道包裹号时，补到该任务已经进队或已上屏的主 Agent 行 */
export function setCeoParcel(taskId, parcel) {
  const id = String(taskId || '')
  const pkg = String(parcel || '').trim()
  if (!id || !pkg || pkg === id) return
  const apply = row => {
    if (row && row.taskId === id && row.parcel !== pkg) row.parcel = pkg
  }
  ceoQueue.forEach(apply)
  ceoArchive.forEach(apply)
  engine.ceoFeed.forEach(apply)
}

export function setPaused(v) {
  engine.paused = !!v
}

/** 清空缓冲：图像通道只保留最新一个待展示任务，日志通道立即补完全部行 */
export function flushBuffer() {
  for (const ch of Object.values(engine.channels)) {
    if (ch.queue.length > 1) ch.queue.splice(0, ch.queue.length - 1)
    for (const u of ch.revealQueue) {
      u.shownLines = u.lines.length
      u.shownChars = 0
    }
    ch.revealQueue.length = 0
    for (const u of ch.entries) {
      u.shownLines = u.lines.length
      u.shownChars = 0
    }
    for (const f of engine.ceoFeed) f.shownChars = f.text.length
    while (ceoQueue.length) {
      const next = ceoQueue.shift()
      engine.ceoFeed.push(reactive({ ...next, shownChars: next.text.length }))
      if (engine.ceoFeed.length > MAX_CEO_FEED) {
        engine.ceoFeed.splice(0, engine.ceoFeed.length - MAX_CEO_FEED)
      }
    }
    for (const u of ch.entries) {
      if (u.shownLines >= u.lines.length && u.state !== 'done') u.state = 'done'
    }
  }
  refreshCounts()
}

function imageDwell(ch) {
  return Math.max(MIN_DWELL_MS, IMAGE_DWELL_MS - ch.queue.length * DWELL_SHRINK_MS)
}

function pickNextImageUnit(ch) {
  if (!ch.queue.length) return null
  if (ch.kind !== 'detection') return ch.queue.shift()
  const n = ch.queue.length
  for (let i = 0; i < n; i++) {
    const u = ch.queue.shift()
    if (isDetectionPanelReadyForStage(u)) return u
    ch.queue.push(u)
  }
  return null
}

function tickImageChannel(ch, now) {
  if (OPS_DISPLAY || BOOTH_MODE) {
    tickOpsImageChannel(ch, now)
    return
  }
  if (ch.kind === 'detection' && ch.current && !isDetectionPanelReadyForStage(ch.current)) {
    const back = ch.current
    back.state = 'queued'
    ch.current = null
    if (!ch.queue.includes(back)) ch.queue.unshift(back)
  }
  if (!ch.current) {
    const next = pickNextImageUnit(ch)
    if (!next) return
    next.state = 'active'
    ch.current = next
    ch.activatedAt = now
    return
  }
  const cur = ch.current
  if (ch.kind === 'detection' && !isDetectionPanelReadyForStage(cur)) return
  // 展示期间若有媒体补充（如检测框晚到），已 reactive 更新，无需重置计时
  if (now - ch.activatedAt < imageDwell(ch)) return
  const next = pickNextImageUnit(ch)
  // 队列无可用下一项：保持当前画面继续展示，不闪回"等待任务"
  if (!next) return
  cur.state = 'done'
  ch.history.push({ taskId: cur.taskId, title: cur.title })
  if (ch.history.length > MAX_HISTORY) ch.history.splice(0, ch.history.length - MAX_HISTORY)
  next.state = 'active'
  ch.current = next
  ch.activatedAt = now
}

function logPendingLines(unit) {
  if (!unit || unit.shownLines >= unit.lines.length) return 0
  const cur = unit.lines[unit.shownLines]
  const textLen = String(cur?.text || '').length
  const short = textLen <= LOG_LONG_LINE
  if (short) return unit.lines.length - unit.shownLines
  const partial = Math.max(0, textLen - unit.shownChars)
  return partial + Math.max(0, unit.lines.length - unit.shownLines - 1)
}

function advanceLogUnit(unit, budget) {
  let used = 0
  while (used < budget && unit.shownLines < unit.lines.length) {
    const cur = unit.lines[unit.shownLines]
    const text = String(cur?.text || '')
    if (text.length <= LOG_LONG_LINE) {
      unit.shownChars = 0
      unit.shownLines += 1
      used += 1
      continue
    }
    const remain = text.length - unit.shownChars
    if (remain <= 0) {
      unit.shownChars = 0
      unit.shownLines += 1
      continue
    }
    const chunk = Math.min(remain, LOG_CHARS_PER_TICK)
    unit.shownChars += chunk
    used += 1
    if (unit.shownChars >= text.length) {
      unit.shownChars = 0
      unit.shownLines += 1
    }
  }
  return used
}

function tickLogChannel(ch) {
  // 多任务流水线：按队列顺序刷完一块再下一块，不因队首卡住整列
  let budget = 4 + Math.min(32, Math.floor(engine.pendingLines / 3))
  let guard = Math.max(4, ch.revealQueue.length + 2)
  while (budget > 0 && ch.revealQueue.length && guard > 0) {
    guard -= 1
    const unit = ch.revealQueue[0]
    mountLogUnit(ch, unit)
    unit.state = 'active'
    if (unit.shownLines >= unit.lines.length) {
      unit.state = 'done'
      ch.revealQueue.shift()
      continue
    }
    const used = advanceLogUnit(unit, budget)
    if (used <= 0) {
      ch.revealQueue.shift()
      continue
    }
    budget -= used
    if (unit.shownLines >= unit.lines.length) {
      unit.state = 'done'
      ch.revealQueue.shift()
    }
  }
}

/** 无新日志时轮播重放已有任务块；A4–A7 改由底部逐行顶上，不整块重打 */
const SCROLL_LOG_AGENTS = new Set(['A3', 'A4', 'A5', 'A6', 'A7'])

function rollIdleLogChannels(now) {
  for (const ch of Object.values(engine.channels)) {
    if (ch.kind !== 'log' || SCROLL_LOG_AGENTS.has(ch.agentId)) continue
    if (ch.revealQueue.length) continue
    const pool = ch.entries.filter(u => u.lines?.length)
    if (pool.length < 1) continue
    if (now - (ch.replayAt || 0) < LOG_REPLAY_GAP_MS) continue
    ch.replayAt = now
    ch.replayCursor = (ch.replayCursor || 0) % pool.length
    const unit = pool[ch.replayCursor]
    ch.replayCursor = (ch.replayCursor + 1) % pool.length
    if (!unit) continue
    setAgentFocus(ch.agentId, unit.taskId)
    replayLogUnit(unit)
  }
}

const SCROLL_MS = 700
const SCROLL_KEEP = 26
const SCROLL_SCRIPT_MAX = 80
const scrollBags = Object.fromEntries(
  [...SCROLL_LOG_AGENTS].map((id, i) => [id, { lines: [], cursor: 0, nextAt: i * 180 }]),
)

function noteScrollLine(agentId, ln) {
  const bag = scrollBags[agentId]
  if (!bag) return
  const text = String(ln?.text || '').trim()
  if (!text) return
  const prev = bag.lines[bag.lines.length - 1]
  if (prev && prev.text === text) return
  bag.lines.push({ text, tone: ln.tone || '' })
  if (bag.lines.length > SCROLL_SCRIPT_MAX) {
    bag.lines.splice(0, bag.lines.length - SCROLL_SCRIPT_MAX)
    bag.cursor = bag.cursor % bag.lines.length
  }
}

function trimLogChannel(ch) {
  const count = () => ch.entries.reduce((n, u) => n + (u.lines?.length || 0), 0)
  while (count() > SCROLL_KEEP && ch.entries.length) {
    const u = ch.entries[0]
    if (u.lines.length > 1) {
      u.lines.shift()
      u.shownLines = Math.max(0, u.shownLines - 1)
    } else if (ch.entries.length > 1) {
      ch.entries.shift()
    } else {
      break
    }
  }
}

/** A4–A7：新行在底部；没有新内容时按已有行继续往上滚 */
function tickLogScroll(now) {
  for (const agentId of SCROLL_LOG_AGENTS) {
    const bag = scrollBags[agentId]
    const ch = engine.channels[agentId]
    if (!bag?.lines.length || !ch || now < bag.nextAt) continue
    if (ch.revealQueue.some(u => u.shownLines < u.lines.length)) continue
    const unit = [...ch.entries].reverse().find(u => u.lines?.length)
      || ensureLogUnit({
        taskId: agentId === 'A7' ? 'A7-DAILY' : `${agentId}-LIVE`,
        agentId,
        title: agentId === 'A7' ? '日报台账' : '工作日志',
      })
    if (!unit || unit.shownLines < unit.lines.length) continue
    bag.nextAt = now + SCROLL_MS
    const src = bag.lines[bag.cursor % bag.lines.length]
    bag.cursor += 1
    appendLogLines(unit, [src], { replay: true })
    trimLogChannel(ch)
  }
}

function tickCeoFeed(now = Date.now()) {
  const boost = Math.min(48, Math.floor(ceoQueue.length * 4))
  const charBudget = CEO_CHARS_PER_TICK + boost
  let cur = engine.ceoFeed[engine.ceoFeed.length - 1]
  if (cur && (cur.shownChars ?? 0) < cur.text.length) {
    const shown = cur.shownChars ?? 0
    cur.shownChars = Math.min(cur.text.length, shown + charBudget)
    return
  }
  if (!ceoQueue.length) {
    // 无新派单：从历史池循环刷，主 Agent 区域不停滚
    if (!ceoArchive.length) return
    if (now - ceoReplayAt < CEO_REPLAY_GAP_MS) return
    ceoReplayAt = now
    const src = ceoArchive[ceoReplayCursor % ceoArchive.length]
    ceoReplayCursor = (ceoReplayCursor + 1) % ceoArchive.length
    if (!src) return
    ceoQueue.push({
      id: ++lineSeq,
      text: src.text,
      ts: Date.now(),
      taskId: src.taskId || '',
      parcel: src.parcel || '',
      toAgent: src.toAgent || '',
    })
  }
  const next = ceoQueue.shift()
  cur = reactive({ ...next, shownChars: 0 })
  engine.ceoFeed.push(cur)
  if (engine.ceoFeed.length > MAX_CEO_FEED) {
    engine.ceoFeed.splice(0, engine.ceoFeed.length - MAX_CEO_FEED)
  }
  cur.shownChars = Math.min(cur.text.length, charBudget)
}

function refreshCounts() {
  let units = 0
  let lines = 0
  for (const ch of Object.values(engine.channels)) {
    units += ch.queue.length
    for (const u of ch.revealQueue) lines += logPendingLines(u)
    for (const u of ch.entries) {
      if (!ch.revealQueue.includes(u)) lines += logPendingLines(u)
    }
  }
  lines += ceoQueue.length
  for (const f of engine.ceoFeed) {
    lines += Math.max(0, f.text.length - (f.shownChars ?? f.text.length))
  }
  engine.queuedUnits = units
  engine.pendingLines = lines
}

function tick() {
  engine.tick += 1
  const now = Date.now()
  if (!engine.paused) {
    if (BOOTH_MODE) tickBoothCarousel(now)
    tickCeoFeed(now)
    for (const ch of Object.values(engine.channels)) {
      if (ch.kind === 'log') tickLogChannel(ch)
      else tickImageChannel(ch, now)
    }
    rollIdleLogChannels(now)
    tickLogScroll(now)
  }
  refreshCounts()
}

let timer = null

export function startEngine() {
  if (timer) return
  timer = setInterval(tick, TICK_MS)
}

export function stopEngine() {
  clearInterval(timer)
  timer = null
}

/** 页面不可见时冻结推进，回来继续（不丢缓冲） */
export function bindVisibility() {
  document.addEventListener('visibilitychange', () => {
    // setInterval 在后台页签会被浏览器节流，这里只需保证恢复时立即补一拍
    if (!document.hidden) tick()
  })
}
