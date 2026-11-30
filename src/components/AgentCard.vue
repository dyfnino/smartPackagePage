<template>
  <div class="agent-card" @click="$router.push(`/agents/${agent}`)">
    <div class="card-header">
      <span>{{ title }}</span>
      <TrafficLight :light="detail.light || 'OK'" :title="detail.state_reason || ''" />
    </div>
    <div class="metric">{{ detail.metric ?? '—' }} <small v-if="detail.metric_unit">{{ detail.metric_unit }}</small></div>
    <div class="card-meta">
      <span>上次 {{ detail.last_heartbeat_at?.slice(11, 19) || '—' }}</span>
      <span>{{ detail.light === 'OK' ? '正常' : detail.state_reason || detail.light }}</span>
    </div>
    <div class="sub-tasks" v-if="detail.sub_tasks?.length">
      <div class="task-item" v-for="t in detail.sub_tasks" :key="t.name">
        <div class="task-name"><div class="status-dot" :class="t.status"></div>{{ t.name }}</div>
        <div class="task-val">{{ t.value }}</div>
      </div>
    </div>

    <!-- 悬浮框：鼠标移入展示当前状态与执行任务步骤 -->
    <div class="agent-tooltip">
      <div class="tt-head"><b>{{ agent }}</b> · {{ title }} <TrafficLight :light="detail.light || 'STALE'" /></div>
      <div class="tt-row"><span>状态</span><b>{{ detail.state || detail.light || '—' }}</b></div>
      <div class="tt-row" v-if="detail.state_reason"><span>原因</span><b class="muted">{{ detail.state_reason }}</b></div>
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
  detail: { type: Object, default: () => ({}) },
  task: { type: Object, default: () => ({}) },
})
const pipeline = computed(() => agentPipeline(props.agent))
</script>
