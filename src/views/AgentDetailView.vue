<template>
  <div class="view">
    <div class="page-title">{{ label }} 详情</div>
    <div class="page-sub">数据来源 GET /api/v1/agents/{{ agent }} · /queue · /failures · /accuracy</div>
    <div class="error-box" v-if="error">{{ error }}</div>

    <div class="kpi-row" v-if="d">
      <div class="card"><div class="muted" style="font-size:12px">红绿灯</div>
        <div style="margin-top:8px"><TrafficLight :light="d.light?.light || 'OK'" :title="d.light?.state_reason || ''" /></div>
        <div class="meta"><span>{{ d.light?.state_reason || d.light?.state || '正常' }}</span><span v-if="d.paused">· 已暂停</span></div>
      </div>
      <div class="card"><div class="muted" style="font-size:12px">成功率（滑动窗口 24h）</div>
        <div class="metric">{{ succRate != null ? (succRate * 100).toFixed(1) + '%' : '—' }}</div>
        <div class="meta"><span>子任务 {{ subTotal }} 条终态样本</span></div></div>
      <div class="card"><div class="muted" style="font-size:12px">准确率（A2/A4）</div>
        <div class="metric">{{ accNum != null ? (accNum * 100).toFixed(1) + '%' : '—' }}</div>
        <div class="meta"><span v-if="accObj">样本 {{ accObj.samples }} 条 · 窗口 {{ accObj.window_s }}s</span></div></div>
      <div class="card"><div class="muted" style="font-size:12px">队列深度</div>
        <div class="metric">{{ d.queue_depth ?? '—' }}</div>
        <div class="meta"><span>心跳口径 · 30s 刷新</span></div></div>
      <div class="card"><div class="muted" style="font-size:12px">版本</div>
        <div class="metric" style="font-size:16px; margin-top:10px">{{ d.agent_version || '—' }} <small>{{ d.prompt_version || '' }}</small></div>
        <div class="meta"><span v-if="d.prompt_version">提示词 {{ d.prompt_version }}</span></div></div>
    </div>

    <!-- 执行流程：按流水线步骤展示执行到哪一步（参考原型 steps 的 done/running/idle 标记） -->
    <div class="card" style="margin-top:14px">
      <h3>执行流程 <span class="muted" style="font-size:12px">按最近一条子任务推导当前进度</span></h3>
      <div class="step" v-for="(s, i) in pipeline" :key="i">
        <div class="step-marker" :class="stepMarker(curTask?.status, i)"></div>
        <div class="step-content">
          <h4>{{ s.title }}
            <small class="muted" v-if="stepMarker(curTask?.status, i) === 'running'">· 执行中</small>
            <small class="muted" v-if="stepMarker(curTask?.status, i) === 'fail'">· 失败</small>
          </h4>
          <p>
            {{ s.desc }}
            <span v-if="i === 1 && stepMarker(curTask?.status, i) === 'running' && curTask">
              · 当前任务 {{ curTask.task_id }}{{ curTask.retry_count ? ` · 重试×${curTask.retry_count}` : '' }}
            </span>
          </p>
        </div>
      </div>
      <div class="empty" v-if="!curTask">暂无任务，步骤均待执行（IDLE）</div>
    </div>

    <!-- 执行步骤与任务（参考原型 step-list：每条子任务一步，标记 done/running） -->
    <div class="card" style="margin-top:14px">
      <h3>任务执行记录 <span class="muted" style="font-size:12px">recent_tasks · 最近 20 条子任务，按开始时间倒序</span></h3>
      <div class="step" v-for="s in recentTasks" :key="s.subtask_id">
        <div class="step-marker" :class="stepCls(s.status)"></div>
        <div class="step-content">
          <h4>{{ s.task_id }} <small class="muted">· {{ s.agent_version || '' }}</small></h4>
          <p class="muted">
            {{ stepNote(s) }}
          </p>
        </div>
      </div>
      <div class="empty" v-if="!recentTasks.length">该 Agent 暂无子任务记录（IDLE）</div>
    </div>

    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:14px">
      <CursorTable title="队列在途（/queue）" :fetcher="fetchQueue" :columns="queueCols" />
      <CursorTable title="近期失败（/failures）" :fetcher="fetchFailures" :columns="failCols" />
    </div>
    <div class="card" style="margin-top:14px">
      <h3>处理耗时分布（/metrics）</h3>
      <div class="task-item" v-for="m in metrics" :key="m.name">
        <span>{{ m.name }}</span><span class="muted">p50={{ m.p50 }}s · p95={{ m.p95 }}s · 次数 {{ m.count }}</span>
      </div>
      <div class="empty" v-if="!metrics.length">暂无指标</div>
    </div>
  </div>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { endpoints } from '../api/endpoints'
