import { api } from './client'
import { srcForDisplayUrl } from './imageSrc'

export { srcForDisplayUrl }

export function pickHttpUrl(u) {
  const s = String(u || '').trim()
  if (!s || s === '***') return ''
  if (s.startsWith('http://') || s.startsWith('https://')) return s
  return ''
}

export function mapXrayObjects(raw) {
  return (raw?.objects || []).map((o, i) => ({
    id: o.object_id || `o${i}`,
    label: o.label || o.category,
    category: o.category,
    bbox_x: o.bbox?.x ?? o.bbox_x,
    bbox_y: o.bbox?.y ?? o.bbox_y,
    bbox_w: o.bbox?.w ?? o.bbox_w,
    bbox_h: o.bbox?.h ?? o.bbox_h,
    confidence: o.confidence,
    count: o.count,
    zoom_recheck: o.zoom_recheck,
  }))
}

/** 从任务详情 / ingest / 证据链拼出可展示的 X 光地址 */
export async function resolveTaskMedia(taskId, hint = {}) {
  const [detail, ingest, xrayFinding, evidence] = await Promise.all([
    api.get(`/api/v1/tasks/${taskId}`).catch(() => null),
    api.get(`/api/v1/tasks/${taskId}/ingest`).catch(() => null),
    api.get(`/api/v1/xray-findings/${taskId}`).catch(() => null),
    api.get(`/api/v1/tasks/${taskId}/evidence`).catch(() => null),
  ])

  const task = detail?.task || {}
  const items = evidence?.items || []

  let imageUrl =
    pickHttpUrl(hint.imageUrl)
    || pickHttpUrl(task.image_url)
    || pickHttpUrl(detail?.image_url)
    || pickHttpUrl(ingest?.meta?.final_url)
    || pickHttpUrl(ingest?.ingest?.final_url)
    || ''
  if (!imageUrl) {
    for (const ev of items) {
      const u = pickHttpUrl(ev.source_url || ev.url) || pickHttpUrl(ev.path)
      if (u) {
        imageUrl = u
        break
      }
    }
  }

  const xrayRaw = xrayFinding || detail?.xray || {}
  const imageKey = task.image_path || ingest?.image_key || ''
  const title = task.barcode || taskId

  return {
    title,
    taskStatus: task.status,
    imageUrl,
    displayImageUrl: srcForDisplayUrl(imageUrl),
    imageKey,
    xrayRaw,
    objects: mapXrayObjects(xrayRaw),
    task,
    detail,
    workOrder: detail?.work_order || null,
    verify: detail?.verify || null,
  }
}

/**
 * 演示与时间线共用：快路径列表 hint + xray，慢路径四路详情
 * @param {string} [taskId]
 * @param {{ hintImageUrl?: string, taskIdFromQuery?: string }} opts
 */
export async function loadTaskMedia(taskId, opts = {}) {
  let tid = taskId || opts.taskIdFromQuery
  let hintUrl = pickHttpUrl(opts.hintImageUrl)
  let title = tid || ''

  if (!tid) {
    const list = await api.get('/api/v1/tasks', { limit: 1 })
    const hit = list?.items?.[0]
    if (!hit?.task_id) return null
    tid = hit.task_id
    hintUrl = hintUrl || pickHttpUrl(hit.image_url)
    title = hit.barcode || tid
  }

  let xrayRaw = {}
  try {
    xrayRaw = await api.get(`/api/v1/xray-findings/${tid}`)
  } catch { /* 404 */ }

  let imageUrl = hintUrl
  let taskStatus = null
  let workOrder = null
  let verify = null
  if (!imageUrl) {
    const full = await resolveTaskMedia(tid, { imageUrl: opts.hintImageUrl }).catch(() => null)
    if (full) {
      imageUrl = full.imageUrl || ''
      title = full.title || title
      taskStatus = full.taskStatus
      workOrder = full.workOrder || null
      verify = full.verify || null
      if (full.xrayRaw?.objects?.length) xrayRaw = full.xrayRaw
    }
  } else {
    const detail = await api.get(`/api/v1/tasks/${tid}`).catch(() => null)
    if (detail) {
      taskStatus = detail?.task?.status ?? taskStatus
      title = detail?.task?.barcode || title
      workOrder = detail?.work_order || null
      verify = detail?.verify || null
    }
  }

  return {
    taskId: tid,
    title,
    taskStatus,
    imageUrl,
    displayImageUrl: srcForDisplayUrl(imageUrl),
    xrayRaw,
    objects: mapXrayObjects(xrayRaw),
    workOrder,
    verify,
  }
}

/** @deprecated 使用 loadTaskMedia */
export async function fetchDemoTaskMedia() {
  return loadTaskMedia()
}