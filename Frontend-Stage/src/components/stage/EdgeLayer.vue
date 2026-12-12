<template>
  <svg class="edge-layer" ref="svg"></svg>
</template>
<script setup>
import { ref, onUnmounted } from 'vue'
import gsap from 'gsap'
import { linkPath } from '../../stage/useStageLayout'
import { onLayoutTick } from '../../stage/measuring'

const svg = ref(null)
const paths = new Map()
let linkProvider = () => new Map()

function ensurePath(id) {
  if (paths.has(id)) return paths.get(id)
  const el = svg.value
  if (!el) return null
  const base = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  base.setAttribute('class', 'edge-base')
  base.setAttribute('pathLength', '1')
  base.setAttribute('fill', 'none')
  base.setAttribute('vector-effect', 'non-scaling-stroke')
  const glow = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  glow.setAttribute('class', 'edge-glow')
  glow.setAttribute('pathLength', '1')
  glow.setAttribute('fill', 'none')
  glow.setAttribute('vector-effect', 'non-scaling-stroke')
  el.appendChild(base)
  el.appendChild(glow)
  const rec = { base, glow, off: 0, id }
  paths.set(id, rec)
  return rec
}

function applyPath(p, from, to) {
  if (!p || !from || !to) return
  const d = linkPath(from, to)
  p.base.setAttribute('d', d)
  p.glow.setAttribute('d', d)
  p.base.style.strokeDasharray = '1 1'
  p.glow.style.strokeDasharray = '1 1'
  p.base.style.strokeDashoffset = String(p.off)
  p.glow.style.strokeDashoffset = String(p.off)
  p.glow.style.opacity = p.off < 0.05 ? '0.4' : '0.15'
}

function refreshAll() {
  const positions = linkProvider()
  for (const [key, { from, to }] of positions.entries()) {
    const p = ensurePath(key)
    applyPath(p, from, to)
  }
}

function grow(fromId, toId) {
  const id = `${fromId}-${toId}`
  const positions = linkProvider()
  const pair = positions.get(id) || null
  const p = ensurePath(id)
  if (!p) return
  if (pair) applyPath(p, pair.from, pair.to)
  p.off = 1
  gsap.to(p, {
    off: 0,
    duration: 0.45,
    ease: 'power2.out',
    onUpdate: () => {
      p.base.style.strokeDashoffset = String(p.off)
      p.glow.style.strokeDashoffset = String(p.off)
    },
    onComplete: () => { p.glow.style.opacity = '0.45' },
  })
}

function retractAll() {
  for (const p of paths.values()) {
    gsap.to(p, {
      off: 1,
      duration: 0.55,
      ease: 'power2.inOut',
      onUpdate: () => {
        p.base.style.strokeDashoffset = String(p.off)
        p.glow.style.strokeDashoffset = String(p.off)
      },
    })
  }
}

const offLayout = onLayoutTick(() => refreshAll())

onUnmounted(() => offLayout?.())

defineExpose({
  grow,
  retractAll,
  setLinkProvider(fn) {
    linkProvider = fn
    refreshAll()
  },
  refresh: refreshAll,
})
</script>