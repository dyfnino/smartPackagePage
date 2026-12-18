<template>
  <div class="view">
    <div class="ov-head">
      <div>
        <div class="page-title">总览大屏</div>
        <div class="page-sub">数据来源 GET /api/v1/overview · 每 15s 自动刷新 · 海关查验主管 → CEO 编排 → 各子 Agent</div>
      </div>
      <button class="btn primary demo-btn" @click="openDemo">演示</button>
    </div>
    <div class="error-box" v-if="error">{{ error }}</div>

    <!-- KPI 行 -->
    <div class="kpi-row" v-if="ov">
      <div class="card" v-for="k in kpis" :key="k.label">
        <div class="muted" style="font-size:12px">{{ k.label }}</div>
        <div class="metric">{{ k.value }}<small v-if="k.unit">{{ k.unit }}</small></div>
      </div>
    </div>

    <!-- 拓扑图（左→右业务链）：海关查验主管 → CEO → A1申报核对 → A2审图 → A4综合查验 → A5人工工单；
         支线（下行）：A4 查知识库(A6)、CEO 巡检出日报(A7)。连线动态绘制 -->
    <div class="topology" v-if="ov">
      <svg class="connections-svg" ref="svg"></svg>

      <!-- 子 Agent Table 按钮行（快速导航）：点击进入对应 Agent 详情 -->
      <div class="agent-table-row">
        <button v-for="a in agents" :key="a.key" class="btn agent-table-btn"
                @click="$router.push(`/agents/${a.key}`)">
          {{ a.label }}
        </button>
      </div>

      <div class="flow-grid">
        <div class="customs-node" data-agent="CUSTOMS">
          <div style="font-weight:700">海关查验主管</div>
          <div class="ceo-desc">过机触发 · 放行 / 查验指令</div>
        </div>
        <div class="ceo-node" data-agent="CEO">
          <div class="ceo-title">CEO Agent <TrafficLight :light="ov.ceo_light || ov.watcher_light || 'OK'" /></div>
          <div class="ceo-desc">编排 · 台账唯一写者 · 每小时巡检</div>
        </div>
        <div class="agent-col" v-for="a in mainChain" :key="a.key" :data-agent="a.key">
          <AgentCard :agent="a.key" :title="a.label" :info="agentInfo(a.key)" :task="agentTask(a.key)" />
        </div>
        <!-- 第二行支线：A7 在 CEO 下方（第2列）、A6 在 A4 下方（第5列） -->
        <div class="agent-col" v-for="a in supportAgents" :key="a.key" :data-agent="a.key"
             :style="{ gridColumn: a.col }">
          <AgentCard :agent="a.key" :title="a.label" :info="agentInfo(a.key)" :task="agentTask(a.key)" />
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

    <!-- 演示弹窗：只输入包裹号 → POST /api/v1/ingest/demo-package（操作文档 §11.5/§11.6）触发全链 -->
    <div class="modal-mask" v-if="demo.show" @click.self="closeDemo">
      <div class="card demo-modal">
        <h3>演示 · 按包裹号提交 <span class="muted" style="font-size:12px">POST /api/v1/ingest/demo-package → IngestService.submit</span></h3>
        <div class="muted" style="font-size:12.5px; margin-bottom:10px">
          只需输入包裹号：后端按 CXIIMS 对外接口拉取申报原文（§11.5）+ X 光原图（§11.6），
          写入申报表后直接调 submit（entry=manual 人工粘贴），触发 INGEST → CEO → A1/A2/A4 → 网关 全链流程。
        </div>
        <input class="demo-input" v-model="demo.pkgNo" placeholder="包裹号，如 CN260122120000000000001013785"
               @keyup.enter="submitDemo" />
        <div class="error-box" v-if="demo.error">{{ demo.error }}</div>
        <div v-if="demo.result" class="demo-result">
          <div style="margin-bottom:6px">
            <span class="tag ok">accepted {{ demo.result.accepted }}</span>
            <span class="tag fail" v-if="demo.result.rejected">rejected {{ demo.result.rejected }}</span>
          </div>
          <div v-if="demo.result.package" class="muted" style="font-size:12.5px">
            包裹 {{ demo.result.package.parcel_id }} · {{ demo.result.package.goods_lines }} 行商品
            （{{ demo.result.package.goods_summary }}） · 发件 {{ demo.result.package.sender }} ·
            图像 {{ Math.round((demo.result.image?.size || 0) / 1024) }}KB
          </div>
          <div class="task-item" v-for="(r, i) in demo.result.results || []" :key="i">
            <span>{{ r.barcode || '（条码待绑定）' }}
              <span class="tag" :class="okResults.includes(r.result) ? 'ok' : 'fail'">{{ r.result }}</span>
              <span class="muted">{{ r.status }}</span>
            </span>
            <span>
              <span v-if="r.message" class="muted" style="margin-right:8px">{{ r.message }}</span>
              <RouterLink v-if="r.task_id" :to="`/tasks/${r.task_id}`" class="task-val">任务 {{ r.task_id }}</RouterLink>
            </span>
          </div>
        </div>
        <div class="demo-footer">
          <button class="btn" @click="closeDemo">关闭</button>
          <button class="btn primary" :disabled="demo.busy" @click="submitDemo">
            {{ demo.busy ? '提交中…' : '提交触发流程' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { endpoints } from '../api/endpoints'
import AgentCard from '../components/AgentCard.vue'
import TrafficLight from '../components/TrafficLight.vue'

const ov = ref(null), patrol = ref(null), kbh = ref(null), error = ref(''), svg = ref(null)
const agents = [
  { key: 'A1', label: '申报核对' }, { key: 'A2', label: '审图' },
  { key: 'A4', label: '综合查验' }, { key: 'A5', label: '人工工单' },
  { key: 'A6', label: '知识库' }, { key: 'A7', label: '日报出报' },
]
// 左→右主链（PRD 5.1 路由）：①申报核对 → ②审图 → ④综合查验 → ⑤人工工单；
// 支线：④综合查验查⑥知识库（col 5）、CEO 巡检⑦日报出报（col 2）
const mainChain = agents.filter(a => ['A1', 'A2', 'A4', 'A5'].includes(a.key))
const supportAgents = [
  { ...agents.find(a => a.key === 'A7'), col: '2' },
  { ...agents.find(a => a.key === 'A6'), col: '5' },
]
// 各 Agent 详情（含下部指标 card / 红绿灯 / 心跳），来自 GET /api/v1/agents/{agent}
const agentInfos = ref({})
const agentInfo = key => agentInfos.value?.[key] || {}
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
    // 各 Agent 详情（含下部指标 card）+ 最新子任务，失败/超时不阻塞总览
    const details = await Promise.all(agents.map(a => endpoints.agentDetail(a.key).catch(() => null)))
    agentInfos.value = Object.fromEntries(agents.map((a, i) => [a.key, details[i] || {}]))
    agentTasks.value = Object.fromEntries(agents.map((a, i) => [a.key, details[i]?.recent_tasks?.[0] || {}]))
    await nextTick(); drawLines()
  } catch (e) { error.value = `${e.code || ''} ${e.message}` }
}
// SVG 贝塞尔连线（左→右业务链）：主链水平连（右边缘中点→左边缘中点），支线垂直连（底边中点→顶边中点）；
// 每条连接画两层 —— svg-line-base 常显线 + svg-line-flow 白色跑马灯流动线（样式不变）
function drawLines() {
  const el = svg.value
  if (!el) return
  el.innerHTML = ''
  const rect = el.closest('.topology').getBoundingClientRect()
  const rel = n => { const r = n.getBoundingClientRect(); return {
    left: r.left - rect.left, right: r.right - rect.left, top: r.top - rect.top, bottom: r.bottom - rect.top,
    cx: r.left - rect.left + r.width / 2, cy: r.top - rect.top + r.height / 2 } }
  const nodes = {}
  for (const n of el.parentElement.querySelectorAll('[data-agent]')) nodes[n.dataset.agent] = rel(n)
  const path = (a, b, vertical) => {
    for (const cls of ['svg-line-base', 'svg-line-flow']) {
      const d = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      d.setAttribute('class', cls)
      // 水平链：控制点横向外推；垂直支线：控制点纵向外推（原贝塞尔样式）
      const c = vertical
        ? `M${a.cx},${a.bottom} C${a.cx},${(a.bottom + b.top) / 2} ${b.cx},${(a.bottom + b.top) / 2} ${b.cx},${b.top}`
        : `M${a.right},${a.cy} C${(a.right + b.left) / 2},${a.cy} ${(a.right + b.left) / 2},${b.cy} ${b.left},${b.cy}`
      d.setAttribute('d', c)
      el.appendChild(d)
    }
  }
  // 主链（水平左→右）：海关查验主管 → CEO → A1 → A2 → A4 → A5
  for (const [a, b] of [['CUSTOMS', 'CEO'], ['CEO', 'A1'], ['A1', 'A2'], ['A2', 'A4'], ['A4', 'A5']])
    if (nodes[a] && nodes[b]) path(nodes[a], nodes[b], false)
  // 支线（垂直下连）：CEO → ⑦日报出报（巡检）、A4 → ⑥知识库（查库）
  for (const [a, b] of [['CEO', 'A7'], ['A4', 'A6']])
    if (nodes[a] && nodes[b]) path(nodes[a], nodes[b], true)
}
onMounted(() => { load(); timer = setInterval(load, 15000); window.addEventListener('resize', drawLines) })
onUnmounted(() => { clearInterval(timer); window.removeEventListener('resize', drawLines) })

