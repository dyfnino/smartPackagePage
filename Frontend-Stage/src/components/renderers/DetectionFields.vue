<template>
  <ul class="det-fields">
    <li v-for="(o, i) in objects" :key="o.id || i">
      <i class="dot" :style="{ background: visual(o).stroke }"></i>
      <span class="lbl">{{ o.label || o.category || '物体' }}</span>
      <span class="val">{{ pct(o.confidence) }}</span>
      <span v-if="o.count" class="cnt">×{{ o.count }}</span>
    </li>
    <li v-if="!objects.length" class="muted">暂无检测字段</li>
  </ul>
</template>
<script setup>
import { computed } from 'vue'
import { categoryVisual } from '../../utils/xrayCategoryStyle'

const props = defineProps({ payload: { type: Object, default: () => ({}) } })
const objects = computed(() => props.payload.objects || [])
function visual(o) { return categoryVisual(o) }

function pct(c) {
  if (c == null) return '—'
  const n = Number(c)
  return Number.isFinite(n) ? `${(n <= 1 ? n * 100 : n).toFixed(1)}%` : String(c)
}
</script>
<style scoped>
.det-fields { list-style: none; font-size: 12px; line-height: 1.55; color: var(--text); }
.det-fields li { display: flex; gap: 8px; align-items: baseline; padding: 2px 0; }
.dot { width: 8px; height: 8px; border-radius: 2px; flex-shrink: 0; align-self: center; }
.lbl { flex: 1; color: var(--muted); }
.val { color: var(--accent); font-variant-numeric: tabular-nums; }
.cnt { color: var(--muted); font-size: 11px; }
.muted { color: var(--muted); }
</style>