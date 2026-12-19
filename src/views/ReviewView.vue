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
    <span class="tag ok" v-if="woMsg && !woMsg.startsWith('E')" style="display:inline-block;margin-top:8px">{{ woMsg }}</span>

    <CursorTable ref="table" title="审图复核队列" :fetcher="fetchFindings" :columns="cols" :on-row-click="true"
      :highlight="selected" @row-click="onSelect" />
    <CursorTable ref="woTable" title="人工工单（⑤，按包裹号决策）" :fetcher="fetchWorkOrders" :columns="woCols"
      :on-row-click="true" @row-click="onWoSelect" style="margin-top:14px" />

    <!-- 复核提交抽屉（简化为内联表单）：附 X 光图 + AI 检出目标画框 -->
    <div class="card" style="margin-top:14px" v-if="selected">
      <h3>复核提交 · {{ selected.task_id }}</h3>
      <div style="display:grid; grid-template-columns: 1.1fr 1fr; gap:16px">
        <div>
          <div class="muted" v-if="selImage.loading" style="font-size:12px">图像加载中…</div>
          <XrayImageBoxes :image-url="selImage.imageUrl" :objects="selImage.objects" v-else />
        </div>
        <div>
          <div class="muted" style="margin-bottom:10px">
            AI 结论：{{ selected.label }}（置信度 {{ selected.ai_confidence ?? '—' }}）· 状态 {{ STATUS_CN[selected.status] || selected.status }}
          </div>
          <div class="muted" style="margin-bottom:10px" v-if="selImage.objects.length">
            检出 {{ selImage.objects.length }} 个目标：<span v-for="(o, i) in selImage.objects" :key="i" class="obj-tag">
              {{ o.label || o.category }} {{ o.confidence != null ? (Number(o.confidence) * 100).toFixed(0) + '%' : '' }}{{ o.count > 1 ? ` ×${o.count}` : '' }}
            </span>
          </div>
          <div class="toolbar">
            <select v-model="form.review_action" style="width: 170px">
              <option value="无嫌疑">无嫌疑（采信 AI）</option><option value="有嫌疑">有嫌疑（人工改判）</option>
            </select>
            <input v-model="form.overturn_reason" placeholder="复核意见 / 改判原因（必填）" style="flex:1" />
            <button class="btn primary" @click="submit" :disabled="busy">提交复核</button>
          </div>
        </div>
      </div>
      <span class="tag ok" v-if="msg && !msg.startsWith('E')">{{ msg }}</span>
    </div>

    <!-- ⑤ 工单终裁弹窗：包裹详情 + X 光图 + 风险分析结论 + 终裁提交 -->
    <div class="modal-mask" v-if="woModal.show" @click.self="closeWoModal">
      <div class="card wo-modal">
        <div class="wo-head">
          <h3 style="margin:0">工单终裁 · {{ woModal.wo?.work_order_id }} <span class="tag" :class="woModal.wo?.status === 'OPEN' ? 'warn' : 'ok'">{{ woModal.wo?.status }}</span></h3>
          <button class="btn" @click="closeWoModal">关闭</button>
        </div>
        <div class="error-box" v-if="woModal.error">{{ woModal.error }}</div>

        <div class="wo-grid" v-if="woModal.wo">
          <div>
            <h4 style="margin:0 0 6px">X 光图（AI 检出目标已画框）</h4>
            <div class="muted xray-ph" v-if="woModal.loading && !woModal.imageUrl">图像加载中…</div>
            <XrayImageBoxes v-else :image-url="woModal.imageUrl" :objects="woModal.objects" />
            <div style="margin-top:8px;font-size:13px">
              审图结论：<b>{{ woModal.wo?.xray?.label || woModal.wo?.xray?.category || '—' }}</b>
              · 置信度 {{ woModal.wo?.xray?.confidence ?? '—' }}
              · {{ woModal.wo?.xray?.status === 'DELIVERED' ? '已交付' : woModal.wo?.xray?.status }}
            </div>
          </div>
          <div>
            <h4 style="margin:0 0 6px">风险与分析结论</h4>
            <div style="font-size:13px;line-height:1.8">
              风险等级 <b>{{ woModal.task?.risk_level || woModal.wo?.risk_level || '—' }}</b>
              · 风险分 {{ woModal.task?.risk_score ?? '—' }}
              · 置信度 {{ woModal.task?.confidence ?? '—' }}<br/>
              AI 建议 <b>{{ woModal.wo?.ai_decision || '—' }}</b>（{{ woModal.wo?.ai_risk_level || '—' }}）<br/>
              <span>{{ woModal.wo?.verify?.risk_desc || '—' }}</span>
            </div>
            <div class="muted" style="margin-top:6px;font-size:12px">
              核验一致性：一致 {{ woModal.wo?.verify?.consistency?.consistent ?? 0 }} / 不符 {{ woModal.wo?.verify?.consistency?.inconsistent ?? 0 }} / 未决 {{ woModal.wo?.verify?.consistency?.undetermined ?? 0 }}
            </div>
            <ul style="margin:6px 0 0;padding-left:18px;font-size:12px" v-if="reasons.length">
              <li v-for="(r, i) in reasons" :key="i">{{ r }}</li>
            </ul>

            <h4 style="margin:14px 0 6px">包裹详情（{{ woModal.wo?.parcel_id }}）</h4>
            <div style="font-size:12px;line-height:1.7" v-if="woModal.decl">
              发件：{{ woModal.decl.sender?.companyName || '—' }} · 收件：{{ woModal.decl.recipient?.companyName || '—' }}<br/>
              币制 {{ woModal.decl.currencyCode || '—' }} · 毛重 {{ woModal.decl.grossWeight || '—' }} {{ woModal.decl.weightUnit || '' }}
            </div>
            <div class="muted" style="font-size:12px" v-if="!woModal.decl">{{ woModal.loading ? '申报原文加载中…' : '申报原文不可用' }}</div>
            <table v-if="goods.length" style="margin-top:6px">
              <thead><tr><th>品名</th><th>数量</th><th>单价</th><th>HS编码</th></tr></thead>
              <tbody><tr v-for="(g, i) in goods" :key="i">
                <td>{{ g.goodsNameCn }}</td><td>{{ g.qty }}</td><td>{{ g.goodsPrice }}</td><td>{{ g.HsCode }}</td>
              </tr></tbody>
            </table>
          </div>
        </div>

        <div class="toolbar" style="margin-top:14px" v-if="woModal.wo && woModal.wo.status === 'OPEN' && !woModal.loading">
          <select v-model="woForm.decision" style="width: 220px">
            <option value="PASS">放行通过（任务转 PASS）</option>
            <option value="FAIL">不通过（任务转 FAIL）</option>
          </select>
          <input v-model="woForm.opinion" placeholder="仲裁意见（必填，写入台账）" style="flex:1" />
          <button class="btn primary" @click="submitWo" :disabled="woBusy">提交终裁</button>
        </div>
        <div class="error-box" v-if="woMsg && woMsg.startsWith('E')">{{ woMsg.slice(2) }}</div>
      </div>
    </div>
  </div>
