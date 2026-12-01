<template>
  <div class="agent-card" @click="$router.push(`/agents/${agent}`)">
    <div class="card-header">
      <span>{{ title }}</span>
      <TrafficLight :light="light.light || 'OK'" :title="light.state_reason || ''" />
    </div>

    <!-- 大指标区（对齐原型 card-value）：准确率 / 核验中 / 待处理 / 条目 / 今日 等 -->
    <div class="card-value">
      {{ card.value ?? '—' }}<span v-if="card.unit" class="card-unit">{{ card.unit }}</span>
    </div>
    <div class="card-meta">
      <span>上次 {{ heartbeatTs }}</span>
      <span>{{ light.state_reason || light.state || '正常' }}</span>
    </div>

    <!-- 下部指标块（对齐原型 sub-tasks）：状态点 + 指标名 + 数值 -->
    <div class="sub-tasks" v-if="card.metrics?.length">
      <div class="task-item" v-for="(m, i) in card.metrics" :key="i">
        <div class="task-name"><div class="status-dot" :class="m.status"></div>{{ m.name }}</div>
        <div class="task-val">{{ m.value }}</div>
      </div>
    </div>

    <!-- 悬浮框：鼠标移入展示当前状态与执行任务步骤 -->
    <div class="agent-tooltip">
      <div class="tt-head"><b>{{ agent }}</b> · {{ title }} <TrafficLight :light="light.light || 'STALE'" /></div>
      <div class="tt-row"><span>状态</span><b>{{ light.state || light.light || '—' }}</b></div>
      <div class="tt-row" v-if="light.state_reason"><span>原因</span><b class="muted">{{ light.state_reason }}</b></div>
      <div class="tt-row"><span>当前任务</span><b>{{ task?.task_id || '无（IDLE）' }}</b></div>
      <div class="tt-row" v-if="task?.status"><span>子任务状态</span><b>{{ task.status }}</b></div>
      <div class="tt-steps">
        <div class="tt-step" v-for="(s, i) in pipeline" :key="i">
          <span class="step-marker" :class="stepMarker(task?.status, i)"></span>
          <span>{{ s.title }}</span>
          <small v-if="stepMarker(task?.status, i) === 'running'">执行中</small>
        </div>
      </div>
    </div>
  </div>
</template>
<script setup>
import { computed } from 'vue'
import TrafficLight from './TrafficLight.vue'
import { agentPipeline, stepMarker } from '../constants/pipeline'

const props = defineProps({
  agent: String, title: String,
  info: { type: Object, default: () => ({}) },     // GET /api/v1/agents/{agent} 完整返回
  task: { type: Object, default: () => ({}) },
})
const light = computed(() => props.info.light || {})
const card = computed(() => props.info.card || {})
const heartbeatTs = computed(() => props.info.heartbeat?.last_ts?.slice(11, 19) || '—')
const pipeline = computed(() => agentPipeline(props.agent))
</script>

<style scoped>
.card-value { font-size: 22px; font-weight: 700; color: #fff; margin: 2px 0 4px; }
.card-value .card-unit { font-size: 12px; color: var(--muted); font-weight: 400; margin-left: 6px; }
</style>
