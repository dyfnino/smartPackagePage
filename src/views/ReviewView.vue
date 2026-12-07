<template>
  <div class="view">
    <div class="page-title">人工复核</div>
    <div class="page-sub">② 审图复核：60s 内人工可改判，超时自动按 AI 结论交付（已复核）· ⑤ 工单终裁：AI 建议有嫌疑才建单，可放行通过（任务转 PASS）</div>
    <div class="toolbar">
      <select v-model="status" style="width: 160px" @change="reload">
        <option value="">全部</option><option value="WAIT_HUMAN">待复核</option><option value="DELIVERED">已交付</option>
      </select>
      <button class="btn primary" @click="reload">刷新</button>
    </div>
    <div class="error-box" v-if="error">{{ error }}</div>
    <div class="error-box" v-if="msg && msg.startsWith('E')">{{ msg.slice(2) }}</div>
    <div class="error-box" v-if="woMsg && woMsg.startsWith('E')">{{ woMsg.slice(2) }}</div>

    <CursorTable ref="table" title="审图复核队列" :fetcher="fetchFindings" :columns="cols" :on-row-click="true"
      :highlight="selected" @row-click="onSelect" />
    <CursorTable ref="woTable" title="人工工单（⑤，按包裹号决策）" :fetcher="fetchWorkOrders" :columns="woCols"
      :on-row-click="true" :highlight="woSelected" @row-click="onWoSelect" style="margin-top:14px" />

    <!-- 复核提交抽屉（简化为内联表单） -->
    <div class="card" style="margin-top:14px" v-if="selected">
      <h3>复核提交 · {{ selected.task_id }}</h3>
      <div class="muted" style="margin-bottom:10px">
        AI 结论：{{ selected.label }}（置信度 {{ selected.ai_confidence ?? '—' }}）· 状态 {{ STATUS_CN[selected.status] || selected.status }}
      </div>
      <div class="toolbar">
        <select v-model="form.review_action" style="width: 170px">
          <option value="无嫌疑">无嫌疑（采信 AI）</option><option value="有嫌疑">有嫌疑（人工改判）</option>
        </select>
        <input v-model="form.overturn_reason" placeholder="复核意见 / 改判原因（必填）" style="flex:1" />
        <button class="btn primary" @click="submit" :disabled="busy">提交复核</button>
      </div>
      <span class="tag ok" v-if="msg && !msg.startsWith('E')">{{ msg }}</span>
    </div>

    <!-- ⑤ 工单终裁：AI 建议有嫌疑才建单；人工放行通过 → 任务直接 PASS，整个任务结束 -->
    <div class="card" style="margin-top:14px" v-if="woSelected">
      <h3>工单终裁 · {{ woSelected.work_order_id }}</h3>
      <div class="muted" style="margin-bottom:10px">
        包裹 {{ woSelected.parcel_id }} · AI 建议：{{ woSelected.ai_decision || '—' }}（{{ woSelected.ai_risk_level || '—' }}）
      </div>
      <div class="toolbar">
        <select v-model="woForm.decision" style="width: 220px">
          <option value="PASS">放行通过（任务转 PASS）</option>
          <option value="FAIL">不通过（任务转 FAIL）</option>
        </select>
        <input v-model="woForm.opinion" placeholder="终裁意见（必填，写入台账）" style="flex:1" />
        <button class="btn primary" @click="submitWo" :disabled="busy">提交终裁</button>
      </div>
      <span class="tag ok" v-if="woMsg && !woMsg.startsWith('E')">{{ woMsg }}</span>
    </div>
  </div>
</template>
<script setup>
import { ref, reactive } from 'vue'
import { endpoints } from '../api/endpoints'
import CursorTable from '../components/CursorTable.vue'
import { fmtTime } from '../utils/time'

const STATUS_CN = { WAIT_HUMAN: '待复核', DELIVERED: '已交付' }

const status = ref(''), table = ref(null), selected = ref(null), error = ref('')
const busy = ref(false), msg = ref('')
const form = reactive({ review_action: '无嫌疑', overturn_reason: '' })
const woTable = ref(null), woSelected = ref(null), woMsg = ref('')
const woForm = reactive({ decision: 'PASS', opinion: '' })