</template>
<script setup>
import { ref, reactive, computed } from 'vue'
import { endpoints } from '../api/endpoints'
import CursorTable from '../components/CursorTable.vue'
import XrayImageBoxes from '../components/XrayImageBoxes.vue'
import { fmtTime } from '../utils/time'

const STATUS_CN = { WAIT_HUMAN: '待复核', DELIVERED: '已交付' }

const status = ref(''), table = ref(null), selected = ref(null), error = ref('')
const busy = ref(false), msg = ref('')
const form = reactive({ review_action: '无嫌疑', overturn_reason: '' })
const woTable = ref(null), woMsg = ref('')
const woForm = reactive({ decision: 'PASS', opinion: '' })
const woBusy = ref(false)

// ---- 复核提交区：选中行后拉任务详情（预签名图 URL + xray.objects）用于画框 ----
const selImage = reactive({ loading: false, imageUrl: '', objects: [] })
async function loadSelImage(row) {
  selImage.loading = true
  selImage.imageUrl = ''
  selImage.objects = []
  try {
    const d = await endpoints.task(row.task_id)
    selImage.imageUrl = d?.task?.image_url || ''
    selImage.objects = d?.xray?.objects || []
  } catch (e) { /* 图像加载失败不打断复核提交 */ }
  selImage.loading = false
}

