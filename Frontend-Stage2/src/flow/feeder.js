import { reactive } from 'vue'
import {
  loadManifest, sliceBatch, loadManifestCursor, saveManifestCursor, manifestFetchPath,
} from '../api/manifest.js'
import { ingestBatchAndWait, runDemoPackageIngest } from '../api/ingest.js'
import { pushRecentTask, recentStatusHint, RECENT_LIMIT } from './recentTasks.js'

/**
 * 持续接入器：点「开始运行」后，按 list.txt 游标推送后台；
 * 默认 POST /api/v1/ingest/demo-package；成功票进入「最近 15」循环展示池。
 */

const BATCH_SIZE = Math.max(1, Number(import.meta.env.VITE_FEEDER_BATCH) || 1)
const GAP_MS = Math.max(400, Number(import.meta.env.VITE_FEEDER_GAP_MS) || 800)
const ERROR_BACKOFF_MS = 4000
/** 清单推送：提交后只短等 task_id，不等整条流水线结束，否则顶栏会停在同一票 */
const SUBMIT_TIMEOUT_MS = 45000
const TASK_WAIT_MS = 12000

const recentPushed = []

function notePushed(packageNo, lineNo) {
  const pkg = String(packageNo || '').trim()
  if (!pkg) return
  recentPushed.unshift({ packageNo: pkg, lineNo })
  if (recentPushed.length > 15) recentPushed.length = 15
}

function pushedTail() {
  return recentPushed.slice(0, 6).map(x => `#${x.lineNo || '?'}…${String(x.packageNo).slice(-6)}`).join(' ')
}

const FEEDER_INGEST_MODE = String(import.meta.env.VITE_FEEDER_INGEST_MODE || 'demo-package').toLowerCase()

const MUTATE_BARCODE_FOR_DEDUP = ['1', 'true', 'yes'].includes(
  String(import.meta.env.VITE_FEEDER_MUTATE_BARCODE || '').toLowerCase(),
)

function ingestBarcode(manifestBarcode, parcelId, idx, stamp) {
  const bc = String(manifestBarcode || parcelId).trim()
  if (!MUTATE_BARCODE_FOR_DEDUP) return bc
  const seq = String((stamp * 10 + idx) % 1000000).padStart(6, '0')
  return bc.length >= 6 ? bc.slice(0, -6) + seq : `${bc}${seq}`
}

