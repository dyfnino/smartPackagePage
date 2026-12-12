<template>
  <div class="stage-topbar">
    <h1>多智能体编排调度中心</h1>
    <span class="meta">
      {{ focusLabel }}
      <span v-if="mediaStatusLabel"> · {{ mediaStatusLabel }}</span>
      <span v-if="queueLabel"> · 队列 {{ queueLabel }}</span>
      <span v-if="manifestIngestNote"> · {{ manifestIngestNote }}</span>
      <span v-if="playlistStatus"> · {{ playlistStatus }}</span>
      <span v-if="extraRuns > 0"> · +{{ extraRuns }} 条进行中</span>
      · SSE + 轮询
    </span>
    <button
      class="btn"
      :disabled="playlistBusy || ingestBusy"
      @click="startPlaylist"
    >连播 (P)</button>
    <button class="btn" :disabled="demoBusy || ingestBusy" @click="demoCue">演示 (D)</button>
    <button class="btn" :disabled="ingestBusy || manifestBusy" @click="openIngestDialog">接入图像</button>
    <button class="btn" :disabled="ingestBusy || manifestBusy" @click="openManifestDialog">清单批次</button>
    <button class="btn primary" :disabled="ingestBusy || manifestBusy" @click="refresh">刷新任务</button>
  </div>
  <div v-if="ingestOpen" class="ingest-overlay" @click.self="closeIngestDialog">
    <form class="ingest-dialog" @submit.prevent="submitIngest">
      <h2>接入图像</h2>
      <p class="hint">提交远程 X 光 URL，由后端下载并建任务；成功后将自动 Focus 并回放时间线（需 URL 在接入白名单内）。</p>
      <div class="ingest-field">
        <label for="ingest-url">图像 URL *</label>
        <input id="ingest-url" v-model="ingestForm.imageUrl" type="url" required autocomplete="off" placeholder="https://..." :disabled="ingestBusy" />
      </div>
      <div class="ingest-field">
        <label for="ingest-barcode">条码（可选）</label>
        <input id="ingest-barcode" v-model="ingestForm.barcode" type="text" autocomplete="off" :disabled="ingestBusy" />
      </div>
      <div class="ingest-field">
        <label for="ingest-station">站点（可选）</label>
        <input id="ingest-station" v-model="ingestForm.station" type="text" autocomplete="off" :disabled="ingestBusy" />
      </div>
      <p v-if="ingestStatusLine" class="ingest-status">{{ ingestStatusLine }}</p>
      <div class="ingest-actions">
        <button type="button" class="btn" :disabled="ingestBusy" @click="closeIngestDialog">取消</button>
        <button type="submit" class="btn primary" :disabled="ingestBusy">{{ ingestBusy ? '处理中…' : '提交接入' }}</button>
      </div>
    </form>
  </div>
  <div v-if="manifestOpen && !manifestBusy" class="ingest-overlay" @click.self="closeManifestDialog">
    <div class="ingest-dialog wide">
      <h2>清单批次接入</h2>
      <p class="hint">
        默认加载本地演示清单 <code>/demo-ingest-manifest.jsonl</code>；生产可改为 <code>/manifest-remote/…</code>（需 Vite/nginx 反代）。亦可选本地 JSONL/CSV 文件。
      </p>
      <div class="manifest-toolbar">
        <label>清单路径
          <input v-model="manifestUrl" type="text" class="manifest-path-input" :disabled="manifestBusy" style="width:min(320px,55vw)" />
        </label>
        <button type="button" class="btn" :disabled="manifestBusy || manifestReloading" @click="reloadManifest">
          {{ manifestReloading ? '拉取中…' : '刷新清单' }}
        </button>
        <label class="btn file-btn">
          本地文件
          <input type="file" accept=".jsonl,.csv,.txt,text/csv" :disabled="manifestBusy" @change="onManifestFile" />
        </label>
        <label>游标 offset <input v-model.number="manifestCursor" type="number" min="0" :disabled="manifestBusy" /></label>
        <label>本批条数 <input v-model.number="manifestBatchSize" type="number" min="1" max="500" :disabled="manifestBusy" /></label>
        <span class="meta-inline">共 {{ manifestRows.length }} 行 · 本批 {{ manifestBatchPreview.length }} 行 · {{ manifestBatchRangeLabel }}</span>
        <button type="button" class="btn" :disabled="manifestBusy" @click="resetManifestCursor">游标归零</button>
      </div>
      <div class="manifest-table-wrap">
        <table class="manifest-table">
          <thead>
            <tr>
              <th>选</th>
              <th>#</th>
              <th>条码</th>
              <th>URL</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in manifestRows" :key="row.lineNo" :class="{ 'batch-row': manifestBatchLineNos.has(row.lineNo) }">
              <td><input v-model="row.selected" type="checkbox" :disabled="manifestBusy" /></td>
              <td>{{ row.lineNo }}</td>
              <td>{{ row.barcode || '—' }}</td>
              <td class="url-cell" :title="row.imageUrl">{{ summarizeUrl(row.imageUrl) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="manifestParseErrors.length" class="manifest-errors">
        解析跳过 {{ manifestParseErrors.length }} 行：{{ manifestParseErrors.slice(0, 3).map(e => `#${e.lineNo}`).join(', ') }}
      </p>
      <p v-if="manifestStatusLine" class="ingest-status">{{ manifestStatusLine }}</p>
      <div class="ingest-actions">
        <button type="button" class="btn" :disabled="manifestBusy" @click="closeManifestDialog">取消</button>
        <button type="button" class="btn primary" :disabled="manifestBusy || !manifestBatchPreview.length" @click="submitManifestBatch">
          {{ manifestBusy ? '接入中…' : `拉取并接入本批 (${manifestBatchPreview.length})` }}
        </button>
      </div>
    </div>
  </div>
  <div v-if="error" class="error-banner">{{ error }}</div>
  <StageView
    ref="stageRef"
    :meta="agentMeta"
    :lanes="lanes"
    :toast="toast"
    :panel-media-loading="panelMediaLoading"
    @promote="onPromote"
  />
</template>
<script setup>
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import StageView from '../components/stage/StageView.vue'
import { loadTaskMedia } from '../api/taskMedia'
import { api, getAuth } from '../api/client'
import { buildRunFromTimeline } from '../domain/normalize'
import { collapseAgentVisits, visitsToCues } from '../domain/diff'
import { createStageSource } from '../api/stageSource'
import { createCueExecutor } from '../stage/cues'
import { enterDemo, exitDemo, isDemoMode } from '../stage/playbackMode'
import {
  setCueBuilder, push, interrupt, clearQueue, pauseAll, setReducedMotion, queueLength, setOnQueueEmpty,
} from '../stage/useCueQueue'
import { resolvePlaylistIds, playlistFromQuery } from '../stage/playlist'
import { ingestImageAndWait, ingestBatchAndWait } from '../api/ingest'
import {
  loadManifest, sliceBatch, loadManifestCursor, saveManifestCursor,
  manifestFetchPath, summarizeUrl, parseManifestText,
} from '../api/manifest'
import { waitForTaskShowReady } from '../stage/playlistGate'

const route = useRoute()
const stageRef = ref(null)
const agentMeta = ref({})
const lanes = ref([])
const toast = ref('')
const error = ref('')
const focusTaskId = ref(null)
const mediaStatus = ref('idle')
const panelMediaLoading = ref(false)
const demoBusy = ref(false)
const queueTick = ref(0)
const stageCtx = { activeStageId: null, doneCount: 0 }
let source = null
let toastTimer = null
let queueTimer = null
const playlistIds = ref([])
const playlistIndex = ref(0)
const playlistRunning = ref(false)
const playlistBusy = ref(false)
const focusBootNote = ref('')
let focusBootTimer = null
const ingestOpen = ref(false)
const ingestBusy = ref(false)
const ingestStatusLine = ref('')
const ingestForm = ref({
  imageUrl: '',
  barcode: '',
  station: getAuth().station || '',
})
const manifestOpen = ref(false)
const manifestBusy = ref(false)
const manifestStatusLine = ref('')
const manifestUrl = ref(manifestFetchPath())
const manifestRows = ref([])
const manifestParseErrors = ref([])
const manifestCursor = ref(loadManifestCursor())
const manifestBatchSize = ref(10)
const playlistStrictGate = ref(false)
const playlistFromManifest = ref(false)
let playlistTaskStartedAt = 0
let manifestReloadGen = 0
const manifestReloading = ref(false)
const manifestIngestNote = ref('')

const manifestBatchPreview = computed(() => {
  const { slice } = sliceBatch(manifestRows.value, {
    offset: manifestCursor.value,
    batchSize: manifestBatchSize.value,
    onlySelected: true,
  })
  return slice
})

const manifestBatchLineNos = computed(() => new Set(manifestBatchPreview.value.map(r => r.lineNo)))

const playlistStatus = computed(() => {
  if (!playlistRunning.value || !playlistIds.value.length) return ''
  const tag = playlistFromManifest.value ? '清单连播' : '连播'
  return `${tag} ${playlistIndex.value + 1}/${playlistIds.value.length}`
})

const manifestBatchRangeLabel = computed(() => {
  const total = manifestRows.value.length
  if (!total) return ''
  const off = Math.max(0, manifestCursor.value)
  const end = Math.min(total, off + manifestBatchSize.value)
  return `行 ${off + 1}–${end} / 共 ${total}`
})

const focusLabel = computed(() => {
  if (focusTaskId.value) return `Focus: ${focusTaskId.value}`
  if (focusBootNote.value) return `等待任务…（${focusBootNote.value}）`
  return '等待任务…'
})
const extraRuns = computed(() => Math.max(0, lanes.value.length - 1))
const mediaStatusLabel = computed(() => {
  if (manifestBusy.value) return '清单批次接入中'
  if (ingestBusy.value) return '接入处理中'
  const m = { idle: '', loading: '媒体加载中', ready: '媒体就绪', no_image: '无图', error: '媒体失败' }
  return m[mediaStatus.value] || ''
})
const queueLabel = computed(() => {
  queueTick.value
  return queueLength() || ''
})

function showToast(msg) {
  toast.value = msg
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 4000)
}

function buildCtx() {
  const s = stageRef.value
  if (!s) return null
  return {
    agentRefs: s.agentRefs,
    get panelEl() { return s.panelEl },
    getAgentPos: id => s.getAgentPos(id),
    edgeApi: s.edgeApi,
    get activeStageId() { return stageCtx.activeStageId },
    set activeStageId(v) { stageCtx.activeStageId = v },
    get doneCount() { return stageCtx.doneCount },
    set doneCount(v) { stageCtx.doneCount = v },
    onPanelOpen: cue => s.openPanel(cue),
    onPanelClose: () => {},
    onAgentDocked: () => {
      stageCtx.activeStageId = null
      stageRef.value?.setActive?.(null)
    },
    onStageClear: () => {
      stageCtx.activeStageId = null
      stageCtx.doneCount = 0
      stageRef.value?.setActive?.(null)
      stageRef.value?.clearChain?.()
    },
    onChainEdge: (from, to) => stageRef.value?.addChainEdge?.(from, to),
    onToast: showToast,
  }
}

function manifestHoldsStage() {
  return manifestBusy.value || manifestOpen.value
}

async function releaseManifestStageHold() {
  manifestOpen.value = false
  manifestStatusLine.value = ''
  await nextTick()
  await nextTick()
}

function onCues(list) {
  if (isDemoMode() || manifestHoldsStage()) return
  for (const c of list) push(c)
}

function stopPlaylist() {
  playlistRunning.value = false
  playlistFromManifest.value = false
}

function onPromote(taskId) {
  stopPlaylist()
  exitDemo()
  focusTaskId.value = taskId
  source?.setFocusTask(taskId)
}

let replayGen = 0

function startReplayForTask(tid, hintImageUrl) {
  if (!source || !tid || manifestHoldsStage()) return
  const gen = ++replayGen
  mediaStatus.value = 'loading'
  source.adoptFocus?.(tid)
  void withTimeout(
    source.replayTimeline(tid, { hintImageUrl: hintImageUrl || '' }),
    180000,
  ).then(n => {
    if (gen !== replayGen) return
    mediaStatus.value = n > 0 ? 'ready' : 'idle'
    if (n === 0) showToast('该任务暂无可播时间线步骤')
  }).catch(e => {
    if (gen !== replayGen) return
    mediaStatus.value = 'error'
    showToast(e?.message || '时间线加载失败')
  })
}

async function bootStageFocus() {
  focusBootNote.value = '连接任务列表'
  try {
    const list = await withTimeout(
      api.get('/api/v1/tasks', { limit: 1, source_tag: 'prod' }),
      45000,
    )
    const hit = list?.items?.[0]
    const tid = hit?.task_id
    if (!tid) {
      focusBootNote.value = '列表为空'
      return false
    }
    focusTaskId.value = tid
    focusBootNote.value = ''
    panelMediaLoading.value = true
    mediaStatus.value = 'loading'
    try {
      const primed = await source?.primeFocusTask?.(tid, { hintImageUrl: hit?.image_url })
      const extras = primed?.extras
      const steps = primed?.steps || []
      await nextTick()
      if (extras) {
        stageRef.value?.seedBootEvidence?.({ taskId: tid, extras, steps })
        mediaStatus.value = extras.imageUrl ? 'ready' : (steps.length ? 'ready' : 'no_image')
      } else {
        mediaStatus.value = 'idle'
      }
    } finally {
      panelMediaLoading.value = false
    }
    return true
  } catch (e) {
    focusBootNote.value = e?.message || '请求失败（请确认 :8080 已启动）'
    mediaStatus.value = 'error'
    showToast(focusBootNote.value)
    return false
  }
}

function scheduleFocusBootRetry() {
  clearInterval(focusBootTimer)
  let n = 0
  focusBootTimer = setInterval(async () => {
    if (focusTaskId.value || ++n > 8) {
      clearInterval(focusBootTimer)
      focusBootTimer = null
      return
    }
    await bootStageFocus()
  }, 4000)
}

function openIngestDialog() {
  if (ingestBusy.value) return
  ingestStatusLine.value = ''
  if (!ingestForm.value.station) ingestForm.value.station = getAuth().station || ''
  ingestOpen.value = true
}

function closeIngestDialog() {
  if (ingestBusy.value) return
  ingestOpen.value = false
  ingestStatusLine.value = ''
}

function formatIngestProgress(o) {
  if (!o) return '已受理，等待下载…'
  const parts = []
  if (o.status) parts.push(o.status)
  if (o.result && o.result !== 'ACCEPTED') parts.push(o.result)
  if (o.task_id) parts.push(o.task_id)
  return parts.join(' · ') || '处理中…'
}

function openManifestDialog() {
  if (manifestBusy.value || ingestBusy.value) return
  manifestStatusLine.value = ''
  manifestCursor.value = loadManifestCursor()
  interrupt()
  replayGen += 1
  pauseAll(true)
  manifestOpen.value = true
  void reloadManifest()
}

function resetManifestCursor() {
  manifestCursor.value = 0
  saveManifestCursor(0)
  manifestStatusLine.value = '游标已归零'
}

function closeManifestDialog() {
  if (manifestBusy.value) return
  manifestReloadGen += 1
  manifestReloading.value = false
  manifestOpen.value = false
  manifestStatusLine.value = ''
  pauseAll(false)
}

function applyManifestParsed(parsed) {
  manifestRows.value = parsed.rows
  manifestParseErrors.value = parsed.errors || []
  if (parsed.rows.length && manifestCursor.value >= parsed.rows.length) {
    manifestCursor.value = 0
    saveManifestCursor(0)
    manifestStatusLine.value = `已加载 ${parsed.rows.length} 行（${parsed.format}）；游标已回到 0`
    return
  }
  manifestStatusLine.value = `已加载 ${parsed.rows.length} 行（${parsed.format}）`
}

async function reloadManifest() {
  const gen = ++manifestReloadGen
  manifestReloading.value = true
  manifestStatusLine.value = '拉取清单…'
  try {
    const parsed = await withTimeout(loadManifest({ url: manifestUrl.value }), 25000)
    if (gen !== manifestReloadGen) return
    applyManifestParsed(parsed)
  } catch (e) {
    if (gen !== manifestReloadGen) return
    manifestStatusLine.value = e?.message || '清单加载失败'
    showToast(manifestStatusLine.value)
  } finally {
    if (gen === manifestReloadGen) manifestReloading.value = false
  }
}

function onManifestFile(ev) {
  const file = ev.target?.files?.[0]
  ev.target.value = ''
  if (!file || manifestBusy.value) return
  manifestStatusLine.value = `读取 ${file.name}…`
  const reader = new FileReader()
  reader.onload = () => {
    try {
      const parsed = parseManifestText(String(reader.result || ''), file.name)
      applyManifestParsed(parsed)
      manifestCursor.value = 0
      saveManifestCursor(0)
    } catch (err) {
      manifestStatusLine.value = err?.message || '文件解析失败'
      showToast(manifestStatusLine.value)
    }
  }
  reader.onerror = () => {
    manifestStatusLine.value = '文件读取失败'
    showToast(manifestStatusLine.value)
  }
  reader.readAsText(file, 'UTF-8')
}

async function submitManifestBatch() {
  if (manifestBusy.value) return
  const { slice, nextOffset } = sliceBatch(manifestRows.value, {
    offset: manifestCursor.value,
    batchSize: manifestBatchSize.value,
    onlySelected: true,
  })
  if (!slice.length) {
    showToast('本批无选中行')
    return
  }
  stopPlaylist()
  exitDemo()
  clearQueue()
  replayGen += 1
  error.value = ''
  manifestBusy.value = true
  ingestBusy.value = true
  mediaStatus.value = 'loading'
  pauseAll(true)
  manifestIngestNote.value = `接入 0/${slice.length}`
  await releaseManifestStageHold()
  showToast(`正在接入本批 ${slice.length} 条…`)
  try {
    const { taskIds, results } = await ingestBatchAndWait(
      slice.map(r => ({
        imageUrl: r.imageUrl,
        barcode: r.barcode,
        station: r.station,
      })),
      {
        onItemProgress: (idx, o) => {
          manifestIngestNote.value = `接入 ${idx + 1}/${slice.length} · ${o.task_id || o.status || '…'}`
        },
      },
    )
    const failed = results.filter(r => r.error).length
    saveManifestCursor(nextOffset)
    manifestCursor.value = nextOffset
    if (!taskIds.length) {
      const sample = results.find(r => r.error)?.error?.message || '接入未完成或条码已去重无新任务'
      throw new Error(`本批均未获得 task_id：${sample}`)
    }
    const dupNote = new Set(taskIds).size < taskIds.length ? `，${taskIds.length} 槽位含重复 task` : ''
    manifestBusy.value = false
    ingestBusy.value = false
    manifestIngestNote.value = ''
    await nextTick()
    showToast(`清单连播 ${taskIds.length} 条（提交 ${slice.length} 行${failed ? `，${failed} 失败` : ''}${dupNote}）`)
    playlistIds.value = taskIds
    playlistRunning.value = true
    playlistFromManifest.value = true
    playlistStrictGate.value = true
    playlistIndex.value = 0
    pauseAll(false)
    await playPlaylistFromIndex(0)
  } catch (e) {
    mediaStatus.value = 'error'
    const msg = e?.message || String(e)
    showToast(`清单批次失败：${msg}`)
    error.value = msg
    manifestIngestNote.value = ''
    pauseAll(false)
  } finally {
    manifestBusy.value = false
    ingestBusy.value = false
  }
}

async function submitIngest() {
  if (ingestBusy.value) return
  stopPlaylist()
  exitDemo()
  interrupt()
  error.value = ''
  ingestBusy.value = true
  ingestStatusLine.value = '提交接入…'
  mediaStatus.value = 'loading'
  try {
    const { taskId, outcome, imageUrl, pending } = await ingestImageAndWait({
      imageUrl: ingestForm.value.imageUrl,
      barcode: ingestForm.value.barcode,
      station: ingestForm.value.station,
      sourceTag: 'prod',
    }, {
      onSubmitted: o => {
        ingestStatusLine.value = formatIngestProgress(o)
        if (o.ingest_id) showToast(`已受理 ${o.ingest_id}`)
      },
      onProgress: o => { ingestStatusLine.value = formatIngestProgress(o) },
    })
    ingestOpen.value = false
    focusTaskId.value = taskId
    focusBootNote.value = ''
    stageRef.value?.resetEvidence?.(taskId)
    const dedup = outcome?.result === 'DEDUP'
    showToast(dedup ? `去重，聚焦 ${taskId}` : `接入成功 · ${taskId}`)
    if (pending) showToast('任务已建，流水线可能仍在推进')
    startReplayForTask(taskId, imageUrl)
  } catch (e) {
    mediaStatus.value = 'error'
    const msg = e?.message || String(e)
    ingestStatusLine.value = msg
    showToast(e?.code === 'RATE_LIMITED' ? `限流：${msg}` : `接入失败：${msg}`)
    if (e?.code !== 'RATE_LIMITED') error.value = msg
  } finally {
    ingestBusy.value = false
  }
}

async function refresh() {
  stopPlaylist()
  exitDemo()
  if (!focusTaskId.value) {
    await bootStageFocus()
    return
  }
  stageRef.value?.resetEvidence?.(focusTaskId.value || '')
  try {
    const list = await api.get('/api/v1/tasks', { limit: 1, source_tag: 'prod' })
    const hit = list?.items?.find(t => t.task_id === focusTaskId.value) || list?.items?.[0]
    startReplayForTask(focusTaskId.value, hit?.image_url)
  } catch {
    startReplayForTask(focusTaskId.value, '')
  }
}

watch(focusTaskId, (id, prev) => {
  if (id && id !== prev) stageRef.value?.resetEvidence?.(id)
})

watch(manifestOpen, open => {
  if (open) {
    interrupt()
    replayGen += 1
    pauseAll(true)
  } else if (!manifestBusy.value) {
    pauseAll(false)
  }
})

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('请求超时')), ms)),
  ])
}

