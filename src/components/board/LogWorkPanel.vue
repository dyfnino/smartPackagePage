<template>
  <div class="log-work">
    <div class="work-head">
      <span class="work-label">{{ headLabel }}</span>
      <span v-if="verdictText" class="work-verdict" :class="verdictTone">{{ verdictText }}</span>
      <span v-if="pendingCount" class="work-queue">+{{ pendingCount }} 行输出中</span>
    </div>
    <div ref="scrollEl" class="log-scroll hud-scroll" @scroll="onScroll">
      <p v-if="!hasVisibleLogs" class="muted log-empty">{{ emptyMessage }}</p>
      <p v-if="!hasVisibleLogs && queueHint" class="muted log-queue-hint">队列：{{ queueHint }}</p>
      <section
        v-for="u in channel.entries"
        v-show="u.shownLines > 0 || u.shownChars > 0"
        :key="u.key"
        class="log-block"
        :class="{ active: u.state === 'active' }"
      >
        <header class="log-block-head">
          <span class="log-tid" :title="u.taskId">{{ u.taskId }}</span>
          <span v-if="u.title && u.title !== u.taskId" class="log-title">{{ u.title }}</span>
        </header>
        <p
          v-for="(ln, idx) in u.lines.slice(0, u.shownLines + (u.shownChars > 0 ? 1 : 0))"
          :key="ln.id"
          class="log-line"
          :class="ln.tone"
        >{{ idx < u.shownLines ? ln.text : ln.text.slice(0, u.shownChars) }}</p>
        <p v-if="u.shownLines < u.lines.length" class="log-line caret-line"><span class="caret"></span></p>
      </section>
    </div>
    <button
      v-if="!stickBottom"
      class="back-bottom"
      type="button"
      @click="scrollToBottom(true)"
    >回到底部</button>
  </div>
</template>
<script setup>
import { computed, ref, watch, nextTick } from 'vue'
import { engine, resolveDisplayTaskId } from '../../flow/displayEngine'

const props = defineProps({
  channel: { type: Object, required: true },
  /** 后端该 Agent 队列完全空闲（无排队/在跑/阻塞）→ 文案改为"今日暂无工作" */
  idle: { type: Boolean, default: false },
  discovered: { type: Number, default: 0 },
  queueHint: { type: String, default: '' },
})

const SYNC_EMPTY_MS = 12000
const emptySince = ref(0)

const hasVisibleLogs = computed(() =>
  props.channel.entries.some(u => u.shownLines > 0 || u.shownChars > 0))

const a4Verdict = computed(() => {
  if (props.channel.agentId !== 'A4') return null
  void engine.tick
  const id = resolveDisplayTaskId(props.channel)
  const entries = props.channel.entries || []
  const hit = entries.find(u => u.taskId === id && u.verdict)
    || [...entries].reverse().find(u => u.verdict)
  return hit?.verdict || null
})

const verdictText = computed(() => {
  const v = a4Verdict.value
  if (!v || (!v.risk && !v.reason)) return ''
  return [v.risk, v.reason].filter(Boolean).join(' · ')
})

const verdictTone = computed(() => {
  const risk = String(a4Verdict.value?.risk || '').toUpperCase()
  if (risk === 'HIGH' || risk === '高') return 'danger'
  if (risk === 'MEDIUM' || risk === '中') return 'warn'
  return ''
})

const headLabel = computed(() => (props.channel.agentId === 'A4' && verdictText.value ? '本票判定' : '工作日志'))

watch(
  () => hasVisibleLogs.value,
  visible => {
    if (visible) emptySince.value = 0
    else if (!emptySince.value) emptySince.value = Date.now()
  },
  { immediate: true },
)

const scrollEl = ref(null)
const stickBottom = ref(true)

const LOG_LONG_LINE = 72

const pendingCount = computed(() => {
  void engine.tick
  let n = 0
  for (const u of props.channel.entries) {
    if (u.shownLines >= u.lines.length) continue
    const cur = u.lines[u.shownLines]
    const textLen = String(cur?.text || '').length
    if (textLen <= LOG_LONG_LINE) n += u.lines.length - u.shownLines
    else {
      n += Math.max(0, textLen - (u.shownChars || 0))
      n += Math.max(0, u.lines.length - u.shownLines - 1)
    }
  }
  return n
})

const emptyMessage = computed(() => {
  void engine.tick
  if (hasVisibleLogs.value) return ''
  if (!props.idle || pendingCount.value > 0) return '等待工作日志…'
  if (props.discovered > 0 && emptySince.value && Date.now() - emptySince.value > SYNC_EMPTY_MS) {
    return '暂无日志（任务可能未跑到本环节）'
  }
  return '今日暂无工作'
})

function isNearBottom() {
  const el = scrollEl.value
  if (!el) return true
  return el.scrollHeight - el.scrollTop - el.clientHeight < 48
}

function onScroll() {
  stickBottom.value = isNearBottom()
}

function scrollToBottom(smooth = false) {
  const el = scrollEl.value
  if (!el) return
  stickBottom.value = true
  const go = () => {
    if (smooth) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    else el.scrollTop = el.scrollHeight
  }
  nextTick(() => {
    go()
    requestAnimationFrame(() => {
      go()
      requestAnimationFrame(go)
    })
  })
}

// 引擎每拍推进 reveal；贴底时强制跟随（输出中也贴底，避免停在旧行）
watch(
  () => engine.tick,
  () => {
    if (!stickBottom.value && pendingCount.value > 0) stickBottom.value = true
    if (stickBottom.value) scrollToBottom(false)
  },
)
</script>