function onWoSelect(row) {
  if (row.status !== 'OPEN') {                    // ARCHIVED 已终裁（revision 改判走后端 revision 接口）
    woSelected.value = null
    woMsg.value = `E 工单 ${row.work_order_id} 已终裁归档，无需处理`
    return
  }
  woSelected.value = row
  woMsg.value = ''
  woForm.decision = 'PASS'
  woForm.opinion = ''
}

async function submitWo() {
  if (!(woForm.opinion || '').trim()) { woMsg.value = 'E 终裁意见必填（写入台账追溯）'; return }
  busy.value = true
  try {
    await endpoints.workOrderDecision(woSelected.value.parcel_id, {
      decision: woForm.decision, opinion: woForm.opinion.trim(),
    })
    woMsg.value = woForm.decision === 'PASS'
      ? 'OK 终裁已提交：放行通过，任务已 PASS，台账已落（人工），整个任务结束'
      : 'OK 终裁已提交：不通过，任务已 FAIL，台账已落（人工）并触发告警'
    woSelected.value = null
    woTable.value?.reload()
    table.value?.reload()
  } catch (e) { woMsg.value = `E ${e.code || ''} ${e.message}` }
  finally { busy.value = false }
}

function onSelect(row) {
  if (row.status !== 'WAIT_HUMAN') {           // 已交付 / 超时交付的不再处于复核窗口（XRAY_NOT_IN_REVIEW）
    selected.value = null
    msg.value = `E 该审图结论状态为 ${STATUS_CN[row.status] || row.status}，已不在复核窗口，无需提交`
    return
  }
  selected.value = row
  msg.value = ''
  form.review_action = '无嫌疑'
  form.overturn_reason = ''
}

const fetchFindings = cursor => endpoints.xrayFindings({ status: status.value, cursor })
const fetchWorkOrders = cursor => endpoints.workOrders({ status: 'OPEN', cursor })
const cols = [
  { key: 'task_id', label: '任务号', width: '170px' }, { key: 'label', label: 'AI 结论' },
  { key: 'confidence', label: '置信度', render: r => r.ai_confidence ?? '—' },
  { key: 'review_deadline', label: '复核截止', render: r => fmtTime(r.review_deadline || '—') },
  { key: 'status', label: '状态', render: r => `<span class="tag ${r.status === 'WAIT_HUMAN' ? 'warn' : 'ok'}">${STATUS_CN[r.status] || r.status}</span>` },
  { key: 'op', label: '操作', render: r => r.status === 'WAIT_HUMAN' ? '<span class="tag warn">点击行复核</span>' : '<span class="muted">已复核</span>' },
]
const woCols = [
  { key: 'work_order_id', label: '工单号', width: '170px' },
  { key: 'parcel_id', label: '包裹号' },
  { key: 'status', label: '状态', render: r => `<span class="tag ${r.status === 'OPEN' ? 'warn' : 'ok'}">${r.status}</span>` },
  { key: 'ai_decision', label: 'AI 建议', render: r => `${r.ai_decision || '—'} · ${r.ai_risk_level || ''}` },
  { key: 'final_decision', label: '终裁', render: r => r.final_decision || '待终裁' },
  { key: 'created_at', label: '创建时间', render: r => fmtTime(r.created_at || '') },
  { key: 'op', label: '操作', render: r => r.status === 'OPEN' ? '<span class="tag warn">点击行终裁（可放行通过）</span>' : '<span class="muted">已归档</span>' },
]
function reload() { error.value = ''; table.value?.reload(); woTable.value?.reload() }
async function submit() {
  if (!(form.overturn_reason || '').trim()) { msg.value = 'E 复核意见 / 改判原因必填'; return }
  busy.value = true
  try {
    await endpoints.submitReview(selected.value.task_id, {
      review_action: form.review_action,
      overturn_reason: form.overturn_reason.trim(),
    })
    msg.value = 'OK 复核结论已提交（DELIVERED），两份结论已推 ④'
    table.value?.reload()
  } catch (e) { msg.value = `E ${e.code || ''} ${e.message}` }
  finally { busy.value = false }
}
</script>
