<template>
  <table class="diff-table">
    <thead><tr><th>基线</th><th>参数</th><th>新值</th></tr></thead>
    <tbody>
      <tr v-for="(r, i) in rows" :key="i" :class="r.verdict">
        <td>{{ r.old }}</td>
        <td>{{ r.name }}</td>
        <td><span ref="vals">{{ displayVal(r, i) }}</span></td>
      </tr>
    </tbody>
  </table>
</template>
<script setup>
import { computed, onMounted, ref } from 'vue'
import gsap from 'gsap'

const props = defineProps({ payload: { type: Object, default: () => ({}) } })
const rows = computed(() => props.payload.rows || [])
const nums = ref(rows.value.map(() => ({ v: 0 })))

function displayVal(r, i) {
  const neu = r.neu
  const n = parseFloat(neu)
  if (Number.isFinite(n) && r.verdict !== 'info') return nums.value[i]?.v?.toFixed?.(2) ?? neu
  return neu
}

onMounted(() => {
  rows.value.forEach((r, i) => {
    const target = parseFloat(r.neu)
    if (!Number.isFinite(target)) return
    const obj = { v: 0 }
    nums.value[i] = obj
    gsap.to(obj, {
      v: target,
      duration: 0.8,
      ease: 'power2.out',
      onUpdate: () => { nums.value[i] = { ...obj } },
    })
  })
})
</script>