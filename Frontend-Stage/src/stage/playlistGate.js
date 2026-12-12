import { api } from '../api/client'

const RUNNING_LIKE = new Set(['RUNNING', 'REVIEW', 'WAIT_HUMAN', 'DONE', 'PASSED', 'FAILED', 'BLOCKED'])

export function timelineHasIngestOrA2(items) {
  return (items || []).some(it => {
    const et = String(it.event_type || it.type || '').toUpperCase()
    const actor = String(it.actor || it.agent_id || it.agent || '').toUpperCase()
    if (et === 'INGEST') return true
    if (actor === 'A2' || /^A2[-_]/.test(actor)) return true
    if (et.includes('XRAY') || et.includes('DETECT')) return true
    return false
  })
}

/**
 * 连播切条前：至少展示 minMs，且任务 RUNNING（或同类进行中）或时间线含 INGEST/A2
 * @param {string} taskId
 * @param {{ minMs?: number, timeoutMs?: number, pollMs?: number, startedAt?: number }} opts
 */
export async function waitForTaskShowReady(taskId, opts = {}) {
  const minMs = opts.minMs ?? 30000
  const timeoutMs = opts.timeoutMs ?? 180000
  const pollMs = opts.pollMs ?? 2000
  const startedAt = opts.startedAt ?? Date.now()
  const deadline = startedAt + timeoutMs

  for (;;) {
    const elapsed = Date.now() - startedAt
    const [detail, tl] = await Promise.all([
      api.get(`/api/v1/tasks/${encodeURIComponent(taskId)}`).catch(() => null),
      api.get(`/api/v1/tasks/${encodeURIComponent(taskId)}/timeline`).catch(() => null),
    ])
    const status = String(detail?.task?.status || '').toUpperCase()
    const items = tl?.items || []
    const contentReady = RUNNING_LIKE.has(status) || timelineHasIngestOrA2(items)
    const minElapsed = elapsed >= minMs

    if (minElapsed && contentReady) return { status, timelineCount: items.length }
    if (Date.now() >= deadline) {
      return { status, timelineCount: items.length, timedOut: true }
    }
    await new Promise(r => setTimeout(r, pollMs))
  }
}