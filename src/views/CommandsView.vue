<template>
  <div class="view">
    <div class="page-title">指令中心</div>
    <div class="page-sub">运维指令下发 / 审批 / 回滚 · 数据来源 GET /api/v1/commands（approve → dispatch 两段式，异常指令需 supervisor 审批）</div>

    <div class="card" style="margin-bottom:14px">
      <h3>下发新指令</h3>
      <div class="toolbar">
        <select v-model="form.type" style="width: 220px">
          <option v-for="t in types" :key="t.type || t" :value="t.type || t">{{ t.name || t.type || t }}</option>
        </select>
        <input v-model="form.task_ids" placeholder='目标（如任务号，逗号分隔）' style="flex:1" />
        <input v-model="form.reason" placeholder="指令原因（审计留痕）" style="flex:1" />
        <button class="btn primary" @click="submit" :disabled="busy">提交（需审批）</button>
      </div>
      <div class="error-box" v-if="msg && msg.startsWith('E')">{{ msg }}</div>
      <span class="tag ok" v-else-if="msg">{{ msg }}</span>
    </div>

    <CursorTable ref="table" title="指令列表"
      :fetcher="fetcher"
      :columns="cols" />
  </div>
</template>
<script setup>
import { ref, reactive, onMounted } from 'vue'
import { endpoints } from '../api/endpoints'
import CursorTable from '../components/CursorTable.vue'

const types = ref([]), table = ref(null), busy = ref(false), msg = ref('')
const form = reactive({ type: '', task_ids: '', reason: '' })
const fetcher = cursor => endpoints.commands({ cursor })
const cols = [
  { key: 'command_id', label: '指令号', width: '190px' },
  { key: 'type', label: '类型' },
  { key: 'status', label: '状态', render: r => {
    const cls = { DONE: 'ok', PENDING: 'warn', APPROVED: 'warn', EXECUTING: 'warn', REJECTED: 'fail', FAILED: 'fail', ROLLED_BACK: 'fail' }
    return `<span class="tag ${cls[r.status] || ''}">${r.status}</span>` } },
  { key: 'submitted_by', label: '提交人' },
  { key: 'reason', label: '原因' },
  { key: 'op', label: '操作', render: r => {
    if (r.status === 'PENDING') return `<button class="btn" data-cmd="${r.command_id}" data-act="approve">审批</button> <button class="btn danger" data-cmd="${r.command_id}" data-act="reject">拒绝</button>`
    if (r.status === 'APPROVED') return `<button class="btn primary" data-cmd="${r.command_id}" data-act="dispatch">下发</button>`
    if (r.status === 'DONE') return `<button class="btn" data-cmd="${r.command_id}" data-act="rollback">回滚</button>`
    return '—' } },
]

onMounted(async () => { types.value = await endpoints.commandTypes().catch(() => []) })
async function submit() {
  busy.value = true
  try {
    await endpoints.submitCommand({ type: form.type, task_ids: form.task_ids.split(',').map(s => s.trim()).filter(Boolean), reason: form.reason || undefined })
    msg.value = 'OK 已提交，等待审批（PENDING_APPROVAL）'
    table.value?.reload()
  } catch (e) { msg.value = `E ${e.code || ''} ${e.message}` }
  finally { busy.value = false }
}
</script>
