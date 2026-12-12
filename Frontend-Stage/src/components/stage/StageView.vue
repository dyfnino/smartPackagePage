<template>
  <div class="stage-root" ref="root">
    <div class="sub-agent-workspace" :style="workspaceStyle">
      <span class="sub-agent-workspace-label">子 Agent · 工作区</span>
    </div>
    <ContentPanel
      ref="panelRef"
      :open="panelOpen"
      :media-loading="panelMediaLoading"
      :cv-locked="cvLocked"
      :xray-payload="xrayPayload"
      :feed-entries="feedEntries"
      :flip="panelFlip"
    />
    <DockGhost v-for="(g, i) in ghosts" :key="'g'+i" :ref="el => setGhostRef(el, i)" />
    <AgentNode
      v-for="a in allAgents"
      :key="a.id"
      :agent="a"
      :meta="meta[a.id] || {}"
      :on-stage="activeOnStage === a.id"
      :ref="el => setAgentRef(a.id, el)"
    />
    <div class="lane-bar" v-if="lanes.length > 1">
      <div class="lane-item" v-for="r in lanes.slice(1)" :key="r.runId" @click="$emit('promote', r.taskId)">
        <span class="pulse"></span>
        <span>{{ r.title }} · {{ r.status }}</span>
      </div>
    </div>
    <div class="toast-strip" v-if="toast">{{ toast }}</div>
  </div>
</template>
<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue'
import gsap from 'gsap'
import AgentNode from './AgentNode.vue'
import DockGhost from './DockGhost.vue'
import ContentPanel from './ContentPanel.vue'
import { DOCK_AGENTS, CEO_AGENT, dockIndex } from '../../constants/agents'
import {
  setViewport, dockSlot, ceoSlot, stageSlot, layoutState, evidencePanelBox,
} from '../../stage/useStageLayout'
import { requestLayoutTick } from '../../stage/measuring'
import { isBusy } from '../../stage/useCueQueue'
import { srcForDisplayUrl } from '../../api/imageSrc'
import { mapXrayObjects } from '../../api/taskMedia'
import { collapseAgentVisits } from '../../domain/diff'

defineProps({
  meta: { type: Object, default: () => ({}) },
  lanes: { type: Array, default: () => [] },
  toast: { type: String, default: '' },
  panelMediaLoading: { type: Boolean, default: false },
})

defineEmits(['promote'])

const allAgents = [CEO_AGENT, ...DOCK_AGENTS]
const root = ref(null)
const panelRef = ref(null)

const agentRefs = new Map()
const ghostRefs = []
const ghosts = computed(() => DOCK_AGENTS.map((_, i) => i))
const activeOnStage = ref(null)
const panelOpen = ref(false)
const panelFlip = ref(false)
const panelPoint = ref({ x: 20, y: 12 })
const panelSize = ref({ w: 360, h: 520 })
const cvLocked = ref(false)
const xrayPayload = ref({})
const feedEntries = ref([])
const evidenceTaskId = ref('')

const AGENT_CARD_H = 92

const workspaceStyle = computed(() => {
  void layoutState.w
  void layoutState.h
  void layoutState.dockW
  const stage = stageSlot()
  const width = layoutState.dockW * 3
  const height = AGENT_CARD_H * 3
  const left = stage.x - width / 2
  const top = stage.y - height / 2
  return {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
  }
})

function resolveNode(comp) {
  if (!comp) return null
  if (comp.nodeType === 1) return comp
  const viaEl = comp.$el
  if (viaEl?.nodeType === 1) return viaEl
  const ex = comp.el
  if (ex?.nodeType === 1) return ex
  if (ex?.value?.nodeType === 1) return ex.value
  return null
}

function setAgentRef(id, comp) {
  const el = resolveNode(comp)
  if (el) agentRefs.set(id, el)
  else agentRefs.delete(id)
}
function setGhostRef(comp, i) {
  const el = comp?.$el
  if (el) ghostRefs[i] = el
}

