<template>
  <div class="xray-root" :class="{ 'xray-root--compact': compact }">
    <div class="xray-frame" :class="{ 'xray-frame--fill': compact }" ref="frameEl" v-if="displayUrl">
      <img
        :src="displayUrl"
        referrerpolicy="no-referrer"
        @load="onLoad"
        @error="onError"
        alt="X光检测"
      />
      <svg
        v-show="imageReady"
        class="xray-boxes"
        :style="boxRectStyle"
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
      >
        <g v-for="(o, i) in drawObjects" :key="o.id || i" :ref="el => setBoxRef(el, i)">
          <rect
            class="bbox-hit"
            :x="o.bbox_x"
            :y="o.bbox_y"
            :width="o.bbox_w"
            :height="o.bbox_h"
            fill="none"
            :stroke="boxStyle(o).stroke"
            vector-effect="non-scaling-stroke"
          />
        </g>
      </svg>
    </div>
    <p v-if="loadError" class="muted" style="font-size:12px;margin-top:6px">{{ loadError }}</p>
    <div
      v-if="legendItems.length && !hideLegend"
      class="cat-legend"
      :class="{ compact: hideLegend, dense: legendItems.length > 4 }"
    >
      <span
        v-for="item in legendItems"
        :key="item.code"
        class="chip"
        :style="{ '--chip-color': item.stroke }"
        :title="chipTitle(item)"
      >{{ item.label }}<em v-if="showChipCount(item)"> ×{{ showChipCount(item) }}</em></span>
    </div>
    <ul v-if="!hideLegend" class="det-legend">
      <li v-for="(o, i) in objects" :key="'l'+i">
        <i class="dot" :style="{ background: boxStyle(o).stroke }"></i>
        {{ o.label || o.category }} · {{ pct(o.confidence) }} <span v-if="o.count">×{{ o.count }}</span>
      </li>
    </ul>
  </div>
</template>
<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import gsap from 'gsap'
import {
  srcForDisplayUrl, explainImageFailure, localDemoImageSrc, barcodeFromImageUrl,
} from '../../api/imageSrc'
import { categoryVisual, uniqueCategoryLegend } from '../../utils/xrayCategoryStyle'

const props = defineProps({
  payload: { type: Object, default: () => ({}) },
  hideLegend: { type: Boolean, default: false },
  compact: { type: Boolean, default: false },
})
const emit = defineEmits(['image-error', 'image-loaded', 'frame-ready'])

const overrideUrl = ref('')
const triedLocal = ref(false)
const remoteUrl = computed(() =>
  props.payload.displayImageUrl || srcForDisplayUrl(props.payload.imageUrl || ''))
const displayUrl = computed(() => overrideUrl.value || remoteUrl.value)
const objects = computed(() => props.payload.objects || [])

/** 模型输出为相对坐标 [0,1]；仅绘空心方框，不做半透明填色 */
const drawObjects = computed(() =>
  objects.value
    .map((o, i) => normalizeBBox(o, imgW.value, imgH.value, i))
    .filter(o => o.bbox_w > 0 && o.bbox_h > 0))

function clamp01(n) {
  return Math.min(1, Math.max(0, n))
}

function normalizeBBox(o, w, h, i) {
  let x = num(o.bbox_x ?? o.bbox?.x)
  let y = num(o.bbox_y ?? o.bbox?.y)
  let bw = num(o.bbox_w ?? o.bbox?.w)
  let bh = num(o.bbox_h ?? o.bbox?.h)
  const iw = Math.max(w || 1, 1)
  const ih = Math.max(h || 1, 1)
  if (x > 1.01 || y > 1.01 || bw > 1.01 || bh > 1.01) {
    x /= iw
    y /= ih
    bw /= iw
    bh /= ih
  }
  x = clamp01(x)
  y = clamp01(y)
  bw = clamp01(bw)
  bh = clamp01(bh)
  if (x + bw > 1) bw = 1 - x
  if (y + bh > 1) bh = 1 - y
  return { ...o, id: o.id || `b${i}`, bbox_x: x, bbox_y: y, bbox_w: bw, bbox_h: bh }
}

