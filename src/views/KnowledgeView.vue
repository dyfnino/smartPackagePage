<template>
  <div class="view">
    <div class="page-title">知识库</div>
    <div class="page-sub">关务知识检索（pgvector 向量 + 中文 FTS 双路召回）· 数据来源 GET /kb/search /kb/stats · 写走 KB-06/KB-07 流程</div>
    <div class="error-box" v-if="error">{{ error }}</div>

    <div class="kpi-row" v-if="stats">
      <div class="card"><div class="muted" style="font-size:12px">知识条目</div><div class="metric">{{ stats.documents ?? '—' }}</div></div>
      <div class="card"><div class="muted" style="font-size:12px">向量维度</div><div class="metric">{{ stats.dim ?? '—' }}</div></div>
      <div class="card"><div class="muted" style="font-size:12px">最近重建</div><div class="metric" style="font-size:16px">{{ (stats.last_reindex_at || '—').slice(0, 19) }}</div></div>
      <div class="card"><div class="muted" style="font-size:12px">健康</div><div class="metric" style="font-size:16px">
        <span class="tag" :class="stats.ok ? 'ok' : 'fail'">{{ stats.ok ? '正常' : '降级' }}</span></div></div>
    </div>

    <div class="card">
      <h3>知识检索</h3>
      <div class="toolbar">
        <input v-model="q" placeholder="关键词，如：充电宝 HS-CODE 锂电池" style="flex:1" @keyup.enter="search" />
        <button class="btn primary" @click="search">检索</button>
        <button class="btn" @click="reindex" title="POST /kb/reindex">重建索引</button>
      </div>
      <StatusSteps :steps="results" />
    </div>
  </div>
</template>
<script setup>
import { ref, onMounted } from 'vue'
import { endpoints } from '../api/endpoints'
import StatusSteps from '../components/StatusSteps.vue'

const q = ref(''), stats = ref(null), results = ref([]), error = ref('')
onMounted(async () => { try { stats.value = await endpoints.kbStats() } catch (e) { error.value = `${e.code || ''} ${e.message}` } })
async function search() {
  if (!q.value) return
  error.value = ''
  try {
    const data = await endpoints.kbSearch(q.value, 8)
    const items = data.items || data.results || []
    results.value = items.map(h => ({
      title: h.title || h.doc_id || h.id,
      desc: `${(h.content || h.text || '').slice(0, 120)}…`,
      status: h.score >= 0.6 ? 'done' : 'warn',
      tag: `score=${(h.score ?? h.similarity ?? 0).toFixed?.(3) ?? h.score}`,
    }))
    if (!items.length) results.value = [{ title: '无命中', desc: 'KB-12：未采信低分引用，④ 不引用不存在的知识', status: 'warn' }]
  } catch (e) { error.value = `${e.code || ''} ${e.message}` }
}
async function reindex() {
  try { await endpoints.kbReindex(); error.value = ''; stats.value = await endpoints.kbStats() } catch (e) { error.value = `${e.code || ''} ${e.message}` }
}
</script>
