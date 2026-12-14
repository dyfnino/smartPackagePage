<template>
  <div class="ceo-card">
    <div class="ceo-kicker">CEO · DISPATCH</div>
    <div class="ceo-head">
      <span class="ceo-name">主 Agent</span>
      <span class="ceo-sub">负责编排调度</span>
      <TrafficLight :light="light" :title="stateReason" />
    </div>
    <div ref="feedEl" class="ceo-feed hud-scroll hud-scroll-violet">
      <p v-if="!feed.length" class="muted">等待派单…</p>
      <p v-for="f in feed" :key="f.id" class="ceo-line">
        <span class="ceo-time">{{ fmtTime(f.ts) }}</span><span v-if="f.taskId" class="ceo-ids">任务 {{ f.taskId }}</span><span class="ceo-text" :class="f.toAgent ? `ceo-to-${f.toAgent}` : ''">{{ ceoVisible(f) }}</span><span v-if="ceoTyping(f)" class="caret"></span>
      </p>
    </div>
  </div>
</template>
<script setup>
import { computed, ref, watch, nextTick } from 'vue'
import { engine } from '../../flow/displayEngine'
import TrafficLight from '../TrafficLight.vue'

const props = defineProps({
  meta: { type: Object, default: () => ({}) },
  feed: { type: Array, default: () => [] },
})

const feedEl = ref(null)

function scrollFeedToBottom() {
  const el = feedEl.value
  if (!el) return
  // 双 rAF：等打字机把行高撑开后再贴底，避免停在半屏
  requestAnimationFrame(() => {
    el.scrollTop = el.scrollHeight
    requestAnimationFrame(() => { el.scrollTop = el.scrollHeight })
  })
}

watch(() => props.feed.length, () => nextTick(scrollFeedToBottom), { immediate: true })
watch(() => engine.tick, scrollFeedToBottom)

const light = computed(() => props.meta?.detail?.light?.light || 'OK')
const stateReason = computed(() => props.meta?.detail?.light?.state_reason || '')

function ceoVisible(f) {
  void engine.tick
  const n = f.shownChars ?? f.text.length
  return String(f.text || '').slice(0, n)
}

function ceoTyping(f) {
  void engine.tick
  return (f.shownChars ?? f.text.length) < String(f.text || '').length
}

function fmtTime(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('zh-CN', { hour12: false })
}
</script>
