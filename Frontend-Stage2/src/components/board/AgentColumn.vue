<template>
  <section class="agent-column" :class="{ working, paused, 'image-column': channel.kind !== 'log' }">
    <header class="agent-card" :class="{ working }" :title="pipelineTip">
      <span v-if="queueDepth > 0" class="queue-dot">{{ queueDepth }}</span>
      <div class="agent-card-head">
        <span class="agent-id">{{ agent.id }}</span>
        <span class="agent-name">{{ agent.label }}</span>
        <TrafficLight :light="light" :title="stateReason" />
      </div>
      <div class="agent-card-metrics">
        <span>{{ donePrefix }} {{ doneCount }}</span>
        <span>跑 {{ runningCount }}</span>
        <span class="agent-badge" :class="badgeCls">{{ stateLabel }}</span>
      </div>
      <p v-if="factLine" class="agent-fact" :title="factLine">{{ factLine }}</p>
    </header>
    <div class="work-panel">
      <ImageWorkPanel v-if="channel.kind !== 'log'" :channel="channel" />
      <LogWorkPanel
        v-else
        :channel="channel"
        :idle="idle"
        :discovered="discovered"
        :queue-hint="queueHint"
      />
    </div>
  </section>
</template>
<script setup>
import { computed } from 'vue'
import TrafficLight from '../TrafficLight.vue'
import ImageWorkPanel from './ImageWorkPanel.vue'
import LogWorkPanel from './LogWorkPanel.vue'
import { agentPipeline } from '../../constants/pipeline'
import { trackerState } from '../../flow/taskTracker'
import { resolveDisplayTaskId } from '../../flow/displayEngine.js'

const props = defineProps({
  agent: { type: Object, required: true },
  meta: { type: Object, default: () => ({}) },
  channel: { type: Object, required: true },
  paused: { type: Boolean, default: false },
})

const discovered = computed(() => trackerState.discovered)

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
  if (props.channel.current || props.channel.revealQueue?.length) return true
  const s = stateLabel.value
  if (s === 'RUNNING' || s === 'RETRYING') return true
  const hb = String(props.meta?.detail?.heartbeat?.state || '').toUpperCase()
  return hb === 'BUSY' || hb === 'RUNNING' || hb === 'WAIT'
})
const badgeCls = computed(() => (stateLabel.value === 'RUNNING' ? 'run' : stateLabel.value === 'BLOCKED' ? 'block' : ''))
const doneCount = computed(() => props.meta?.detail?.card?.value ?? props.meta?.detail?.today_json?.done ?? '—')
const donePrefix = computed(() => (props.agent.id === 'A5' ? '待处理' : '完'))

function metricOf(name) {
  const list = props.meta?.detail?.card?.metrics || []
  return list.find(m => m.name === name)
}

const factLine = computed(() => {
  const id = props.agent.id
  if (id === 'A1') {
    const title = String(props.channel.current?.title || '').trim()
    const taskId = String(props.channel.current?.taskId || '').trim()
    const code = title && title !== taskId ? title : ''
    const bound = metricOf('已绑定条码')
    const pending = metricOf('待绑定')
    return [
      code,
      bound ? `已绑定 ${bound.value}` : '',
      pending ? `待绑定 ${pending.value}` : '',
    ].filter(Boolean).join(' · ')
  }
  if (id === 'A5' && stateLabel.value === 'BLOCKED') {
    const late = metricOf('超时')
    const high = metricOf('高风险')
    return [
      late ? `超时 ${late.value}` : '',
      high ? `高风险 ${high.value}` : '',
    ].filter(Boolean).join(' · ')
  }
  if (id === 'A6') {
    const hs = metricOf('HS-CODE 匹配')
    const list = metricOf('黑白名单校验')
    return [
      hs ? `HS ${hs.value}` : '',
      list ? `名单 ${list.value}` : '',
    ].filter(Boolean).join(' · ')
  }
  return ''
})
const runningCount = computed(() => props.meta?.queue?.current?.running ?? 0)
const queueDepth = computed(() => (props.meta?.queue?.items?.length || 0) + (props.meta?.queue?.current?.queued || 0))
/** 后端队列完全没有排队/在跑/阻塞任务 → 该 Agent 今日无工作 */
const idle = computed(() => {
  const q = props.meta?.detail?.heartbeat?.queue_json || {}
  const cur = props.meta?.queue?.current || {}
  const n = k => Number(q[k] ?? cur[k] ?? 0) || 0
  return n('queued') + n('running') + n('blocked') + n('retrying') === 0
})
const pipelineTip = computed(() =>
  (agentPipeline(props.agent.id) || []).map((s, i) => `${i + 1}. ${s.title}：${s.desc}`).join('\n'))

const queueHint = computed(() => {
  const focus = resolveDisplayTaskId(props.channel)
  if (focus) return String(focus)
  const first = props.meta?.queue?.items?.[0]?.task_id
  return first ? String(first) : ''
})
</script>
