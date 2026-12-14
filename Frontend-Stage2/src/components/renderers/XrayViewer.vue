<template>
  <div class="xray-root" :class="{ 'xray-root--compact': compact }">
    <div class="xray-frame" :class="{ 'xray-frame--fill': compact }" v-if="displayUrl">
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
import { ref, computed, watch, onMounted, nextTick } from 'vue'
import gsap from 'gsap'
import {
  srcForDisplayUrl, explainImageFailure, localDemoImageSrc, barcodeFromImageUrl,
} from '../../api/imageSrc'

const props = defineProps({
  payload: { type: Object, default: () => ({}) },
  mediaLoading: Boolean,
  compact: Boolean,
})

const emit = defineEmits(['image-error', 'image-loaded'])

const overrideUrl = ref('')
const triedLocal = ref(false)

const remoteUrl = computed(() =>
  props.payload.displayImageUrl || srcForDisplayUrl(props.payload.imageUrl || ''))
const displayUrl = computed(() => overrideUrl.value || remoteUrl.value)
const noUrlHint = computed(() =>
  explainImageFailure({ url: props.payload.imageUrl }))
const scanning = ref(false)
const loadError = ref('')
const scan = ref(null)

watch(remoteUrl, () => {
  overrideUrl.value = ''
  triedLocal.value = false
  loadError.value = ''
})

function onLoad() {
  loadError.value = ''
  emit('image-loaded')
  runScan()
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
function runScan() {
  scanning.value = true
  nextTick(() => {
    const el = scan.value
    if (!el) { scanning.value = false; return }
    gsap.fromTo(el, { y: '-100%' }, {
      y: '0%', duration: 0.9, ease: 'none',
      onComplete: () => { scanning.value = false },
    })
  })
}

onMounted(() => { if (displayUrl.value) runScan() })
</script>