async function playPlaylistFromIndex(startIdx) {
  const ids = playlistIds.value
  let i = startIdx
  while (i < ids.length) {
    const tid = ids[i]
    exitDemo()
    interrupt()
    pauseAll(false)
    paused = false
    playlistTaskStartedAt = Date.now()
    focusTaskId.value = tid
    stageRef.value?.resetEvidence?.(tid)
    mediaStatus.value = 'loading'
    let n = 0
    try {
      source.adoptFocus?.(tid)
      n = await withTimeout(source.replayTimeline(tid, {}), 180000)
    } catch (e) {
      mediaStatus.value = 'error'
      showToast(`连播失败 ${tid}`)
      error.value = e?.message || String(e)
      playlistRunning.value = false
      playlistStrictGate.value = false
      return
    }
    mediaStatus.value = 'ready'
    if (n > 0) {
      playlistIndex.value = i
      showToast(`连播 ${i + 1}/${ids.length} · ${tid}（${n} 步）`)
      return
    }
    if (playlistStrictGate.value) {
      manifestStatusLine.value = ''
      await waitForTaskShowReady(tid, { startedAt: playlistTaskStartedAt })
    }
    i += 1
  }
  playlistRunning.value = false
  playlistStrictGate.value = false
  showToast('连播完成（部分任务无时间线步骤已跳过）')
}

