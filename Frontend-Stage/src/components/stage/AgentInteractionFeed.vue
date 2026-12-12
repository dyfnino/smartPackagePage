<template>
  <div class="agent-feed">
    <p v-if="!entries.length" class="muted empty">等待当前 Agent 交互…</p>
    <div v-else ref="scrollEl" class="feed-scroll">
      <section
        v-for="e in entries"
        :key="e.id"
        class="feed-block"
        :class="{ latest: e.id === latestId }"
      >
        <header class="feed-head">
          <span class="agent-tag">{{ e.agentId }}</span>
          <span class="feed-title">{{ e.payload?.title || kindLabel(e.payloadKind) }}</span>
        </header>
        <component
          :is="pickRenderer(e.payloadKind)"
          :payload="e.payload"
          :static="staticFor(e)"
        />
      </section>
    </div>
  </div>
</template>
<script setup>
import { shallowRef, computed, ref, watch, nextTick } from 'vue'
import TaskBrief from '../renderers/TaskBrief.vue'
import DialogueStream from '../renderers/DialogueStream.vue'
import ParamDiff from '../renderers/ParamDiff.vue'
import DetectionFields from '../renderers/DetectionFields.vue'

const LABELS = {
  image: '图像接入',
  detection: '审图结果',
  param_diff: '参数比对',
  dialogue: '推理对话',
  none: '摘要',
}

const props = defineProps({
  entries: { type: Array, default: () => [] },
})

const scrollEl = ref(null)

const latestId = computed(() => {
  const list = props.entries || []
  return list.length ? list[list.length - 1].id : null
})

const rendererMap = shallowRef({
  image: TaskBrief,
  detection: DetectionFields,
  param_diff: ParamDiff,
  dialogue: DialogueStream,
  none: TaskBrief,
})

function kindLabel(k) {
  return LABELS[k] || '交互'
}

function pickRenderer(kind) {
  return rendererMap.value[kind] || TaskBrief
}

/** 仅最新一条对话走打字机；其余与历史 param/detection 直接展示 */
function staticFor(e) {
  if (e.payloadKind !== 'dialogue') return true
  return e.id !== latestId.value
}

function scrollToBottom(smooth = true) {
  nextTick(() => {
    const el = scrollEl.value
    if (!el) return
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    })
  })
}

watch(
  () => props.entries?.length,
  () => scrollToBottom(true),
)

watch(
  () => latestId.value,
  () => scrollToBottom(true),
)
</script>
<style scoped>
.agent-feed {
  font-size: 13px;
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}
.empty { font-size: 12px; padding: 8px 0; }
.feed-scroll {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  scroll-behavior: smooth;
  padding-right: 2px;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar-thumb) var(--scrollbar-track);
}
.feed-scroll::-webkit-scrollbar {
  width: 8px;
}
.feed-scroll::-webkit-scrollbar-track {
  background: var(--scrollbar-track);
  border-radius: 4px;
}
.feed-scroll::-webkit-scrollbar-thumb {
  background: var(--scrollbar-thumb);
  border-radius: 4px;
  border: 2px solid var(--scrollbar-track);
}
.feed-scroll::-webkit-scrollbar-thumb:hover {
  background: var(--scrollbar-thumb-hover);
}
.feed-scroll::-webkit-scrollbar-button {
  display: none;
  height: 0;
  width: 0;
}
.feed-block {
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
}
.feed-block:last-child {
  border-bottom: none;
  padding-bottom: 4px;
}
.feed-block.latest :deep(.dialogue-stream) {
  min-height: 1.2em;
}
.feed-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 11px;
}
.agent-tag {
  font-weight: 600;
  letter-spacing: 0.04em;
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid var(--accent);
  color: var(--accent);
  flex-shrink: 0;
}
.feed-title {
  color: var(--muted);
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.muted { color: var(--muted); }
</style>