function num(v) {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const legendItems = computed(() => uniqueCategoryLegend(objects.value))
const imgW = ref(4)
const imgH = ref(3)
const loadError = ref('')
const imageReady = ref(false)
watch(remoteUrl, () => {
  overrideUrl.value = ''
  triedLocal.value = false
  loadError.value = ''
  imageReady.value = false
})
const boxEls = []
const frameEl = ref(null)
/** object-fit: contain 后图片的实际显示矩形；标注层只覆盖该区域，避免框位偏移 */
const boxRect = ref({ left: '0%', top: '0%', width: '100%', height: '100%' })
const boxRectStyle = computed(() => ({
  left: boxRect.value.left,
  top: boxRect.value.top,
  width: boxRect.value.width,
  height: boxRect.value.height,
}))
let ro = null

function syncBoxRect() {
  const frame = frameEl.value
  if (!frame) return
  const cw = frame.clientWidth
  const ch = frame.clientHeight
  if (!cw || !ch) return
  const iw = imgW.value || 4
  const ih = imgH.value || 3
  const scale = Math.min(cw / iw, ch / ih)
  const w = iw * scale
  const h = ih * scale
  boxRect.value = {
    left: `${((cw - w) / 2 / cw) * 100}%`,
    top: `${((ch - h) / 2 / ch) * 100}%`,
    width: `${(w / cw) * 100}%`,
    height: `${(h / ch) * 100}%`,
  }
}

function observeFrame() {
  if (typeof ResizeObserver === 'undefined') return
  ro?.disconnect()
  if (frameEl.value) {
    ro = new ResizeObserver(syncBoxRect)
    ro.observe(frameEl.value)
  }
}

onMounted(() => { observeFrame(); syncBoxRect() })
onBeforeUnmount(() => { ro?.disconnect(); ro = null })
watch(displayUrl, () => nextTick(() => { observeFrame(); syncBoxRect() }))

function boxStyle(o) {
  return categoryVisual(o)
}

function pct(c) {
  if (c == null) return '—'
  const n = Number(c)
  return Number.isFinite(n) ? `${(n <= 1 ? n * 100 : n).toFixed(1)}%` : String(c)
}

function showChipCount(item) {
  const n = item.instances ?? item.count ?? 1
  return n > 1 ? n : 0
}

function chipTitle(item) {
  const n = item.instances ?? item.count ?? 1
  return n > 1 ? `${item.label}（${n} 处检测）` : item.label
}
function onLoad(e) {
  loadError.value = ''
  imgW.value = e.target.naturalWidth || 4
  imgH.value = e.target.naturalHeight || 3
  imageReady.value = true
  syncBoxRect()
  emit('image-loaded')
  if ((objects.value?.length || 0) > 0) emit('frame-ready')
  animateBoxes()
}
function onError() {
  if (!triedLocal.value) {
    const bc = barcodeFromImageUrl(props.payload.imageUrl)
      || String(props.payload.title || '').trim()
    const local = localDemoImageSrc(bc)
    if (local && local !== displayUrl.value) {
      triedLocal.value = true
      overrideUrl.value = local
      return
    }
  }
  loadError.value = explainImageFailure({ url: props.payload.imageUrl, imgError: true })
  emit('image-error', loadError.value)
}
function setBoxRef(el, i) {
  if (el) boxEls[i] = el
}
function animateBoxes() {
  nextTick(() => {
    boxEls.forEach((g, i) => {
      if (!g) return
      gsap.fromTo(g, { scale: 1.25, opacity: 0 }, {
        scale: 1, opacity: 1, duration: 0.22, delay: i * 0.08, ease: 'power2.out',
        transformOrigin: 'center center',
      })
    })
  })
}
watch(displayUrl, () => {
  loadError.value = ''
  imageReady.value = false
})
watch(() => props.payload.objects, (objs) => {
  if (imageReady.value && (objs?.length || 0) > 0) emit('frame-ready')
  animateBoxes()
}, { deep: true })
watch(drawObjects, () => animateBoxes(), { deep: true })
</script>
<style scoped>
.xray-boxes :deep(.bbox-hit) {
  stroke-width: 2.5px;
  paint-order: stroke;
  shape-rendering: geometricPrecision;
}
.cat-legend {
  display: flex;
  flex-wrap: wrap;
  align-content: flex-start;
  gap: 6px;
  margin-top: 8px;
  width: 100%;
  box-sizing: border-box;
  overflow: visible;
}
.cat-legend.compact { margin-top: 6px; }
.cat-legend.dense {
  max-height: 104px;
  overflow-x: hidden;
  overflow-y: auto;
  padding-right: 2px;
  scrollbar-gutter: stable;
}
.chip {
  font-size: 10px;
  line-height: 1.35;
  padding: 3px 8px;
  border-radius: 4px;
  border: 1px solid var(--chip-color);
  color: var(--chip-color);
  background: color-mix(in srgb, var(--chip-color) 12%, transparent);
  white-space: normal;
  word-break: break-word;
  max-width: 100%;
  flex: 0 1 auto;
}
.chip em {
  font-style: normal;
  opacity: 0.85;
  font-size: 9px;
}
.det-legend {
  margin-top: 10px;
  font-size: 12px;
  color: var(--muted);
  list-style: none;
}
.det-legend li { display: flex; align-items: center; gap: 6px; padding: 2px 0; }
.dot {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  flex-shrink: 0;
}
.muted { color: var(--muted); }
</style>