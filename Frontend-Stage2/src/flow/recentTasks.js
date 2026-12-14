/**
 * 最近处理任务环：接入成功后写入，大屏循环展示最近 RECENT_LIMIT 票。
 * 仅前端状态，不改后端。
 */
import { reactive } from 'vue'
import { DOCK_AGENTS } from '../constants/agents.js'
import { noteBoothTask, boothRings } from './boothDisplay.js'

export const RECENT_LIMIT = Math.min(
  30,
  Math.max(5, Number(import.meta.env.VITE_RECENT_TASKS) || 15),
)

export const recentState = reactive({
  taskIds: [],
  lastTaskId: '',
  pushed: 0,
})

/** 接入成功后登记；各 Agent 展台环同步，便于循环展示 */
export function pushRecentTask(taskId, info = {}) {
  const id = String(taskId || '').trim()
  if (!id) return false
  recentState.taskIds = [id, ...recentState.taskIds.filter(t => t !== id)].slice(0, RECENT_LIMIT)
  recentState.lastTaskId = id
  recentState.pushed += 1
  for (const a of DOCK_AGENTS) {
    if (a.id === 'A7') continue
    noteBoothTask(a.id, id)
  }
  return true
}

export function recentTaskIds() {
  return [...recentState.taskIds]
}

/** 把 recent 列表写回各列 booth 环（保持同一顺序） */
export function syncRecentToBooth() {
  const ids = recentState.taskIds
  if (!ids.length) return
  for (const a of DOCK_AGENTS) {
    if (a.id === 'A7') continue
    const ring = boothRings[a.id]
    if (!ring) continue
    ring.taskIds = [...ids]
    if (ring.index >= ring.taskIds.length) ring.index = 0
  }
}

export function recentStatusHint() {
  const n = recentState.taskIds.length
  if (!n) return ''
  return `循环展示最近 ${n}/${RECENT_LIMIT} 票`
}
