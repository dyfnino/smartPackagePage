import { api } from './client'

const TERMINAL = new Set(['SUCCESS', 'DEDUP', 'RESCAN', 'FAILED', 'REJECTED'])

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** @typedef {{ barcode?: string, task_id?: string, status?: string, result?: string, reason_code?: string, ingest_id?: string, message?: string }} IngestOutcome */

/**
 * 单条图像 URL 接入（4.2 items[]）
 * @param {{ imageUrl: string, barcode?: string, parcelId?: string, station?: string, sourceTag?: string }} opts
 */
export async function submitIngestItem({ imageUrl, barcode, parcelId, station, sourceTag = 'prod' }) {
  const url = String(imageUrl || '').trim()
  if (!url) throw Object.assign(new Error('图像 URL 必填'), { code: 'IMAGE_URL_REQUIRED' })
  const idempotency_key = crypto.randomUUID()
  const item = { image_url: url }
  if (barcode?.trim()) item.barcode = barcode.trim()
  if (parcelId?.trim()) item.parcel_id = parcelId.trim()
  if (station?.trim()) item.station = station.trim()
  const data = await api.post('/api/v1/ingest', {
    source_tag: sourceTag,
    idempotency_key,
    items: [item],
  }, { idem: true })
  /** @type {IngestOutcome} */
  const outcome = data?.results?.[0]
  if (!outcome) throw new Error('接入未返回结果')
  return { batch: data, outcome, imageUrl: url }
}

export function getIngest(ingestId) {
  return api.get(`/api/v1/ingest/${encodeURIComponent(ingestId)}`)
}

/** async 受理无 ingest_id；ingest/records 接口按时间升序分页，易拿不到新记录 → 以任务列表为准 */
/** 任务列表按时间倒序；同条码取最近一条（含去重复用原 task） */
async function findTaskIdByBarcode(barcode) {
  const norm = String(barcode || '').trim().toUpperCase()
  if (!norm) return null
  const { items } = await api.page('/api/v1/tasks', { limit: 50, source_tag: 'prod' }, { maxItems: 150 })
  const hit = (items || []).find(t => String(t.barcode || '').toUpperCase() === norm)
  return hit?.task_id || null
}

async function discoverIngestId({ barcode, sinceMs }) {
  const taskId = await findTaskIdByBarcode(barcode)
  if (taskId) return { taskId, ingestId: null }
  const since = sinceMs || Date.now() - 180000
  const { items } = await api.page('/api/v1/ingest/records', { limit: 50 }, { maxItems: 200 })
  const normBc = barcode ? String(barcode).trim().toUpperCase() : ''
  const rows = (items || []).filter(r => {
    const ts = r.ts ? Date.parse(r.ts) : 0
    if (!ts || ts < since) return false
    if (normBc) return String(r.barcode || '').toUpperCase() === normBc
    return !TERMINAL.has(r.result || '')
  })
  rows.sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))
  const ingestId = rows[0]?.ingest_id || null
  return { taskId: rows[0]?.task_id || null, ingestId }
}

function outcomeFromRecord(full) {
  const rec = full?.record || {}
  return {
    barcode: rec.barcode,
    task_id: rec.task_id,
    status: full?.state || rec.status,
    result: rec.result,
    reason_code: rec.reason_code,
    ingest_id: full?.ingest_id || rec.ingest_id,
    message: rec.message,
  }
}

/**
 * 轮询直到有 task_id 且进入终态（或超时）
 * @param {{ ingestId?: string, initial: IngestOutcome, timeoutMs?: number, intervalMs?: number, onTick?: (o: IngestOutcome) => void }} opts
 */
