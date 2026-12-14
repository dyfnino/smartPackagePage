/**
 * 展台模式：每列维护最近 K 票，队首为空时在 K 票间轮播，减少空屏。
 * 仅前端展示逻辑，不改后端。
 */
import { reactive } from 'vue'
import { DOCK_AGENTS } from '../constants/agents.js'

const truthy = v => ['1', 'true', 'yes', 'on'].includes(String(v || '').toLowerCase())

/** 默认开启（可用 VITE_BOOTH_MODE=0 关闭） */
export const BOOTH_MODE = import.meta.env.VITE_BOOTH_MODE == null
  ? true
  : truthy(import.meta.env.VITE_BOOTH_MODE)

/** 与「最近处理」环一致：默认循环 15 票 */
export const BOOTH_K = Math.min(30, Math.max(2, Number(import.meta.env.VITE_BOOTH_K) || 15))
/** 展台轮换间隔（略大于单图最短停留，保证每票能看清） */
export const BOOTH_DWELL_MS = Math.max(
  3000,
  Number(import.meta.env.VITE_BOOTH_DWELL_MS) || 4500,
)

function makeRing() {
  return { taskIds: [], index: 0, lastSwitch: 0 }
}

/** @type {Record<string, { taskIds: string[], index: number, lastSwitch: number }>} */
export const boothRings = reactive(
  Object.fromEntries(DOCK_AGENTS.map(a => [a.id, makeRing()])),
)

export function noteBoothTask(agentId, taskId) {
  if (!BOOTH_MODE || !agentId || !taskId) return
  const ring = boothRings[agentId]
  if (!ring) return
  const id = String(taskId).trim()
  const isNewHead = ring.taskIds[0] !== id
  ring.taskIds = [id, ...ring.taskIds.filter(t => t !== id)].slice(0, BOOTH_K)
  // 新票置顶并立刻展示，再按 dwell 轮播其余最近票
  if (isNewHead) {
    ring.index = 0
    ring.lastSwitch = Date.now()
  } else if (ring.index >= ring.taskIds.length) {
    ring.index = 0
  }
}

export function seedBoothFromQueue(agentId, items, limit = BOOTH_K) {
  if (!BOOTH_MODE || !items?.length) return
  for (const it of items.slice(0, limit)) {
    if (it?.task_id) noteBoothTask(agentId, String(it.task_id))
  }
}

/** 队首为空时的展台轮播票；有 live focus 时由 displayEngine 优先用 focusTaskId */
export function boothCarouselTaskId(agentId) {
  const ring = boothRings[agentId]
  if (!ring?.taskIds.length) return ''
  const i = ring.index % ring.taskIds.length
  return ring.taskIds[i] || ''
}

export function tickBoothCarousel(now = Date.now()) {
  if (!BOOTH_MODE) return
  for (const a of DOCK_AGENTS) {
    const ring = boothRings[a.id]
    if (!ring || ring.taskIds.length < 2) continue
    if (now - ring.lastSwitch < BOOTH_DWELL_MS) continue
    ring.index = (ring.index + 1) % ring.taskIds.length
    ring.lastSwitch = now
  }
}

export function boothTaskIdsForAgent(agentId) {
  if (!BOOTH_MODE) return []
  return [...(boothRings[agentId]?.taskIds || [])]
}

export function allBoothTaskIds() {
  const s = new Set()
  if (!BOOTH_MODE) return s
  for (const a of DOCK_AGENTS) {
    for (const id of boothRings[a.id]?.taskIds || []) s.add(id)
  }
  return s
}