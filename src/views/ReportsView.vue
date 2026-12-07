<template>
  <div class="view">
    <div class="page-title">报表中心</div>
    <div class="page-sub">数据来源 GET /api/v1/stats · /accuracy · /inspections · /risk-ledger · 日报导出 /reports/{period}/{day}/export</div>
    <div class="error-box" v-if="error">{{ error }}</div>

    <div class="kpi-row" v-if="s">
      <div class="card" v-for="k in kpis" :key="k.label">
        <div class="muted" style="font-size:12px">{{ k.label }}</div>
        <div class="metric">{{ k.value }}<small v-if="k.unit">{{ k.unit }}</small></div>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <h3>日报导出</h3>
      <div class="toolbar">
        <select v-model="period" style="width: 130px"><option value="daily">日报</option><option value="weekly">周报</option></select>
        <input v-model="day" type="date" />
        <a class="btn primary" :href="exportUrl" target="_blank">导出（OBS 预签名 URL）</a>
      </div>
    </div>

    <CursorTable title="查验明细（inspections）" :fetcher="fetchInspections" :columns="insCols" style="margin-bottom:14px" />
    <CursorTable title="风险台账（risk-ledger，外锚定审计）" :fetcher="fetchLedger" :columns="ledgerCols" />
  </div>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue'
import { endpoints } from '../api/endpoints'
import CursorTable from '../components/CursorTable.vue'
import { fmtTime } from '../utils/time'

const s = ref(null), error = ref(''), period = ref('daily'), day = ref(new Date().toISOString().slice(0, 10))
const exportUrl = computed(() => endpoints.exportReport(period.value, day.value, 'csv'))
const kpis = computed(() => [
  { label: '今日查验量', value: s.value?.parcel_total ?? '—', unit: '票' },
  { label: '自动化率', value: s.value?.auto_pass_rate != null ? (s.value.auto_pass_rate * 100).toFixed(1) : '—', unit: '%' },
  { label: '放行', value: s.value?.pass_total ?? '—', unit: '票' },
  { label: '转人工', value: s.value?.human_reviewed ?? '—', unit: '单' },
  { label: '误报率', value: s.value?.false_positive_rate != null ? (s.value.false_positive_rate * 100).toFixed(1) : '—', unit: '%' },
])
const fetchInspections = cursor => endpoints.inspections({ cursor })
// inspections 混排两种行：WORK_ORDER（工单终裁）用 parcel_id / final_decision；XRAY_REVIEW（审图复核）用 human_decision
const insCols = [
  { key: 'task_id', label: '任务号' },
  { key: 'barcode', label: '条码', render: r => r.barcode || r.parcel_id || '—' },
  { key: 'decision', label: '结论', render: r => r.decision || r.final_decision || r.human_decision || '—' },
  { key: 'risk_level', label: '风险', render: r => r.risk_level || r.ai_risk_level || '—' },
  { key: 'ts', label: '时间', render: r => fmtTime(r.ts || r.reviewed_at || r.created_at || '—') },
]
const fetchLedger = cursor => endpoints.riskLedger({ cursor })
const ledgerCols = [
  { key: 'task_id', label: '任务号' }, { key: 'anchor', label: '外锚（OBS WORM）' },
  { key: 'sha256', label: '内容哈希', render: r => (r.sha256 || '—').slice(0, 18) + '…' },
  { key: 'ts', label: '时间', render: r => fmtTime(r.ts) },
]
onMounted(async () => { try { s.value = await endpoints.stats({ day: day.value }) } catch (e) { error.value = `${e.code || ''} ${e.message}` } })
</script>
