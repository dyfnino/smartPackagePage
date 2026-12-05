<template>
  <div class="view">
    <div class="page-title">知识库</div>
    <div class="page-sub">关务知识检索（pgvector 向量 + 中文 FTS 双路召回）· 数据来源 GET /kb/search /kb/stats · 写走 KB-06/KB-07 流程</div>
    <div class="error-box" v-if="error">{{ error }}</div>

    <div class="kpi-row" v-if="stats">
      <div class="card"><div class="muted" style="font-size:12px">知识块（生效）</div><div class="metric">{{ stats.active_chunks ?? '—' }} / {{ stats.total_chunks ?? '—' }}</div></div>
      <div class="card"><div class="muted" style="font-size:12px">引用有效率</div><div class="metric">{{ stats.citation_valid_rate != null ? (stats.citation_valid_rate * 100).toFixed(0) + '%' : '—' }}</div></div>
      <div class="card"><div class="muted" style="font-size:12px">索引滞后</div><div class="metric" style="font-size:16px">{{ lagText }}</div></div>
      <div class="card"><div class="muted" style="font-size:12px">知识空间</div><div class="metric" style="font-size:14px">
        <span class="tag ok" v-for="s in spaces" :key="s" style="margin-right:4px">{{ s }}</span></div></div>
      <div class="card"><div class="muted" style="font-size:12px">健康（探测成功率）</div><div class="metric" style="font-size:16px">
        <span class="tag" :class="healthOk ? 'ok' : 'fail'">{{ healthOk ? '正常' : '降级' }} · {{ probeRate }}</span></div></div>
    </div>
    <div class="page-sub" v-if="stats">向量模型：{{ stats.embedding_model || '—' }} · 黑名单 {{ stats.blacklist_entries ?? 0 }} 条 · 知识缺口 {{ stats.gap_count ?? 0 }} 个</div>

    <div class="card">
      <h3>知识检索</h3>
      <div class="toolbar">
        <input v-model="q" placeholder="关键词，如：衬衫 HS 编码 / 锂电池" style="flex:1" @keyup.enter="search" />
        <button class="btn primary" @click="search">检索</button>
        <button class="btn" @click="reindex" title="POST /kb/reindex">重建索引</button>
      </div>
      <StatusSteps :steps="results" />
    </div>
  </div>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue'
import { endpoints } from '../api/endpoints'
import StatusSteps from '../components/StatusSteps.vue'

const q = ref(''), stats = ref(null), results = ref([]), error = ref('')
const spaces = computed(() => stats.value?.health?.spaces || [])
const healthOk = computed(() => (stats.value?.health?.probe_success_rate ?? 0) >= 0.9 && (stats.value?.health?.hs_probe_ok ?? false))
const probeRate = computed(() => {
  const r = stats.value?.health?.probe_success_rate
  return r != null ? (r * 100).toFixed(0) + '%' : '—'
})
const lagText = computed(() => {
  const s = stats.value?.index_lag_s
  if (s == null) return '—'
  if (s < 3600) return `${Math.round(s / 60)} 分钟`
  return `${(s / 3600).toFixed(1)} 小时`
})
onMounted(async () => { try { stats.value = await endpoints.kbStats() } catch (e) { error.value = `${e.code || ''} ${e.message}` } })
async function search() {
  if (!q.value) return
  error.value = ''
  try {
    const data = await endpoints.kbSearch(q.value, 8)
    const items = data.results || []
    results.value = items.map(h => ({
      title: `${h.title || h.page_id}（${h.space}）`,
      desc: `${h.quote || ''} · 版本 ${h.page_version || '—'}${h.wiki_ref ? ' · ' + h.wiki_ref : ''}`,
      status: 'done',
      tag: `score=${(h.score ?? 0).toFixed(3)}`,
    }))
    if (!items.length) results.value = [{ title: '无命中', desc: 'KB-12：未采信低分引用，④ 不引用不存在的知识', status: 'warn' }]
  } catch (e) { error.value = `${e.code || ''} ${e.message}` }
}
async function reindex() {
  try { await endpoints.kbReindex(); error.value = ''; stats.value = await endpoints.kbStats() } catch (e) { error.value = `${e.code || ''} ${e.message}` }
}
</script>
