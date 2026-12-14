<template>
  <div class="board-page">
    <header class="stage-topbar">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true"></span>
        <div class="brand-copy">
          <h1>多智能体编排调度中心</h1>
          <span class="brand-en">MULTI-AGENT ORCHESTRATION</span>
        </div>
      </div>
      <span class="meta">
        运维大屏 · SSE {{ sseLabel }}
        · 任务 {{ trackerState.discovered }}（在途 {{ trackerState.activeTasks }}）
        · 缓冲 {{ engine.queuedUnits }} 任务 / {{ engine.pendingLines }} 行
        <span v-if="recentHint"> · {{ recentHint }}</span>
        <span v-if="feederState.statusLine"> · {{ feederState.statusLine }}</span>
        <span v-if="engine.paused"> · 展示已暂停（后台仍在处理）</span>
      </span>
      <span v-if="overviewBits" class="kpi-row">
        <span>今日 {{ overviewBits.tasks }}</span>
        <span>自动放行 {{ overviewBits.auto }}</span>
        <span>待人工 {{ overviewBits.human }}</span>
      </span>
      <div class="topbar-actions">
        <button
          class="btn"
          :class="{ primary: !feederState.running, danger: feederState.running }"
          @click="toggleFeeder"
        >{{ feederState.running ? '停止接入' : '开始运行' }}</button>
        <button class="btn" @click="togglePause">{{ engine.paused ? '继续展示' : '暂停展示' }}</button>
        <button class="btn" @click="onFlush">清空缓冲</button>
      </div>
    </header>

    <main class="stage-body">
      <aside class="agent-wing agent-wing-left">
        <AgentColumn
          v-for="a in DOCK_LEFT"
          :key="a.id"
          :agent="a"
          :meta="meta[a.id] || {}"
          :channel="engine.channels[a.id]"
          :paused="engine.paused"
        />
      </aside>
      <section class="ceo-stack">
        <section class="ceo-center" aria-label="主 Agent">
          <CeoCard :meta="meta.CEO || {}" :feed="engine.ceoFeed" />
        </section>
        <AgentColumn
          class="ceo-report"
          :agent="DOCK_CENTER"
          :meta="meta[DOCK_CENTER.id] || {}"
          :channel="engine.channels[DOCK_CENTER.id]"
          :paused="engine.paused"
        />
      </section>
      <aside class="agent-wing agent-wing-right">
        <AgentColumn
          v-for="a in DOCK_RIGHT"
          :key="a.id"
          :agent="a"
          :meta="meta[a.id] || {}"
          :channel="engine.channels[a.id]"
          :paused="engine.paused"
        />
      </aside>
    </main>

    <div v-if="toast" class="toast-strip">{{ toast }}</div>
    <div v-if="error" class="error-banner" @click="error = ''">{{ error }}</div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import CeoCard from '../components/board/CeoCard.vue'
import AgentColumn from '../components/board/AgentColumn.vue'
import { DOCK_AGENTS } from '../constants/agents'
import {
  engine, startEngine, stopEngine, bindVisibility, setPaused, flushBuffer,
} from '../flow/displayEngine'
import { createTracker, trackerState } from '../flow/taskTracker'
import { createFeeder, feederState } from '../flow/feeder'
import { recentState, recentStatusHint, pushRecentTask, RECENT_LIMIT } from '../flow/recentTasks.js'
import { runDemoPackageIngest, summarizeDemoPackageReady } from '../api/ingest.js'

const dockById = Object.fromEntries(DOCK_AGENTS.map(a => [a.id, a]))
/** 左：审图、申报、商品库。右：综合查验在上。日报在主 Agent 下方。 */
const DOCK_LEFT = [dockById.A2, dockById.A1, dockById.A3]
const DOCK_RIGHT = [dockById.A4, dockById.A5, dockById.A6]
const DOCK_CENTER = dockById.A7

const toast = ref('')
const error = ref('')
let toastTimer = null
let tracker = null
let feeder = null

const meta = computed(() => engine.meta || {})

const sseLabel = computed(() => ({
  connecting: '连接中',
  online: '在线',
  retrying: '重连中',
}[trackerState.sse] || trackerState.sse))

