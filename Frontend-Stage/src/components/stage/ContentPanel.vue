<template>
  <div
    class="content-panel"
    ref="panel"
    :class="{ 'is-open': open }"
    :style="originStyle"
  >
    <div class="evidence-split">
      <section class="evidence-a" :class="{ 'legend-heavy': legendCount > 3 }">
        <h4>{{ sectionATitle }}</h4>
        <p v-if="mediaLoading" class="muted media-hint">正在加载图像…</p>
        <XrayViewer
          v-else-if="showRawXray"
          :payload="xrayPayload"
          :media-loading="mediaLoading"
          @image-error="onImageError"
          @image-loaded="imageHint = ''"
        />
        <DetectionOverlay
          v-else-if="showCvXray"
          :payload="xrayPayload"
          hide-legend
          @image-error="onImageError"
          @image-loaded="imageHint = ''"
        />
        <p v-else-if="open && !mediaLoading" class="muted media-hint">等待 X 光图像…</p>
        <p v-if="imageHint" class="muted media-hint">{{ imageHint }}</p>
      </section>
      <section class="evidence-b">
        <h4>子 Agent 交互</h4>
        <AgentInteractionFeed :entries="feedEntries" />
      </section>
    </div>
  </div>
</template>
<script setup>
import { ref, computed } from 'vue'
import XrayViewer from '../renderers/XrayViewer.vue'
import DetectionOverlay from '../renderers/DetectionOverlay.vue'
import AgentInteractionFeed from './AgentInteractionFeed.vue'
import { explainImageFailure } from '../../api/imageSrc'
import { uniqueCategoryLegend } from '../../utils/xrayCategoryStyle'

const props = defineProps({
  open: Boolean,
  flip: Boolean,
  mediaLoading: Boolean,
  cvLocked: { type: Boolean, default: false },
  xrayPayload: { type: Object, default: () => ({}) },
  feedEntries: { type: Array, default: () => [] },
})

const panel = ref(null)
defineExpose({ el: panel })

const imageHint = ref('')

const hasUrl = computed(() =>
  !!(props.xrayPayload?.displayImageUrl || props.xrayPayload?.imageUrl))
const showRawXray = computed(() => hasUrl.value && !props.cvLocked)
const showCvXray = computed(() => hasUrl.value && props.cvLocked)

const legendCount = computed(() => {
  if (!props.cvLocked) return 0
  return uniqueCategoryLegend(props.xrayPayload?.objects || []).length
})

const sectionATitle = computed(() => {
  if (props.cvLocked) return props.xrayPayload?.title || 'AI 审图检测框'
  return props.xrayPayload?.title || 'X 光原图'
})

const originStyle = computed(() => ({
  transformOrigin: props.flip ? 'right center' : 'left center',
}))

function onImageError(msg) {
  imageHint.value = msg || explainImageFailure({ imgError: true })
}
</script>
<style scoped>
.content-panel {
  visibility: hidden;
  opacity: 0;
  pointer-events: none;
}
.content-panel.is-open {
  visibility: visible;
  opacity: 1;
  pointer-events: auto;
  min-height: 0;
}
.evidence-split {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
  min-height: 0;
}
.evidence-a {
  flex: 0 0 auto;
  min-width: 0;
  overflow: visible;
}
.evidence-a :deep(.xray-frame) {
  max-height: min(42vh, 300px);
}
.evidence-a.legend-heavy :deep(.xray-frame) {
  max-height: min(34vh, 240px);
}
.evidence-a :deep(.cat-legend) {
  width: 100%;
}
.evidence-b {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--border);
  padding-top: 10px;
  /* 底部留三行正文高度，滚动区不贴证据窗底边 */
  padding-bottom: calc(3 * 1.5em);
  box-sizing: border-box;
}
.evidence-b h4,
.evidence-a h4 {
  font-size: 12px;
  margin-bottom: 8px;
  color: var(--muted);
  font-weight: 500;
  letter-spacing: 0.02em;
}
.muted { color: var(--muted); }
.media-hint { margin-top: 6px; font-size: 12px; }
</style>