function getAgentPos(id) {
  const el = agentRefs.get(id)
  const hw = layoutState.dockW / 2
  if (!el) {
    const slot = dockIndex(id) >= 0 ? dockSlot(dockIndex(id)) : ceoSlot()
    return { ...slot, hw, hh: 46 }
  }
  return {
    x: gsap.getProperty(el, 'x'),
    y: gsap.getProperty(el, 'y'),
    hw,
    hh: 46,
  }
}

function syncPanelDom() {
  nextTick(() => {
    const el = panelRef.value?.$el || panelRef.value?.el?.value
    if (!el) return
    gsap.set(el, {
      x: panelPoint.value.x,
      y: panelPoint.value.y,
      width: panelSize.value.w,
      height: panelSize.value.h,
      maxHeight: panelSize.value.h,
      scaleX: 1,
      scaleY: 1,
      opacity: 1,
      xPercent: 0,
      yPercent: 0,
      transformOrigin: 'left top',
    })
  })
}

function mergeImageFields(target, payload) {
  const next = { ...target }
  if (payload.imageUrl) next.imageUrl = payload.imageUrl
  if (payload.displayImageUrl) next.displayImageUrl = payload.displayImageUrl
  else if (payload.imageUrl) next.displayImageUrl = srcForDisplayUrl(payload.imageUrl)
  if (payload.imageKey) next.imageKey = payload.imageKey
  if (payload.objects?.length) next.objects = payload.objects
  return next
}

function resetEvidence(taskId = '', opts = {}) {
  const next = taskId || ''
  const taskChanged = next && evidenceTaskId.value && next !== evidenceTaskId.value
  evidenceTaskId.value = next || evidenceTaskId.value
  if (opts.full || taskChanged || !evidenceTaskId.value) {
    cvLocked.value = false
    xrayPayload.value = {}
    feedEntries.value = []
    if (next) evidenceTaskId.value = next
  }
}

function homeSlot(id) {
  const idx = dockIndex(id)
  return idx >= 0 ? dockSlot(idx) : ceoSlot()
}

function returnActiveToDock() {
  const id = activeOnStage.value
  if (!id) return
  const el = agentRefs.get(id)
  activeOnStage.value = null
  if (!el) {
    placeAll(true)
    return
  }
  gsap.killTweensOf(el)
  const back = homeSlot(id)
  gsap.to(el, {
    x: back.x,
    y: back.y,
    scale: 1,
    zIndex: 20,
    duration: 0.35,
    ease: 'power2.inOut',
    onComplete: () => placeAll(true),
  })
}

function openPanel(cue) {
  activeOnStage.value = cue.agentId
  const kind = cue.payloadKind || 'none'
  const payload = { ...cue.payload }
  if (payload.imageUrl && !payload.displayImageUrl) {
    payload.displayImageUrl = srcForDisplayUrl(payload.imageUrl)
  }

  if (payload.imageUrl || payload.displayImageUrl || payload.objects?.length) {
    xrayPayload.value = mergeImageFields(xrayPayload.value, payload)
  }

  if (kind === 'detection' || (payload.objects && payload.objects.length > 0)) {
    cvLocked.value = true
    xrayPayload.value = {
      ...xrayPayload.value,
      objects: payload.objects || xrayPayload.value.objects || [],
      title: payload.title || xrayPayload.value.title || 'AI 审图检测框',
    }
  } else if (kind === 'image' && !cvLocked.value) {
    xrayPayload.value = {
      ...xrayPayload.value,
      title: payload.title || 'X 光原图',
    }
  }

  const stepIds = cue.stepIds?.length ? cue.stepIds : [cue.stepId || `${cue.agentId}-${Date.now()}`]
  const existing = new Set(feedEntries.value.map(e => e.id))
  for (const sid of stepIds) {
    if (existing.has(sid)) continue
    feedEntries.value.push({
      id: sid,
      agentId: cue.agentId,
      payloadKind: kind,
      payload,
    })
    existing.add(sid)
  }

  const box = evidencePanelBox(360)
  panelPoint.value = { x: box.x, y: box.y }
  panelSize.value = { w: box.w, h: box.h }
  panelFlip.value = false
  panelOpen.value = true
  syncPanelDom()
}