import TrafficLight from '../components/TrafficLight.vue'
import CursorTable from '../components/CursorTable.vue'
import { agentPipeline, stepMarker } from '../constants/pipeline'

const route = useRoute()
const agent = computed(() => (route.params.agent || 'A2').toUpperCase())
const LABELS = { A1: '申报核对 Agent', A2: '审图 Agent', A3: '电商提取 Agent', A4: '综合查验 Agent', A5: '人工工单 Agent', A6: '知识库 Agent', A7: '日报 Agent', INGEST: '图像接入', CEO: 'CEO 编排' }
const label = computed(() => LABELS[agent.value] || agent.value)
const d = ref(null), metrics = ref([]), error = ref('')
const recentTasks = computed(() => d.value?.recent_tasks || [])
const curTask = computed(() => recentTasks.value[0] || null)
const pipeline = computed(() => agentPipeline(agent.value))
// accuracy 可能是对象（A2/A4：{accuracy, samples, window_s}）或标量，取数值口径
const accObj = computed(() => { const a = d.value?.accuracy; return a && typeof a === 'object' ? a : null })
const accNum = computed(() => { const a = d.value?.accuracy; return a && typeof a === 'object' ? a.accuracy : (a ?? null) })
// 成功率样本数（24h 窗口内终态子任务）：用 recent_tasks + success_rate 接口值展示
const succRate = computed(() => d.value?.success_rate ?? null)
const subTotal = computed(() => (recentTasks.value || []).filter(s => ['DONE', 'DONE_DEGRADED', 'FAILED', 'ESCALATED'].includes(s.status)).length)
const stepCls = st => ({ RUNNING: 'running', DONE: 'done' }[st] || '')
const stepNote = s => {
  const bits = [s.status, (s.start_at || '').slice(0, 19).replace('T', ' ')]
  if (s.retry_count) bits.push(`重试×${s.retry_count}`)
  if (s.escalate_reason) bits.push(String(s.escalate_reason))
  if (s.failure_reason_code) bits.push(`失败码 ${s.failure_reason_code}`)
  return bits.filter(Boolean).join(' · ')
}

const fetchQueue = cursor => endpoints.agentQueue(agent.value)
const fetchFailures = cursor => endpoints.agentFailures(agent.value)
const queueCols = [
  { key: 'task_id', label: '任务号' }, { key: 'status', label: '状态', render: r => r.status || '—' },
  { key: 'entered_at', label: '进入时间', render: r => (r.entered_at || r.ts || '—').slice(0, 19) },
]
const failCols = [
  { key: 'task_id', label: '任务号' }, { key: 'reason_code', label: '失败码' },
  { key: 'ts', label: '时间', render: r => (r.ts || '—').slice(0, 19) },
]

onMounted(async () => {
  try {
    d.value = await endpoints.agentDetail(agent.value)
    metrics.value = (await endpoints.metrics().catch(() => []))[agent.value] || []
  } catch (e) { error.value = `${e.code || ''} ${e.message}` }
})
</script>
