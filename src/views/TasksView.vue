<template>
  <div class="view">
    <div class="page-title">任务中心</div>
    <div class="page-sub">数据来源 GET /api/v1/tasks（keyset 游标分页）· 点击行进入任务详情</div>
    <div class="toolbar">
      <input v-model="q.barcode" placeholder="条码 / 包裹号" style="width: 200px" @keyup.enter="reload" />
      <select v-model="q.status" style="width: 160px">
        <option value="">全部状态</option>
        <option v-for="s in statuses" :key="s" :value="s">{{ s }}</option>
      </select>
      <select v-model="q.decision" style="width: 160px">
        <option value="">全部结论</option>
        <option>放行</option><option>查验</option><option>退运</option><option>转人工</option>
      </select>
      <input v-model="q.date" type="date" style="width: 150px" />
      <button class="btn primary" @click="reload">查询</button>
    </div>
    <div class="error-box" v-if="error">{{ error }}</div>
    <CursorTable ref="table" title="任务列表"
      :fetcher="fetcher"
      :columns="cols"
      @row-click="r => $router.push(`/tasks/${r.task_id}`)" />
  </div>
</template>
<script setup>
import { ref, reactive } from 'vue'
import { endpoints } from '../api/endpoints'
import CursorTable from '../components/CursorTable.vue'

const statuses = ['IMAGE_READY', 'CREATED', 'RUNNING', 'WAIT_AGENT', 'HUMAN_REVIEW', 'WORK_ORDER', 'DECIDED', 'PASSED', 'FAILED', 'ARCHIVED']
const q = reactive({ barcode: '', status: '', decision: '', date: '' })
const table = ref(null), error = ref('')

const fetcher = cursor => endpoints.tasks({ barcode: q.barcode || undefined, status: q.status || undefined, decision: q.decision || undefined, date: q.date || undefined, cursor })
const cols = [
  { key: 'task_id', label: '任务号', width: '170px' },
  { key: 'barcode', label: '条码', width: '140px' },
  { key: 'parcel_id', label: '包裹号', width: '160px' },
  { key: 'status', label: '状态', render: r => tag(r.status) },
  { key: 'decision', label: '结论', render: r => r.decision || '—' },
  { key: 'source_tag', label: '来源', render: r => r.source_tag || '—' },
  { key: 'created_at', label: '创建时间', render: r => (r.created_at || '').slice(0, 19) },
]
function tag(s) { if (!s) return '—'; const cls = { PASSED: 'ok', DECIDED: 'ok', FAILED: 'fail', HUMAN_REVIEW: 'warn', WORK_ORDER: 'warn' }[s] || ''; return `<span class="tag ${cls}">${s}</span>` }
function reload() { error.value = ''; table.value?.reload() }
</script>
