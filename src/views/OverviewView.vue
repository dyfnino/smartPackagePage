<template>
  <div class="view">
    <div class="page-title">总览大屏</div>
    <div class="page-sub">数据来源 GET /api/v1/overview · 每 15s 自动刷新 · 海关查验主管 → CEO 编排 → 各子 Agent</div>
    <div class="error-box" v-if="error">{{ error }}</div>

    <!-- KPI 行 -->
    <div class="kpi-row" v-if="ov">
      <div class="card" v-for="k in kpis" :key="k.label">
        <div class="muted" style="font-size:12px">{{ k.label }}</div>
        <div class="metric">{{ k.value }}<small v-if="k.unit">{{ k.unit }}</small></div>
      </div>
    </div>

    <!-- 拓扑图：海关查验主管 → CEO → 子 Agent（连线动态绘制） -->
    <div class="topology" v-if="ov">
      <svg class="connections-svg" ref="svg"></svg>

      <!-- 子 Agent Table 按钮行（置于海关查验主管框上方）：点击进入对应 Agent 详情 -->
      <div class="agent-table-row">
        <button v-for="a in agents" :key="a.key" class="btn agent-table-btn"
                @click="$router.push(`/agents/${a.key}`)">
          <b>{{ a.key }}</b> {{ a.label }} · Table
        </button>
      </div>

      <div class="customs-node">
        <div style="font-weight:700">海关查验主管</div>
        <div class="ceo-desc">过机触发 · 放行 / 查验指令</div>
      </div>
      <div style="height: 22px"></div>
      <div class="ceo-node">
        <div class="ceo-title">CEO Agent <TrafficLight :light="ov.ceo_light || ov.watcher_light || 'OK'" /></div>
        <div class="ceo-desc">编排 · 台账唯一写者 · 每小时巡检</div>
      </div>
      <div class="agents-row">
        <div class="agent-col" v-for="a in agents" :key="a.key">
          <AgentCard :agent="a.key" :title="a.label" :detail="agentDetail(a.key)" :task="agentTask(a.key)" />
        </div>
      </div>
    </div>

    <div style="display:grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 14px">
      <div class="card">
        <h3>巡检报告 <span class="muted" style="font-size:12px">GET /patrol/latest</span></h3>
        <div v-if="patrol">
          <div class="meta" style="margin-bottom:8px"><span>{{ patrol.patrol_id }}</span><span>{{ patrol.ts }}</span>
            <span class="tag" :class="patrol.result === 'OK' ? 'ok' : 'fail'">{{ patrol.result }}</span></div>
          <div v-for="(f, i) in patrol.findings || []" :key="i" class="task-item" style="margin-bottom:4px">
            <span><span class="status-dot" :class="f.level === 'ERROR' ? 'fail' : 'warn'" style="display:inline-block"></span>
              {{ f.code }} · {{ f.subject }}</span>
            <span class="muted">{{ f.detail }}</span>
          </div>
          <div class="empty" v-if="!(patrol.findings || []).length">巡检无异常</div>
        </div>
        <div class="empty" v-else>加载中…</div>
      </div>
      <div class="card">
        <h3>依赖健康 <span class="muted" style="font-size:12px">GET /kb/health · /metrics</span></h3>
        <div class="task-item" v-for="d in deps" :key="d.name">
          <span><span class="status-dot" :class="d.ok ? 'done' : 'fail'" style="display:inline-block"></span> {{ d.name }}</span>
          <span class="muted">{{ d.note }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { endpoints } from '../api/endpoints'
import AgentCard from '../components/AgentCard.vue'
import TrafficLight from '../components/TrafficLight.vue'

const ov = ref(null), patrol = ref(null), kbh = ref(null), error = ref(''), svg = ref(null)
const agents = [
  { key: 'A1', label: '申报核对' }, { key: 'A2', label: '审图' },
  { key: 'A4', label: '综合查验' }, { key: 'A5', label: '人工工单' },
  { key: 'A6', label: '知识库' }, { key: 'A7', label: '日报出报' },
]
const agentDetail = key => ov.value?.agents?.[key] || ov.value?.agent_lights?.[key] || {}
// 各 Agent 最新子任务（悬浮框展示当前任务与执行步骤）
const agentTasks = ref({})
const agentTask = key => agentTasks.value?.[key] || {}

const kpis = computed(() => {
  const o = ov.value || {}
  return [
    { label: '今日处理', value: o.tasks_today ?? '—', unit: '票' },
    { label: '自动化放行率', value: o.auto_release_rate != null ? (o.auto_release_rate * 100).toFixed(1) : '—', unit: '%' },
    { label: '转人工', value: o.to_human ?? o.work_orders_open ?? '—', unit: '单' },
    { label: '队列 WIP', value: o.queue_wip ?? '—', unit: '票' },
    { label: '平均时长', value: o.avg_duration_s != null ? o.avg_duration_s.toFixed(1) : '—', unit: 's' },
  ]
})
const deps = computed(() => {
  const k = kbh.value || {}
  return [
    { name: 'PostgreSQL 16', ok: k.pg_ok ?? true, note: k.pg_ok === false ? '不可用' : '已连接' },
    { name: 'Redis 7', ok: k.redis_ok ?? true, note: k.redis_ok === false ? '不可用' : '已连接' },
    { name: 'OBS 对象存储', ok: k.obs_ok ?? true, note: k.obs_ok === false ? '不可用' : '已连接' },
    { name: '知识库（向量 + FTS）', ok: k.ok ?? true, note: k.ok === false ? '降级' : `documents=${k.documents ?? '—'}` },
    { name: 'DeepSeek 模型', ok: k.model_ok ?? true, note: k.model_ok === false ? '熔断/降级' : '可用' },
  ]
})

let timer = null
async function load() {
  try {
    error.value = ''
    ov.value = await endpoints.overview()
    patrol.value = await endpoints.patrolLatest().catch(() => null)
    kbh.value = await endpoints.kbHealth().catch(() => null)
    // 各 Agent 最新子任务（recent_tasks 最新一条），失败/超时不阻塞总览
    const details = await Promise.all(agents.map(a => endpoints.agentDetail(a.key).catch(() => null)))
    agentTasks.value = Object.fromEntries(agents.map((a, i) => [a.key, details[i]?.recent_tasks?.[0] || {}]))
    await nextTick(); drawLines()
  } catch (e) { error.value = `${e.code || ''} ${e.message}` }
}
// SVG 贝塞尔连线：海关联→CEO→各 Agent 卡片，锚定框顶/底边中点；
// 每条连接画两层 —— svg-line-base 常显线 + svg-line-flow 白色跑马灯流动线（与原单文件页面一致）
function drawLines() {
  const el = svg.value
  if (!el) return
  el.innerHTML = ''
  const rect = el.closest('.topology').getBoundingClientRect()
  const bottom = r => ({ x: r.left - rect.left + r.width / 2, y: r.top - rect.top + r.height })
  const top = r => ({ x: r.left - rect.left + r.width / 2, y: r.top - rect.top })
  const nodes = el.parentElement.querySelectorAll('.customs-node, .ceo-node, .agent-card')
  const pts = [...nodes].map(n => n.getBoundingClientRect())
  const path = (a, b) => {
    for (const cls of ['svg-line-base', 'svg-line-flow']) {
      const d = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      d.setAttribute('class', cls)
      d.setAttribute('d', `M${a.x},${a.y} C${a.x},${(a.y + b.y) / 2} ${b.x},${(a.y + b.y) / 2} ${b.x},${b.y}`)
      el.appendChild(d)
    }
  }
  const customs = pts[0], ceo = pts[1]
  if (customs && ceo) path(bottom(customs), top(ceo))
  pts.slice(2).forEach(p => ceo && path(bottom(ceo), top(p)))
}
onMounted(() => { load(); timer = setInterval(load, 15000); window.addEventListener('resize', drawLines) })
onUnmounted(() => { clearInterval(timer); window.removeEventListener('resize', drawLines) })
</script>
