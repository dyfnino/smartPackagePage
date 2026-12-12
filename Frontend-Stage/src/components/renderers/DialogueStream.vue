<template>
  <div>
    <div v-if="thinking" class="muted" style="margin-bottom:8px">思考中…</div>
    <div class="dialogue-stream" ref="out"></div>
  </div>
</template>
<script setup>
import { ref, watch, onMounted, onUnmounted } from 'vue'

const props = defineProps({
  payload: { type: Object, default: () => ({}) },
  /** 历史条目：不播放思考/打字机 */
  static: { type: Boolean, default: false },
})

const emit = defineEmits(['stream:done'])

const out = ref(null)
const thinking = ref(true)
let raf = 0
let delayTimer = 0

function reveal(text, el, cps = 42) {
  if (!el) return
  if (!text) {
    thinking.value = false
    el.textContent = '（无文本）'
    emit('stream:done')
    return
  }
  thinking.value = false
  let i = 0
  let last = performance.now()
  let acc = 0
  let pauseUntil = 0
  const cursor = document.createElement('span')
  cursor.className = 'cursor'
  el.textContent = ''
  el.appendChild(cursor)

  const step = t => {
    if (t < pauseUntil) {
      raf = requestAnimationFrame(step)
      return
    }
    acc += (t - last) / 1000 * cps
    last = t
    const n = Math.floor(acc)
    if (n > 0) {
      acc -= n
      i = Math.min(text.length, i + n)
      el.textContent = text.slice(0, i)
      el.appendChild(cursor)
      const ch = text[i - 1]
      if (ch && '。！？；：'.includes(ch)) pauseUntil = t + 180
    }
    if (i < text.length) raf = requestAnimationFrame(step)
    else {
      cursor.remove()
      emit('stream:done')
    }
  }
  raf = requestAnimationFrame(step)
}

function start() {
  cancelAnimationFrame(raf)
  clearTimeout(delayTimer)
  if (props.static) {
    thinking.value = false
    if (out.value) out.value.textContent = props.payload.text || props.payload.summary || '（无文本）'
    return
  }
  thinking.value = true
  delayTimer = window.setTimeout(() => {
    const mode = props.payload.mode || 'reveal'
    const text = props.payload.text || props.payload.summary || ''
    if (mode === 'sse') {
      thinking.value = false
      if (out.value) out.value.textContent = '（SSE 流式待后端接口）'
      return
    }
    if (!out.value) {
      thinking.value = false
      return
    }
    reveal(text, out.value)
  }, props.payload.thinkingDelay ?? 280)
}

onMounted(start)
watch(() => props.payload, start, { deep: true })
onUnmounted(() => {
  cancelAnimationFrame(raf)
  clearTimeout(delayTimer)
})
</script>