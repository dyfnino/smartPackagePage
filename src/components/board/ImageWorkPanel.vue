<template>
  <div class="image-work image-work-fill">
    <div v-if="current" class="work-media" :key="current.key">
      <DetectionOverlay
        v-if="channel.kind === 'detection' && hasDisplayUrl && hasObjects"
        :payload="current"
        hide-legend
        compact
        @image-error="onImageError"
        @frame-ready="onDetectionFrameReady"
      />
      <XrayViewer
        v-else-if="hasDisplayUrl"
        :payload="current"
        compact
        @image-error="onImageError"
      />
      <p v-else-if="!imageError" class="work-media-hint work-media-hint-center muted">{{ mediaPlaceholder }}</p>
      <p v-if="imageError" class="work-media-hint work-media-hint-err">{{ imageError }}</p>
      <p
        v-else-if="channel.kind === 'detection' && hasDisplayUrl && !hasObjects"
        class="work-media-badge"
      >标注生成中</p>
      <p v-if="channel.kind === 'detection' && barcodeText" class="work-media-caption">{{ barcodeText }}</p>
      <p v-if="channel.kind === 'image' && captionText" class="work-media-caption">{{ captionText }}</p>
    </div>
    <div v-else class="work-empty">
      <span class="work-empty-dot"></span>{{ emptyLabel }}
    </div>
  </div>
</template>
<script setup>
import { computed, ref, watch } from 'vue'
import XrayViewer from '../renderers/XrayViewer.vue'
import DetectionOverlay from '../renderers/DetectionOverlay.vue'
import { OPS_DISPLAY } from '../../flow/opsDisplay.js'
import { BOOTH_MODE } from '../../flow/boothDisplay.js'
import { notifyDetectionFrameReady, resolveDisplayTaskId } from '../../flow/displayEngine.js'

const props = defineProps({
  channel: { type: Object, required: true },
})

const imageError = ref('')
const current = computed(() => props.channel.current)

const hasDisplayUrl = computed(() => {
  const c = current.value
  if (!c) return false
  const u = String(c.displayImageUrl || c.imageUrl || '').trim()
  return !!u && u !== '***'
})

const hasObjects = computed(() => (current.value?.objects?.length || 0) > 0)

const barcodeText = computed(() => {
  const title = String(current.value?.title || '').trim()
  const taskId = String(current.value?.taskId || '').trim()
  if (!title || title === taskId) return ''
  return title
})

const captionText = computed(() => {
  const c = current.value?.caption
  if (!c) return ''
  const bits = []
  if (c.category) bits.push(c.category)
  if (c.confidence != null && c.confidence !== '') {
    const n = Number(c.confidence)
    bits.push(Number.isFinite(n) && n <= 1 ? `${Math.round(n * 1000) / 10}%` : String(c.confidence))
  }
  if (c.mode) bits.push(c.mode)
  return bits.join(' · ')
})

const mediaPlaceholder = computed(() => {
  if (!current.value) return ''
  return '图像加载中…'
})

const displayTaskId = computed(() => resolveDisplayTaskId(props.channel))

const emptyLabel = computed(() => {
  if (displayTaskId.value && props.channel.kind === 'detection') return '等待标注…'
  if (OPS_DISPLAY || BOOTH_MODE) return displayTaskId.value ? '加载中…' : '暂无任务'
  if (props.channel.kind === 'detection' && props.channel.queue.length > 0) {
    return '等待标注…'
  }
  return '等待任务…'
})

watch(current, () => { imageError.value = '' })

function onImageError(msg) {
  imageError.value = msg || '图像加载失败'
}

function onDetectionFrameReady() {
  const c = current.value
  if (!c?.taskId) return
  notifyDetectionFrameReady(props.channel.agentId, c.taskId)
}
</script>