export async function waitForIngestReady({
  ingestId,
  initial,
  barcode,
  submittedAt,
  timeoutMs = 120000,
  intervalMs = 1500,
  onTick,
}) {
  let last = { ...initial }
  let id = ingestId || initial.ingest_id
  if (last.task_id && (last.result === 'DEDUP' || TERMINAL.has(last.result || ''))) {
    return { taskId: last.task_id, outcome: last, ingestId: id || last.ingest_id }
  }
  const fail = () => {
    const msg = last.message || last.reason_code || '接入失败'
    throw Object.assign(new Error(msg), { code: last.reason_code, outcome: last })
  }

  const deadline = Date.now() + timeoutMs
  const since = submittedAt || Date.now()
  for (;;) {
    if (last.result === 'FAILED' || last.result === 'REJECTED') fail()

    const taskHit = last.task_id || await findTaskIdByBarcode(barcode)
    if (taskHit) {
      last = { ...last, task_id: taskHit }
      if (TERMINAL.has(last.result || '') || last.result === 'ACCEPTED' || !last.result) {
        return {
          taskId: taskHit,
          outcome: { ...last, task_id: taskHit, result: last.result || 'SUCCESS' },
          ingestId: id || last.ingest_id,
          pending: !TERMINAL.has(last.result || '') && last.result !== 'DEDUP',
        }
      }
    }

    if (last.task_id && TERMINAL.has(last.result || '')) {
      return { taskId: last.task_id, outcome: last, ingestId: id || last.ingest_id }
    }

    if (Date.now() >= deadline) {
      if (taskHit || last.task_id) {
        const tid = taskHit || last.task_id
        return { taskId: tid, outcome: { ...last, task_id: tid }, ingestId: id || last.ingest_id, pending: true }
      }
      throw new Error('接入超时（下载或建任务未完成），可稍后点「刷新任务」')
    }

    if (!id) {
      const disc = await discoverIngestId({ barcode, sinceMs: since - 5000 })
      id = disc.ingestId
      if (disc.taskId && !last.task_id) {
        last = { ...last, task_id: disc.taskId }
      }
    }

    await sleep(intervalMs)
    if (id || last.ingest_id) {
      const full = await getIngest(id || last.ingest_id)
      id = id || full?.ingest_id
      last = outcomeFromRecord(full)
      onTick?.(last)
    } else {
      onTick?.(last)
    }
  }
}

/**
 * 批量接入（≤500）
 * @param {Array<{ imageUrl: string, barcode?: string, parcelId?: string, station?: string, scanTime?: string }>} rows
 */
export async function submitIngestBatch(rows, { sourceTag = 'prod' } = {}) {
  if (!rows?.length) throw new Error('批量接入至少 1 条')
  if (rows.length > 500) throw Object.assign(new Error('单次最多 500 条'), { code: 'INGEST_BATCH_TOO_LARGE' })
  const idempotency_key = crypto.randomUUID()
  const items = rows.map((r, i) => {
    const image_url = String(r.imageUrl || '').trim()
    if (!image_url) throw Object.assign(new Error('存在空的 image_url'), { code: 'IMAGE_URL_REQUIRED' })
    const item = { image_url }
    const barcode = r.barcode?.trim() || ''
    const parcelId = r.parcelId?.trim() || ''
  // 运维清单会改写 barcode 做去重：必须带 parcel_id（原始包裹码），否则④/工单易卡 RUNNING
    if (barcode && !parcelId) {
      throw Object.assign(
        new Error(`第 ${i + 1} 条有 barcode 但缺少 parcelId/parcel_id`),
        { code: 'PARCEL_ID_REQUIRED' },
      )
    }
    if (barcode) item.barcode = barcode
    if (parcelId) item.parcel_id = parcelId
    if (r.station?.trim()) item.station = r.station.trim()
    if (r.scanTime?.trim()) item.scan_time = r.scanTime.trim()
    return item
  })
  const data = await api.post('/api/v1/ingest', {
    source_tag: sourceTag,
    idempotency_key,
    items,
  }, { idem: true })
  return { data, idempotency_key, outcomes: data?.results || [] }
}

/** 批量提交并等待每条 task_id（失败项返回 error，不中断其它） */
export async function ingestBatchAndWait(rows, hooks = {}) {
  const submittedAt = Date.now()
  const { outcomes } = await submitIngestBatch(rows, { sourceTag: hooks.sourceTag || 'prod' })
  hooks.onBatchSubmitted?.(outcomes)
  const concurrency = Math.min(4, Math.max(1, hooks.concurrency ?? 4))
  const settled = []
  for (let i = 0; i < outcomes.length; i += concurrency) {
    const chunk = outcomes.slice(i, i + concurrency)
    const part = await Promise.all(chunk.map((initial, j) => {
      const idx = i + j
      return waitForIngestReady({
        ingestId: initial.ingest_id,
        initial,
        barcode: rows[idx]?.barcode,
        submittedAt,
        timeoutMs: hooks.timeoutMs ?? 180000,
        intervalMs: hooks.intervalMs ?? 2000,
        onTick: o => hooks.onItemProgress?.(idx, o),
      })
      .then(ready => ({
        index: idx,
        taskId: ready.taskId,
        imageUrl: rows[idx]?.imageUrl,
        outcome: ready.outcome,
        pending: ready.pending,
      }))
        .catch(e => ({
          index: idx,
          error: e,
          barcode: rows[idx]?.barcode,
        }))
    }))
    settled.push(...part)
  }
  const taskIds = taskIdsFromBatchResults(settled, rows.length)
  return { results: settled, taskIds }
}

