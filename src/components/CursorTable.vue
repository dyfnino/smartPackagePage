<template>
  <div class="card">
    <h3>{{ title }} <span class="muted" style="font-size:12px">共 {{ rows.length }} 条{{ loading ? ' · 加载中…' : '' }}</span></h3>
    <table v-if="rows.length">
      <thead><tr><th v-for="c in columns" :key="c.key" :style="c.width ? `width:${c.width}` : ''">{{ c.label }}</th></tr></thead>
      <tbody>
        <tr v-for="(r, i) in rows" :key="i" @click="$emit('row-click', r)"
          :style="onRowClick ? 'cursor:pointer' : ''" :class="{ 'row-active': highlight && r === highlight }">
          <td v-for="c in columns" :key="c.key">
            <span v-if="c.render" v-html="c.render(r)"></span>
            <template v-else>{{ r[c.key] ?? '—' }}</template>
          </td>
        </tr>
      </tbody>
    </table>
    <div class="empty" v-else-if="!loading">{{ empty }}</div>
    <div style="margin-top: 10px; text-align: center">
      <button class="btn" v-if="cursor" @click="loadMore" :disabled="loading">加载更多</button>
    </div>
  </div>
</template>
<script setup>
// 游标分页表：后端是 keyset 游标（items + next_cursor），不做裸 offset
import { ref } from 'vue'
const props = defineProps({
  title: String, columns: Array, fetcher: Function, empty: { type: String, default: '暂无数据' },
  onRowClick: Boolean, highlight: { type: Object, default: null },
})
defineEmits(['row-click'])
const rows = ref([]), cursor = ref(null), loading = ref(false)
async function loadMore() {
  loading.value = true
  try {
    const data = await props.fetcher(cursor.value)
    rows.value.push(...(data.items || []))
    cursor.value = data.next_cursor
  } finally { loading.value = false }
}
loadMore()
defineExpose({ reload: () => { rows.value = []; cursor.value = null; loadMore() } })
</script>