async function startPlaylist() {
  if (playlistBusy.value) return
  playlistBusy.value = true
  error.value = ''
  showToast('正在准备连播列表…')
  try {
    const ids = await withTimeout(
      resolvePlaylistIds(route, { defaultAuto: true }),
      60000,
    )
    if (!ids.length) {
      showToast('没有可连播的任务')
      playlistRunning.value = false
      return
    }
    showToast(`连播 ${ids.length} 条：${ids.slice(0, 3).join(' → ')}${ids.length > 3 ? '…' : ''}`)
    playlistIds.value = ids
    playlistRunning.value = true
    playlistStrictGate.value = false
    playlistFromManifest.value = false
    playlistIndex.value = 0
    exitDemo()
    await playPlaylistFromIndex(0)
  } catch (e) {
    showToast(e?.message || '连播列表加载失败')
    playlistRunning.value = false
  } finally {
    playlistBusy.value = false
  }
}

async function onPlaylistQueueIdle() {
  if (!playlistRunning.value) return
  const tid = playlistIds.value[playlistIndex.value]
  if (playlistStrictGate.value && tid) {
    await waitForTaskShowReady(tid, { startedAt: playlistTaskStartedAt })
  }
  await playPlaylistFromIndex(playlistIndex.value + 1)
}

async function demoCue() {
  if (demoBusy.value) return
  stopPlaylist()
  demoBusy.value = true
  error.value = ''
  enterDemo()
  stageRef.value?.resetEvidence?.('', { full: true })
  interrupt()
  pauseAll(false)
  paused = false
  panelMediaLoading.value = true
  mediaStatus.value = 'loading'
  showToast('正在加载任务媒体…')

  if (getAuth().devRole === 'system') {
    showToast('devRole=system 会脱敏图像 URL，请改为 supervisor')
  }

  const queryTask = typeof route.query.demoTask === 'string' ? route.query.demoTask : ''
  try {
    const media = await withTimeout(
      loadTaskMedia(queryTask || undefined, { taskIdFromQuery: queryTask || undefined }),
      90000,
    )
    if (!media) {
      mediaStatus.value = 'no_image'
      showToast('未找到可用任务')
      return
    }
    focusTaskId.value = media.taskId
    const tl = await withTimeout(api.get(`/api/v1/tasks/${media.taskId}/timeline`), 30000).catch(() => null)
    const run = buildRunFromTimeline(media.taskId, tl?.items || [], {
      title: media.title,
      taskStatus: media.taskStatus,
      imageUrl: media.imageUrl || '',
      displayImageUrl: media.displayImageUrl || '',
      xrayRaw: media.xrayRaw || {},
      workOrder: media.workOrder || null,
      verify: media.verify || null,
    })
    let cues = visitsToCues(collapseAgentVisits(run.steps))
    if (!cues.length) {
      cues = [{
        type: 'stage',
        agentId: 'A2',
        payloadKind: 'detection',
        payload: {
          title: '演示检测',
          imageUrl: media.imageUrl || '',
          displayImageUrl: media.displayImageUrl || '',
          objects: media.objects || [],
        },
        stepId: `demo-${Date.now()}`,
      }]
    }
    panelMediaLoading.value = false
    mediaStatus.value = media.imageUrl ? 'ready' : 'no_image'
    await nextTick()
    stageRef.value?.seedXrayMedia?.(media)
    for (const cue of cues) push(cue)
    showToast(`演示：${cues.map(c => c.agentId).join(' → ')}`)
  } catch (e) {
    panelMediaLoading.value = false
    mediaStatus.value = 'error'
    error.value = e?.message || String(e)
    showToast('演示加载失败')
  } finally {
    demoBusy.value = false
    panelMediaLoading.value = false
  }
}

