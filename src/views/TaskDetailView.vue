<template>
  <div class="view">
    <div class="page-title">任务详情 <span class="muted" style="font-size:14px">{{ taskId }}</span></div>
    <div class="page-sub">数据来源 GET /api/v1/tasks/{id} · /timeline · /subtasks/{agent} · /evidence · 3s 局部自动刷新<span v-if="lastRefresh">（最近更新 {{ lastRefresh }}）</span></div>
    <div class="error-box" v-if="error">{{ error }}</div>

    <div class="kpi-row" v-if="t">
      <div class="card"><div class="muted" style="font-size:12px">状态</div><div class="metric" style="font-size:20px">{{ t.status }}</div></div>
      <div class="card"><div class="muted" style="font-size:12px">结论</div><div class="metric" style="font-size:20px">{{ t.decision || '—' }}</div></div>
      <div class="card"><div class="muted" style="font-size:12px">条码</div><div class="metric" style="font-size:14px; word-break: break-all">{{ t.barcode || '—' }}</div></div>
      <div class="card"><div class="muted" style="font-size:12px">包裹号</div><div class="metric" style="font-size:14px; word-break: break-all">{{ t.versions_json?.parcel_id || '—' }}</div></div>
      <div class="card"><div class="muted" style="font-size:12px">风险等级</div><div class="metric" style="font-size:20px">{{ t.risk_level || '—' }}</div></div>
    </div>

    <!-- 各 Agent 版本结论（versions_json） -->
    <div class="card" v-if="t" style="margin-bottom:14px">
      <h3>各 Agent 结论与版本</h3>
      <table><thead><tr><th>Agent</th><th>结论</th><th>依据</th></tr></thead>
        <tbody>
          <tr v-for="(v, k) in conclusions" :key="k">
            <td>{{ k }}</td><td>{{ v.text }}</td><td class="muted">{{ v.basis }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:14px">
      <div class="card">
        <h3>任务时间线（events + steps）</h3>
        <StatusSteps :steps="timelineSteps" />
      </div>
      <div>
        <div class="card" style="margin-bottom:14px">
          <h3>子任务留痕（subtasks）</h3>
          <div class="task-item" v-for="s in subtasks" :key="s.subtask_id">
            <span><span class="status-dot" :class="s.status === 'SUCCEEDED' ? 'done' : s.status === 'RUNNING' ? 'running' : 'fail'" style="display:inline-block"></span>
              {{ s.agent_name }} v{{ s.agent_version }}</span>
            <span class="muted">{{ s.status }} · 重试 {{ s.retry_count }} · {{ (s.start_at || '').slice(11, 19) }}</span>
          </div>
          <div class="empty" v-if="!subtasks.length">暂无子任务</div>
        </div>
        <div class="card" v-if="evidence?.length">
          <h3>证据与引用（evidence / citations）</h3>
          <div class="task-item" v-for="(ev, i) in evidence" :key="i">
            <span>{{ ev.title || ev.image_key || ev.kind }}</span>
            <span class="muted">{{ ev.basis || ev.source || '' }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- 人工复核提交（有权限时） -->
    <div class="card" style="margin-top:14px">
      <h3>人工复核 / 处置</h3>
      <div class="toolbar">
        <select v-model="review.action" style="width: 180px">
          <option value="AGREE_AI">采信 AI 结论</option>
          <option value="OVERTURN">改判 AI 结论</option>
          <option value="ASK_EXPERT">提交关务专家</option>
        </select>
        <input v-model="review.reason" placeholder="改判原因（必填改判时）" style="flex:1" />
        <button class="btn primary" @click="submit" :disabled="submitting">提交</button>
        <button class="btn" @click="replay" :disabled="submitting" title="POST /tasks/{id}/replay">断点重跑</button>
      </div>
      <div class="muted" style="font-size:12px">写接口自动携带 Idempotency-Key（后端幂等裁判）</div>
      <div class="error-box" v-if="msg && msg.startsWith('E')">{{ msg }}</div>
      <div class="tag ok" v-else-if="msg">{{ msg }}</div>
    </div>
  </div>
</template>
<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount } from 'vue'
import { useRoute } from 'vue-router'
import { endpoints } from '../api/endpoints'
import StatusSteps from '../components/StatusSteps.vue'
import { fmtTime } from '../utils/time'

const route = useRoute()
const taskId = route.params.taskId
const t = ref(null), timeline = ref([]), subtasks = ref([]), evidence = ref([]), error = ref('')
const xray = ref(null), workOrder = ref(null)
const submitting = ref(false), msg = ref('')
const review = reactive({ action: 'AGREE_AI', reason: '' })

// ---- 局部自动刷新：各区块独立拉取 + 差分更新（数据变化才赋值，Vue 仅重渲染变化区块） ----
const REFRESH_MS = 3000
const TERMINAL = new Set(['PASS', 'FAIL', 'ARCHIVED', 'REVISED'])
let timer = null
const lastRaw = { detail: '', timeline: '', subtasks: '', evidence: '' }
const lastRefresh = ref('')
const agents = ref(['A1', 'A2', 'A3', 'A4'])   // 轮询的子任务 Agent 集合，动态扩充

function changed(key, data) {
  const sig = JSON.stringify(data)
  if (sig === lastRaw[key]) return false
  lastRaw[key] = sig
  return true
}
async function loadDetail() {
  // detail 接口返回 {task, xray, verify, work_order, events, ...} 包装结构
  const d = await endpoints.task(taskId)
  if (changed('detail', d)) {
    t.value = d?.task || d
    xray.value = d?.xray || null
    workOrder.value = d?.work_order || null
    // Agent 集合动态扩充（versions_json.agent_versions 含已运行的 Agent）
    const more = Object.keys(d?.task?.versions_json?.agent_versions || {})
    for (const a of more) if (!agents.value.includes(a)) agents.value.push(a)
  }
  return d
}
async function loadTimeline() {
  const r = await endpoints.taskTimeline(taskId).catch(() => null)
  const items = r?.items || []
  if (changed('timeline', items)) timeline.value = items
}
async function loadSubtasks() {
  // 子任务：按 agent 维度返回 {subtask, steps}；404 = 该 Agent 无子任务，跳过
  const found = []
  for (const a of agents.value) {
    const s = await endpoints.taskSubtasks(taskId, a).catch(() => null)
    if (s?.subtask) found.push(s.subtask)
  }
  found.sort((x, y) => (x.agent_name || '').localeCompare(y.agent_name || ''))
  if (changed('subtasks', found)) subtasks.value = found
}
async function loadEvidence() {
  const r = await endpoints.taskEvidence(taskId).catch(() => null)
  const items = r?.items || []
  if (changed('evidence', items)) evidence.value = items
}
async function refreshAll() {
  try {
    await Promise.all([loadDetail(), loadTimeline(), loadEvidence()])
    await loadSubtasks()
    lastRefresh.value = new Date().toLocaleTimeString()
  } catch (e) { /* 轮询期间的单次失败不打断页面，下一周期重试 */ }
}
function schedule() {
  if (timer) clearInterval(timer)
  timer = setInterval(async () => {
    if (document.hidden) return                       // 页面隐藏时暂停轮询
    const st = t.value?.status
    if (st && TERMINAL.has(st)) { clearInterval(timer); timer = null; return }  // 终态停轮询
    await refreshAll()
  }, REFRESH_MS)
}

const conclusions = computed(() => {
  const v = t.value?.versions_json || {}
  const pick = (k, b) => (v[k] ? { text: v[k], basis: (v[b] || []).join('；') } : null)
  return Object.fromEntries(Object.entries({
    'A1 申报': pick('declaration_conclusion'),
    'A2 审图': xray.value ? { text: xrayText(xray.value), basis: `综合置信度 ${xray.value.ai_confidence ?? '—'} · ${xray.value.review_action || '未复核'}` } : pick('xray_conclusion'),
    'A3 电商': pick('ecom_conclusion'), 'A4 查验': pick('verify_conclusion'),
    'A5 工单': workOrder.value ? { text: `工单 ${workOrder.value.work_order_id}（${workOrder.value.status}）`, basis: `AI 建议 ${workOrder.value.ai_decision} · ${workOrder.value.ai_risk_level}` } : pick('workorder_conclusion'),
    '网关': { text: v.gateway_branch, basis: (v.basis || []).join('；') },
  }).filter(([, x]) => x && x.text))
})
const timelineSteps = computed(() => (Array.isArray(timeline.value) ? timeline.value : []).map(e => ({
  title: `${e.event_type || ''} ${e.actor || ''}`,
  desc: `${e.reason || e.detail || ''} · ${fmtTime(e.ts)}`,
  status: /PASS|DONE|OK/.test(e.reason || '') ? 'done' : /FAIL|ERROR/.test(e.reason || '') ? 'fail' : 'done',
  tag: e.event_type,
})))
function xrayText(x) {
  const objs = x.objects || []
  if (!objs.length) return `${x.label || x.ai_category}（${x.status}）`
  const list = objs.map(o => `${o.label || o.category}（置信度 ${o.confidence != null ? Number(o.confidence).toFixed(2) : '—'}）`).join('、')
  return `${list} · ${objs.length} 个目标（${x.status}）`
}

onMounted(async () => {
  try { await refreshAll() } catch (e) { error.value = `${e.code || ''} ${e.message}` }
  schedule()
})
onBeforeUnmount(() => { if (timer) clearInterval(timer) })
async function submit() {
  const opinionMap = { AGREE_AI: '人工采信 AI 结论', OVERTURN: '人工改判 AI 结论', ASK_EXPERT: '提交关务专家处置' }
  if (review.action === 'OVERTURN' && !(review.reason || '').trim()) { msg.value = 'E 改判时必须填写改判原因'; return }
  submitting.value = true
  try {
    const out = await endpoints.humanReview(taskId, {
      action: review.action,
      opinion: (review.reason || '').trim() || opinionMap[review.action] || '人工介入',
    })
    // 已进⑤的任务：接口只记录介入事件并返回工单，终裁需走工单决策接口
    const wo = out?.work_order
    msg.value = wo ? `OK 已记录介入意见；任务已生成工单 ${wo.work_order_id}（AI 建议 ${wo.ai_decision}），终裁请到「人工复核」页提交`
      : 'OK 已提交，人工复核结论已生效（以人工为准）'
    await refreshAll()   // 提交成功立即刷新状态/工单/时间线，不等下一轮询周期
  }
  catch (e) { msg.value = `E ${e.code || ''} ${e.message}` }
  finally { submitting.value = false }
}
async function replay() {
  submitting.value = true
  try { await endpoints.postReplay(taskId, {}); msg.value = 'OK 已触发断点重跑（Checkpoint：已有产物不重算）' }
  catch (e) { msg.value = `E ${e.code || ''} ${e.message}` }
  finally { submitting.value = false }
}
</script>