const recentHint = computed(() => {
  void recentState.taskIds.length
  void recentState.pushed
  return recentStatusHint()
})

const overviewBits = computed(() => {
  const ov = meta.value?.CEO?.overview
  if (!ov) return null
  const tasks = ov.tasks_today
  const rate = ov.auto_release_rate
  const human = ov.to_human
  if (tasks == null && rate == null && human == null) return null
  const n = Number(rate)
  const auto = rate == null || !Number.isFinite(n) ? '—' : `${Math.round(n * 1000) / 10}%`
  return { tasks: tasks ?? '—', auto, human: human ?? '—' }
})

function showToast(msg) {
  toast.value = msg
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 4000)
}

function toggleFeeder() {
  if (feederState.running) {
    feeder.stop()
    showToast('已停止接入；已提交的任务后台会继续处理')
  } else {
    feeder.start()
    showToast(`已开始推送 list.txt → 后台，大屏循环展示最近 ${RECENT_LIMIT} 票`)
  }
}

function togglePause() {
  setPaused(!engine.paused)
  showToast(engine.paused
    ? '展示已暂停：后台继续处理，任务进入缓冲'
    : '继续展示：从缓冲接着播放')
}

function onFlush() {
  flushBuffer()
  showToast('缓冲已清空，展示跳到最新')
}

const DEMO_PACKAGE_DEFAULT = 'CN2601221200010000000010244832'

async function triggerDemoPackagePrompt() {
  const input = window.prompt(
    '按包裹号提交（POST /api/v1/ingest/demo-package）\n后端将拉 CXIIMS 申报 + X 光并走 INGEST → CEO 全链：',
    DEMO_PACKAGE_DEFAULT,
  )
  if (input == null) return
  const packageNo = input.trim()
  if (!packageNo) {
    showToast('未输入包裹号')
    return
  }
  try {
    const ready = await runDemoPackageIngest(packageNo, {
      onPhase: (phase, pkg, payload) => {
        if (phase === 'submit') showToast(`演示接入 ${pkg}…`)
        if (phase === 'progress' && payload) {
          feederState.statusLine = `演示 ${pkg} · ${payload.task_id || payload.status || '…'}`
        }
      },
    })
    if (ready.taskId) {
      pushRecentTask(ready.taskId, { packageNo })
      tracker?.schedulePull(ready.taskId)
    }
    showToast(`演示接入完成 · ${summarizeDemoPackageReady(ready)}`)
  } catch (e) {
    showToast(e?.message || String(e))
  }
}

function onKey(e) {
  if (e.target.matches('input, textarea')) return
  if (e.code === 'Space') {
    e.preventDefault()
    togglePause()
  }
  if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === 'd' || e.key === 'D')) {
    e.preventDefault()
    void triggerDemoPackagePrompt()
  }
}

onMounted(() => {
  startEngine()
  bindVisibility()
  tracker = createTracker({
    onToast: showToast,
    onError: e => {
      const msg = e?.message || String(e)
      if (/HTTP 5\d\d|overview_timeout|list_timeout|Failed to fetch|NetworkError|ECONNREFUSED|请求超时/i.test(msg)) return
      if (/不存在|not\s*found|HTTP\s*404/i.test(msg)) {
        showToast(msg)
        return
      }
      if (/HTTP 4\d\d/.test(msg)) {
        showToast(msg)
        return
      }
      trackerState.lastError = msg
      error.value = msg
    },
  })
  feeder = createFeeder({
    onError: e => {
      const msg = e?.message || String(e)
      if (/Failed to fetch|NetworkError|ECONNREFUSED|请求超时/i.test(msg)) return
      showToast(msg)
    },
    onTask: (taskId) => {
      tracker?.schedulePull(taskId)
    },
  })
  tracker.start()
  window.addEventListener('keydown', onKey)
})

onUnmounted(() => {
  tracker?.stop()
  feeder?.stop()
  stopEngine()
  clearTimeout(toastTimer)
  window.removeEventListener('keydown', onKey)
})
</script>
