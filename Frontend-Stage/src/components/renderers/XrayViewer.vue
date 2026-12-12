<template>
  <div>
    <div class="xray-frame" :style="aspectStyle" v-if="displayUrl">
      <img
        :src="displayUrl"
        referrerpolicy="no-referrer"
        @load="onLoad"
        @error="onError"
        alt="X光"
      />
      <div class="xray-scan" v-if="scanning" ref="scan"></div>
    </div>
    <p v-else-if="!mediaLoading" class="muted">{{ noUrlHint }}</p>
    <p v-if="loadError" class="muted" style="font-size:12px;margin-top:6px">{{ loadError }}</p>
  </div>
</template>
<script setup>
import { ref, computed, onMounted } from 'vue'
import gsap from 'gsap'
import { srcForDisplayUrl, explainImageFailure } from '../../api/imageSrc'

const props = defineProps({
  payload: { type: Object, default: () => ({}) },
  mediaLoading: Boolean,
})

const emit = defineEmits(['image-error', 'image-loaded'])

const displayUrl = computed(() =>
  props.payload.displayImageUrl || srcForDisplayUrl(props.payload.imageUrl || ''))
const noUrlHint = computed(() =>
  explainImageFailure({ url: props.payload.imageUrl }))
const imgW = ref(4)
const imgH = ref(3)
const scanning = ref(false)
const loadError = ref('')
const scan = ref(null)
const aspectStyle = computed(() => ({ aspectRatio: `${imgW.value} / ${imgH.value}` }))

function onLoad(e) {
  loadError.value = ''
  imgW.value = e.target.naturalWidth || 4
  imgH.value = e.target.naturalHeight || 3
  emit('image-loaded')
  runScan()
}
function onError() {
  loadError.value = explainImageFailure({ url: props.payload.imageUrl, imgError: true })
  emit('image-error', loadError.value)
}
function runScan() {
  scanning.value = true
  const el = scan.value
  if (!el) return
  gsap.fromTo(el, { y: 0 }, { y: '100%', duration: 0.9, ease: 'none', onComplete: () => { scanning.value = false } })
}

onMounted(() => { if (displayUrl.value) runScan() })
</script>