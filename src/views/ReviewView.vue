<template>
  <div class="view">
    <div class="page-title">人工复核</div>
    <div class="page-sub">② 审图复核窗口内的人工改判（以人工为准）· 数据来源 GET /api/v1/xray-findings + /work-orders</div>
    <div class="toolbar">
      <select v-model="status" style="width: 160px">
        <option value="">全部</option><option value="PENDING">待复核</option><option value="DELIVERED">已交付</option>
      </select>
      <button class="btn primary" @click="reload">刷新</button>
    </div>
    <div class="error-box" v-if="error">{{ error }}</div>

    <CursorTable ref="table" title="审图复核队列" :fetcher="fetchFindings" :columns="cols" />
    <CursorTable title="人工工单（⑤，按包裹号决策）" :fetcher="fetchWorkOrders" :columns="woCols" style="margin-top:14px" />

    <!-- 复核提交抽屉（简化为内联表单） -->
    <div class="card" style="margin-top:14px" v-if="selected">
      <h3>复核提交 · {{ selected.task_id }}</h3>
      <div class="muted" style="margin-bottom:10px">AI 结论：{{ selected.label }}（置信度 {{ selected.confidence }}）· 模式 {{ selected.mode }}</div>
      <div class="toolbar">
        <select v-model="form.review_action" style="width: 170px">
          <option value="AGREE">采信 AI</option><option value="OVERTURN_RISKY">改判为高风险</option>
          <option value="OVERTURN_SAFE">改判为正常</option>
        </select>
        <input v-model="form.overturn_reason" placeholder="改判原因（OVERTURN 必填）" style="flex:1" />
        <button class="btn primary" @click="submit" :disabled="busy">提交复核</button>
      </div>
      <div class="error-box" v-if="msg && msg.startsWith('E')">{{ msg }}</div>
      <span class="tag ok" v-else-if="msg">{{ msg }}</span>
    </div>
  </div>
</template>
<script setup>
import { ref, reactive } from 'vue'
import { endpoints } from '../api/endpoints'
import CursorTable from '../components/CursorTable.vue'

const status = ref(''), table = ref(null), selected = ref(null), error = ref('')
const busy = ref(false), msg = ref('')
const form = reactive({ review_action: 'AGREE', overturn_reason: '' })

const fetchFindings = cursor => endpoints.xrayFindings({ status: status.value || undefined, cursor })
const fetchWorkOrders = cursor => endpoints.workOrders({ cursor })
const cols = [
  { key: 'task_id', label: '任务号', width: '170px' }, { key: 'label', label: 'AI 结论' },
  { key: 'confidence', label: '置信度', render: r => r.confidence ?? '—' },
  { key: 'review_deadline', label: '复核截止', render: r => (r.review_deadline || '—').slice(0, 19) },
  { key: 'status', label: '状态', render: r => `<span class="tag ${r.status === 'PENDING' ? 'warn' : 'ok'}">${r.status}</span>` },
  { key: 'op', label: '操作', render: () => '<span class="muted">点击行选择</span>' },
]
const woCols = [
  { key: 'parcel_id', label: '包裹号' }, { key: 'status', label: '工单状态' },
  { key: 'decision', label: '决策', render: r => r.decision || '待决策' },
  { key: 'sla_breach', label: 'SLA', render: r => r.sla_breach ? '<span class="tag fail">已超时</span>' : '<span class="tag ok">正常</span>' },
]
function reload() { error.value = ''; table.value?.reload() }
async function submit() {
  busy.value = true
  try {
    await endpoints.submitReview(selected.value.task_id, { review_action: form.review_action, overturn_reason: form.overturn_reason || undefined })
    msg.value = 'OK 复核结论已提交，④ 将按人工改判结果继续（HITL）'
  } catch (e) { msg.value = `E ${e.code || ''} ${e.message}` }
  finally { busy.value = false }
}
</script>