/** 按清单行序保留 task_id（每行一条；失败行跳过） */
export function taskIdsFromBatchResults(results, rowCount) {
  const ids = []
  for (let i = 0; i < rowCount; i++) {
    const hit = results.find(r => r.index === i && r.taskId)
    if (hit?.taskId) ids.push(hit.taskId)
  }
  return ids
}

/**
 * 总览演示同源：只传包裹号 → 后端 CXIIMS §11.5 申报 + §11.6 X 光 → IngestService.submit
 * @param {string} packageNo
 */
export async function submitDemoPackage(packageNo, { timeoutMs } = {}) {
  const pkg = String(packageNo || '').trim()
  if (!pkg) throw Object.assign(new Error('packageNo（包裹号）必填'), { code: 'PACKAGE_NO_REQUIRED' })
  return api.post('/api/v1/ingest/demo-package', { packageNo: pkg }, { idem: true, timeoutMs })
}

export async function ingestDemoPackageAndWait(packageNo, hooks = {}) {
  const submittedAt = Date.now()
  const data = await submitDemoPackage(packageNo, { timeoutMs: hooks.submitTimeoutMs })
  hooks.onSubmitted?.(data)
  const barcode = String(packageNo).trim()
  /** @type {IngestOutcome} */
  const initial = data?.results?.[0] || { barcode, result: data?.accepted ? 'ACCEPTED' : undefined }
  const ready = await waitForIngestReady({
    ingestId: initial.ingest_id,
    initial,
    barcode,
    submittedAt,
    timeoutMs: hooks.timeoutMs ?? 180000,
    intervalMs: hooks.intervalMs ?? 900,
    onTick: hooks.onProgress,
  })
  return { ...ready, packageNo: barcode, demoPayload: data }
}

/** 单票 / 清单批量共用：demo-package 提交 + 等 task_id（与监控台「演示」一致） */
export function summarizeDemoPackageReady(ready) {
  return [
    ready.taskId ? `task ${ready.taskId}` : '已受理',
    ready.demoPayload?.package?.goods_lines != null
      ? `${ready.demoPayload.package.goods_lines} 行申报`
      : '',
  ].filter(Boolean).join(' · ')
}

/**
 * @param {string} packageNo
 * @param {{ onPhase?: (phase: 'submit'|'progress'|'done', pkg: string, payload?: object) => void, onProgress?: (o: IngestOutcome) => void, timeoutMs?: number, intervalMs?: number }} [hooks]
 */
export async function runDemoPackageIngest(packageNo, hooks = {}) {
  const pkg = String(packageNo || '').trim()
  if (!pkg) throw Object.assign(new Error('packageNo（包裹号）必填'), { code: 'PACKAGE_NO_REQUIRED' })
  hooks.onPhase?.('submit', pkg)
  const ready = await ingestDemoPackageAndWait(pkg, {
    timeoutMs: hooks.timeoutMs,
    submitTimeoutMs: hooks.submitTimeoutMs,
    intervalMs: hooks.intervalMs,
    onProgress: o => {
      hooks.onPhase?.('progress', pkg, o)
      hooks.onProgress?.(o)
    },
  })
  hooks.onPhase?.('done', pkg, ready)
  return ready
}

/** 提交 + 等待，供顶栏「接入图像」使用 */
export async function ingestImageAndWait(fields, hooks = {}) {
  const submittedAt = Date.now()
  const { outcome, imageUrl } = await submitIngestItem(fields)
  hooks.onSubmitted?.(outcome)
  const ready = await waitForIngestReady({
    ingestId: outcome.ingest_id,
    initial: outcome,
    barcode: fields.barcode,
    submittedAt,
    onTick: hooks.onProgress,
  })
  return { ...ready, imageUrl }
}