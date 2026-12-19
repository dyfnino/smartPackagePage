<template>
  <div class="xray-boxes">
    <div class="img-wrap" v-if="imageUrl">
      <img :src="imageUrl" alt="X 光图" @error="err = '图像加载失败（预签名 URL 可能已过期）'" />
      <div v-for="(o, i) in visible" :key="i" class="bbox" :style="styleOf(o, i)">
        <span class="badge" :style="{ background: colorOf(i) }">
          {{ o.label || o.category }}{{ fmtConf(o) }}{{ o.count > 1 ? ` ×${o.count}` : '' }}
        </span>
      </div>
    </div>
    <div class="muted empty" v-else style="font-size:12px">{{ err || '图像地址不可用' }}</div>
    <div class="obj-lines" v-if="lines.length">
      <span v-for="(l, i) in lines" :key="i" class="obj-line">
        <i class="dot" :style="{ background: colorOf(i) }"></i>{{ l }}
      </span>
    </div>
  </div>
</template>
<script setup>
import { computed, ref } from 'vue'

const props = defineProps({
  imageUrl: { type: String, default: '' },
  objects: { type: Array, default: () => [] },   // XrayFinding.objects：label/category/confidence/count/bbox
})
const err = ref('')

// bbox 合法的目标才画框（x/y/w/h 归一化 0~1）
const visible = computed(() => (props.objects || []).filter(o => o?.bbox &&
  [o.bbox.x, o.bbox.y, o.bbox.w, o.bbox.h].every(v => typeof v === 'number' && isFinite(v))))

const PALETTE = ['#f43f5e', '#22d3ee', '#a3e635', '#f59e0b', '#818cf8', '#f472b6', '#34d399', '#fbbf24']
const colorOf = i => PALETTE[i % PALETTE.length]

const fmtConf = o => (o.confidence != null ? ` ${(Number(o.confidence) * 100).toFixed(0)}%` : '')
const lines = computed(() => visible.value.map((o, k) =>
  `${o.label || o.category || `#${k + 1}`} 置信度${fmtConf(o) || ' —'}${o.count > 1 ? ` · 同类 ${o.count} 件` : ''}`))

function styleOf(o, i) {
  const b = o.bbox
  return {
    left: `${b.x * 100}%`, top: `${b.y * 100}%`,
    width: `${b.w * 100}%`, height: `${b.h * 100}%`,
    borderColor: colorOf(i),
  }
}
</script>
<style scoped>
.img-wrap { position: relative; display: inline-block; width: 100%; background: #111; border-radius: 6px; overflow: hidden; }
.img-wrap img { width: 100%; height: auto; display: block; }
.bbox { position: absolute; border: 2px solid; border-radius: 3px; pointer-events: none; }
.badge { position: absolute; top: -18px; left: -2px; font-size: 11px; line-height: 16px; color: #fff;
  padding: 0 5px; border-radius: 3px; white-space: nowrap; transform: translateY(0); }
.obj-lines { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 8px; font-size: 12px; }
.obj-line { display: inline-flex; align-items: center; gap: 5px; }
.dot { width: 9px; height: 9px; border-radius: 2px; display: inline-block; }
.empty { padding: 10px 0; }
</style>