function placeAll(instant = true) {
  if (isBusy()) return
  DOCK_AGENTS.forEach((a, i) => {
    const el = agentRefs.get(a.id)
    const slot = dockSlot(i)
    if (el && a.id !== activeOnStage.value) {
      gsap.killTweensOf(el)
      const vars = { x: slot.x, y: slot.y, xPercent: -50, yPercent: -50, scale: 1, opacity: 1, zIndex: 20 }
      instant ? gsap.set(el, vars) : gsap.to(el, { ...vars, duration: 0.4 })
    }
    const g = ghostRefs[i]
    if (g) {
      gsap.set(g, {
        x: slot.x - layoutState.dockW / 2,
        y: slot.y - 46,
        opacity: activeOnStage.value === a.id ? 0.55 : 0.3,
      })
    }
  })
  const ceo = agentRefs.get('CEO')
  const cs = ceoSlot()
  if (ceo && activeOnStage.value !== 'CEO') {
    gsap.set(ceo, { x: cs.x, y: cs.y, xPercent: -50, yPercent: -50, zIndex: 20 })
  }
}

function refreshPanelLayout() {
  if (!panelOpen.value) return
  const box = evidencePanelBox(360)
  panelPoint.value = { x: box.x, y: box.y }
  panelSize.value = { w: box.w, h: box.h }
  syncPanelDom()
}

function onResize() {
  const el = root.value
  if (!el) return
  setViewport(el.clientWidth, el.clientHeight)
  placeAll(true)
  refreshPanelLayout()
  if (!panelOpen.value) syncPanelDom()
}

let ro
onMounted(() => {
  onResize()
  ro = new ResizeObserver(onResize)
  ro.observe(root.value)
  placeAll(true)
})

onUnmounted(() => ro?.disconnect())

defineExpose({
  agentRefs,
  get panelEl() { return panelRef.value?.$el },
  getAgentPos,
  openPanel,
  placeAll,
  returnActiveToDock,
  setActive: v => {
    activeOnStage.value = v
  },
  resetEvidence,
  seedXrayMedia: media => {
    if (!media?.imageUrl && !media?.displayImageUrl) return
    evidenceTaskId.value = media.taskId || evidenceTaskId.value
    xrayPayload.value = {
      ...mergeImageFields(xrayPayload.value, {
        imageUrl: media.imageUrl,
        displayImageUrl: media.displayImageUrl,
      }),
      title: xrayPayload.value.title || 'X 光原图',
    }
    panelOpen.value = true
    syncPanelDom()
  },
  /** 进页静默加载：媒体 + 检测框 + 子 Agent 交互列表，不推进队列 */
  seedBootEvidence: ({ taskId, extras, steps = [] }) => {
    if (!taskId) return
    evidenceTaskId.value = taskId
    const objects = mapXrayObjects(extras?.xrayRaw || {})
    const hasImg = !!(extras?.displayImageUrl || extras?.imageUrl)
    cvLocked.value = objects.length > 0
    xrayPayload.value = {
      title: extras?.title || taskId,
      imageUrl: extras?.imageUrl || '',
      displayImageUrl: extras?.displayImageUrl || (extras?.imageUrl ? srcForDisplayUrl(extras.imageUrl) : ''),
      objects,
      workOrder: extras?.workOrder ?? null,
      verify: extras?.verify ?? null,
    }
    if (!objects.length && hasImg) xrayPayload.value.title = extras?.title || 'X 光原图'
    feedEntries.value = collapseAgentVisits(steps).map(step => ({
      id: step.stepIds?.[0] || step.stepId,
      agentId: step.agentId,
      payloadKind: step.payloadKind,
      payload: step.payload,
    }))
    panelOpen.value = true
    syncPanelDom()
  },
  clearChain: () => {},
})
</script>