// ---- ⑤ 工单终裁弹窗：工单详情 + 任务（X 光图预签名 URL）+ 申报原文 三路并行加载 ----
const woModal = reactive({ show: false, loading: false, error: '', wo: null, task: null, decl: null, imageUrl: '', objects: [] })
const reasons = computed(() => (woModal.task?.versions_json?.basis || []).filter(Boolean))
const goods = computed(() => woModal.decl?.packageInformation?.packageGoodsList || [])

async function onWoSelect(row) {
  if (row.status !== 'OPEN') {                    // ARCHIVED 已终裁（revision 改判走后端 revision 接口）
    woMsg.value = `E 工单 ${row.work_order_id} 已终裁归档，无需处理`
    return
  }
  woModal.show = true
  woModal.loading = true
  woModal.error = ''
  woModal.wo = row                                   // 行内已有工单号/包裹号/状态/AI建议：立即渲染，避免空白加载态
  woModal.task = null; woModal.decl = null; woModal.imageUrl = ''; woModal.objects = []
  woForm.decision = 'PASS'; woForm.opinion = ''; woMsg.value = ''
  const [woR, taskR, declR] = await Promise.allSettled([
    endpoints.workOrder(row.parcel_id),
    row.task_id ? endpoints.task(row.task_id) : Promise.reject(new Error('无 task_id')),
    endpoints.declaration(row.parcel_id),
  ])
  if (woR.status === 'fulfilled') {
    woModal.wo = { ...row, ...woR.value }            // 接口全文覆盖行数据（xray/verify/images 等明细）
    woModal.imageUrl = woR.value?.images?.[0]?.url || ''
  } else {
    woModal.error = `工单详情加载失败：${woR.reason?.code || ''} ${woR.reason?.message || woR.reason}`
  }
  if (taskR.status === 'fulfilled') {
    const d = taskR.value
    woModal.task = d?.task || d
    woModal.imageUrl = woModal.imageUrl || d?.task?.image_url || ''
    woModal.objects = d?.xray?.objects || []      // 任务详情里的审图全文（含 objects 画框数据）
  }
  if (declR.status === 'fulfilled') woModal.decl = declR.value
  woModal.loading = false
}
function closeWoModal() { woModal.show = false }

async function submitWo() {
  if (!(woForm.opinion || '').trim()) { woMsg.value = 'E 终裁意见必填（写入台账追溯）'; return }
  woBusy.value = true
  try {
    await endpoints.workOrderDecision(woModal.wo.parcel_id, {
      decision: woForm.decision, opinion: woForm.opinion.trim(),
    })
    woMsg.value = woForm.decision === 'PASS'
      ? `OK 工单 ${woModal.wo.work_order_id} 终裁已提交：放行通过，任务已 PASS，台账已落（人工），整个任务结束`
      : `OK 工单 ${woModal.wo.work_order_id} 终裁已提交：不通过，任务已 FAIL，台账已落（人工）并触发告警`
    closeWoModal()
    woTable.value?.reload()
    table.value?.reload()
  } catch (e) { woMsg.value = `E ${e.code || ''} ${e.message}` }
  finally { woBusy.value = false }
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
  loadSelImage(row)                            // 拉该任务的 X 光图与 objects 画框数据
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

<style scoped>
.modal-mask { position: fixed; inset: 0; background: rgba(0, 0, 0, .66); z-index: 50; display: flex; align-items: center; justify-content: center; }
.wo-modal { width: 880px; max-width: 94vw; max-height: 90vh; overflow: auto; }
.wo-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.wo-grid { display: grid; grid-template-columns: 1fr 1.15fr; gap: 16px; }
.xray-img { width: 100%; max-height: 300px; object-fit: contain; background: #111; border-radius: 6px; display: block; }
.xray-ph { width: 100%; aspect-ratio: 10 / 7; background: #111; border-radius: 6px; display: flex; align-items: center; justify-content: center; font-size: 12px; }
.obj-tag { display: inline-block; margin: 0 6px 4px 0; padding: 1px 7px; background: rgba(64, 158, 255, .12);
  border-radius: 3px; font-size: 12px; }
.wo-grid table { width: 100%; font-size: 12px; }
.wo-grid th, .wo-grid td { padding: 4px 6px; text-align: left; border-bottom: 1px solid #eee; }
</style>