export const feederState = reactive({
  running: false,
  statusLine: '',
  submitted: 0,
  cursor: loadManifestCursor(),
  manifestRows: 0,
})

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function createFeeder({ onError, onTask } = {}) {
  let manifest = null

  async function ensureManifest() {
    // 每次批次前重载 list.txt，改清单后不必重启前端
    manifest = await loadManifest({ url: manifestFetchPath() })
    feederState.manifestRows = manifest.rows.length
    if (!manifest.rows.length) {
      throw new Error('list.txt 为空：请每行写一个包裹号后保存')
    }
    if (feederState.cursor >= manifest.rows.length) {
      feederState.cursor = 0
      saveManifestCursor(0)
      feederState.statusLine = `list.txt 已推完一轮（${manifest.rows.length} 行），从头循环`
    }
  }

  function rememberTask(taskId, meta = {}) {
    if (!taskId) return
    pushRecentTask(taskId, meta)
    onTask?.(taskId, meta)
  }

  async function submitDemoSlice(slice) {
    const results = []
    const taskIds = []
    for (let idx = 0; idx < slice.length; idx += 1) {
      const r = slice[idx]
      const packageNo = String(r.parcelId || r.barcode || '').trim()
      if (!packageNo) {
        const msg = `清单第 ${r.lineNo} 行缺少 barcode/parcel_id，已跳过`
        feederState.statusLine = msg
        onError?.(Object.assign(new Error(msg), { code: 'MANIFEST_PARCEL_REQUIRED' }))
        continue
      }
      notePushed(packageNo, r.lineNo)
      const pos = `list.txt ${feederState.cursor + idx + 1}/${feederState.manifestRows || '?'}`
      feederState.statusLine = `推送中 ${pos} · 已连续 ${recentPushed.length} 票 · ${pushedTail()}`
      try {
        const ready = await runDemoPackageIngest(packageNo, {
          submitTimeoutMs: SUBMIT_TIMEOUT_MS,
          timeoutMs: TASK_WAIT_MS,
          onPhase: (phase, pkg) => {
            if (phase === 'submit') {
              feederState.statusLine = `推送中 ${pos} · ${pkg} · 最近 ${pushedTail()}`
            }
          },
        })
        results.push({ index: idx, taskId: ready.taskId, outcome: ready.outcome, packageNo })
        if (ready.taskId) {
          taskIds.push(ready.taskId)
          rememberTask(ready.taskId, { packageNo, outcome: ready.outcome })
        }
      } catch (e) {
        results.push({ index: idx, error: e, barcode: packageNo })
        onError?.(e)
      }
    }
    return { results, taskIds }
  }

  async function submitUrlSlice(slice) {
    const stamp = Math.floor(Date.now() / 1000)
    const rows = []
    for (let idx = 0; idx < slice.length; idx += 1) {
      const r = slice[idx]
      const parcelId = String(r.parcelId || r.barcode || '').trim()
      if (!parcelId) {
        const msg = `清单第 ${r.lineNo} 行缺少 barcode/parcel_id，已跳过（避免无申报僵尸 RUNNING）`
        feederState.statusLine = msg
        onError?.(Object.assign(new Error(msg), { code: 'MANIFEST_PARCEL_REQUIRED' }))
        continue
      }
      rows.push({
        imageUrl: r.imageUrl,
        barcode: ingestBarcode(r.barcode, parcelId, idx, stamp),
        parcelId,
        station: r.station,
      })
    }
    if (!rows.length) return { results: [], taskIds: [] }
    const out = await ingestBatchAndWait(rows, {
      onItemProgress: (idx, o) => {
        feederState.statusLine = `接入 ${idx + 1}/${slice.length} · ${o.task_id || o.status || '…'}`
        if (o?.task_id) rememberTask(o.task_id, { packageNo: rows[idx]?.parcelId })
      },
    })
    for (const id of out.taskIds || []) rememberTask(id)
    return out
  }

  async function loop() {
    const useDemoPackage = FEEDER_INGEST_MODE !== 'url'
    while (feederState.running) {
      try {
        await ensureManifest()
        const { slice, nextOffset } = sliceBatch(manifest.rows, {
          offset: feederState.cursor,
          batchSize: BATCH_SIZE,
          onlySelected: true,
        })
        if (!slice.length) {
          feederState.cursor = 0
          saveManifestCursor(0)
          continue
        }
        const mode = useDemoPackage
          ? `list.txt → demo-package · 循环展示最近 ${RECENT_LIMIT} 票`
          : (MUTATE_BARCODE_FOR_DEDUP ? '改写条码刷新建单' : '原始条码（24h 去重）')
        feederState.statusLine = `本批 ${slice.length} 条（行 ${feederState.cursor + 1}/${manifest.rows.length} · ${mode}）…`

        const { taskIds, results } = useDemoPackage
          ? await submitDemoSlice(slice)
          : await submitUrlSlice(slice)

        feederState.cursor = nextOffset
        saveManifestCursor(nextOffset)
        feederState.submitted += results.length
        const failed = results.filter(r => r.error).length
        const dedup = results.filter(r => r.outcome?.result === 'DEDUP').length
        const hint = recentStatusHint()
        const tail = pushedTail()
        feederState.statusLine = `已推 ${nextOffset}/${manifest.rows.length} · 本批 ${taskIds.length} 个 task${dedup ? `，${dedup} 条 DEDUP` : ''}${failed ? `，${failed} 条失败` : ''} · 累计 ${feederState.submitted}${hint ? ` · ${hint}` : ''}${tail ? ` · 最近 ${tail}` : ''}`
      } catch (e) {
        const msg = e?.message || String(e)
        feederState.statusLine = `接入异常：${msg}`
        onError?.(e)
        await sleep(ERROR_BACKOFF_MS)
      }
      if (feederState.running) await sleep(GAP_MS)
    }
  }

  function start() {
    if (feederState.running) return
    feederState.running = true
    feederState.statusLine = FEEDER_INGEST_MODE === 'url'
      ? '启动持续接入（图像 URL）…'
      : `开始推送 list.txt → 后台，前端循环展示最近 ${RECENT_LIMIT} 票…`
    void loop()
  }

  function stop() {
    feederState.running = false
    feederState.statusLine = '已停止接入（后台在处理的任务仍会继续）'
  }

  return { start, stop }
}