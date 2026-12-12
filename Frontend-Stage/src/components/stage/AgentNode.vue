<template>
  <div
    class="agent-node"
    :class="{
      ceo: agent.id === 'CEO',
      'on-stage': onStage,
      'active-glow': working,
      dim,
    }"
    :data-agent-id="agent.id"
    ref="root"
  >
    <span v-if="queueDepth > 0" class="queue-dot">{{ queueDepth }}</span>
    <div class="head">
      <span class="name">{{ displayName }}</span>
      <TrafficLight :light="light" :title="stateReason" />
    </div>
    <div class="metrics">
      <span>完 {{ doneCount }}</span>
      <span>跑 {{ runningCount }}</span>
    </div>
    <span class="badge" :class="badgeCls">{{ stateLabel }}</span>
    <div class="prog" v-if="onStage"><i :style="{ width: progress + '%' }"></i></div>
  </div>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue'
import TrafficLight from '../TrafficLight.vue'

const props = defineProps({
  agent: { type: Object, required: true },
  meta: { type: Object, default: () => ({}) },
  onStage: Boolean,
  dim: Boolean,
  progress: { type: Number, default: 40 },
})

const root = ref(null)
defineExpose({ el: root })

const displayName = computed(() => {
  if (props.agent.title) return props.agent.title
  return `${props.agent.id} ${props.agent.label}`
})

const light = computed(() => props.meta?.detail?.light?.light || 'OK')
const stateReason = computed(() => props.meta?.detail?.light?.state_reason || '')
const stateLabel = computed(() => {
  const q = props.meta?.detail?.heartbeat?.queue_json || {}
  if (q.blocked > 0) return 'BLOCKED'
  if (q.running > 0) return 'RUNNING'
  if (q.retrying > 0) return 'RETRYING'
  return 'IDLE'
})
const working = computed(() => {
  if (props.onStage) return true
  const s = stateLabel.value
  if (s === 'RUNNING' || s === 'RETRYING') return true
  const hb = String(props.meta?.detail?.heartbeat?.state || '').toUpperCase()
  return hb === 'BUSY' || hb === 'RUNNING' || hb === 'WAIT'
})
const badgeCls = computed(() => (stateLabel.value === 'RUNNING' ? 'run' : stateLabel.value === 'BLOCKED' ? 'block' : ''))
const doneCount = computed(() => props.meta?.detail?.card?.value ?? props.meta?.detail?.today_json?.done ?? '—')
const runningCount = computed(() => props.meta?.queue?.current?.running ?? 0)
const queueDepth = computed(() => (props.meta?.queue?.items?.length || 0) + (props.meta?.queue?.current?.queued || 0))

onMounted(() => {})
</script>