// ---- 演示按钮：只输入包裹号，后端拉申报+X光原图后直调 submit，触发接入→核验全链 ----------------
const okResults = ['SUCCESS', 'RESCAN', 'DEDUP', 'ACCEPTED']
const demo = reactive({ show: false, pkgNo: '', busy: false, error: '', result: null })
async function openDemo() {
  demo.show = true; demo.error = ''; demo.result = null
  demo.pkgNo = 'CN2601221200010000000010244832'        // 操作文档 §11.5 示例包裹号，可改
}
function closeDemo() { demo.show = false }
async function submitDemo() {
  demo.busy = true; demo.error = ''; demo.result = null
  try {
    if (!demo.pkgNo.trim()) throw new Error('请输入包裹号')
    // 提交走 POST /api/v1/ingest/demo-package：后端取申报（§11.5）+ X 光原图（§11.6）后直接调 submit
    demo.result = await endpoints.ingestDemoPackage(demo.pkgNo.trim())
    await patchAsyncTasks()                                 // 异步受理（DOWNLOADING）时回填 task_id
    load()                                                   // 提交后立即刷新 KPI / Agent 卡片
  } catch (e) {
    demo.error = `${e.code || ''} ${e.message}`
  } finally { demo.busy = false }
}
// 异步模式受理即返回 ACCEPTED / DOWNLOADING（无 task_id）：下载建任务通常 < 1s，按条码短轮询任务中心回填链接
async function patchAsyncTasks() {
  const pending = (demo.result?.results || []).filter(r => !r.task_id)
  if (!pending.length) return
  for (let i = 0; i < 4 && pending.some(r => !r.task_id); i++) {
    await new Promise(s => setTimeout(s, 900))
    for (const r of pending.filter(x => !x.task_id)) {
      try {
        const { items } = await endpoints.tasks({ barcode: r.barcode, source_tag: 'all' })
        const hit = items.find(t => t.barcode === r.barcode)
        if (hit) { r.task_id = hit.task_id; r.status = hit.status }
      } catch { return }
    }
  }
}
</script>

<style scoped>
/* 拓扑左→右业务链布局：第1行 主链（主管→CEO→A1→A2→A4→A5）；第2行 支线（A7 第2列 / A6 第5列）。
   节点视觉样式沿用 main.css（customs-node / ceo-node / agent-card），此处只管排布 */
.flow-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 14px; align-items: start; }
.ov-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 14px; }
.demo-btn { flex: none; font-weight: 600; }
.modal-mask {
  position: fixed; inset: 0; background: rgba(0, 0, 0, .66); z-index: 50;
  display: flex; align-items: center; justify-content: center; padding: 24px;
}
.demo-modal { width: 660px; max-width: 100%; max-height: 90vh; overflow: auto; }
.demo-input {
  width: 100%; font-family: Consolas, 'Courier New', monospace; font-size: 13.5px;
  padding: 9px 11px; border: 1px solid var(--border); border-radius: 6px; background: transparent;
  color: var(--text); outline: none;
}
.demo-input:focus { border-color: var(--accent, #4da3ff); }
.demo-result { margin-top: 12px; border-top: 1px solid var(--border); padding-top: 10px; display: grid; gap: 6px; }
.demo-footer { display: flex; justify-content: flex-end; gap: 10px; margin-top: 14px; }
</style>