function onKey(e) {
  if (e.code === 'Escape') {
    if (manifestOpen.value) closeManifestDialog()
    else if (ingestOpen.value) closeIngestDialog()
    return
  }
  if (e.target.matches('input, textarea')) return
  if (e.code === 'Space') {
    e.preventDefault()
    pauseAll(!paused)
    paused = !paused
  }
  if (e.code === 'ArrowRight') {
    stopPlaylist()
    interrupt()
  }
  if (e.key === 'p' || e.key === 'P') startPlaylist()
  if (e.key === 'd' || e.key === 'D') demoCue()
}
let paused = false

onMounted(async () => {
  setReducedMotion(window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  setOnQueueEmpty(() => {
    const id = stageCtx.activeStageId
    if (id && id !== 'CEO') {
      stageRef.value?.returnActiveToDock?.()
      stageCtx.activeStageId = null
    }
    onPlaylistQueueIdle()
  })
  setCueBuilder((cue, tl, instant) => {
    const ctx = buildCtx()
    if (!ctx) return
    createCueExecutor(ctx)(cue, tl, instant)
  })
  await nextTick()

  source = createStageSource({
    isStageHold: manifestHoldsStage,
    onCues,
    onAgentMeta: (meta, ov) => {
      agentMeta.value = meta
      if (focusTaskId.value || isDemoMode() || playlistRunning.value || manifestHoldsStage()) return
      const hint = ov?.last_task_id
        || meta?.CEO?.detail?.heartbeat?.last_task_id
        || ov?.alerts?.find?.(a => a?.task_id)?.task_id
      if (hint) focusTaskId.value = hint
    },
    onFocusTaskId: id => { if (id) focusTaskId.value = id },
    onError: e => {
      const msg = e?.message || String(e)
      if (/HTTP 5\d\d|overview_timeout/.test(msg)) return
      if (/timeline|media|图像|超时/i.test(msg) && focusTaskId.value) {
        mediaStatus.value = 'error'
        return
      }
      error.value = msg
      if (!focusTaskId.value) mediaStatus.value = 'error'
    },
    onLanes: l => { lanes.value = l },
  })
  const wantAutoplayPlaylist = playlistFromQuery(route) && route.query.autoplay === '1'
  let autoplayAfterStart = false
  try {
    if (playlistFromQuery(route)) {
      const ids = await resolvePlaylistIds(route)
      playlistIds.value = ids
      if (wantAutoplayPlaylist && ids.length) autoplayAfterStart = true
      else if (!focusTaskId.value) await bootStageFocus()
    } else {
      await bootStageFocus()
      if (!focusTaskId.value) scheduleFocusBootRetry()
    }
  } catch {
    scheduleFocusBootRetry()
  }

  source.start()
  if (autoplayAfterStart) startPlaylist()

  queueTimer = setInterval(() => { queueTick.value += 1 }, 400)

  window.addEventListener('keydown', onKey)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pauseAll(true)
    else {
      pauseAll(false)
      stageRef.value?.placeAll?.(true)
    }
  })
})

onUnmounted(() => {
  source?.stop()
  clearInterval(queueTimer)
  clearInterval(focusBootTimer)
  window.removeEventListener('keydown', onKey)
})
</script>