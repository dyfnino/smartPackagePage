import { reactive, readonly } from 'vue'

const DOCK = { right: 28, top: 92, w: 208, h: 92, gap: 14 }
const CEO_TOP = 28

export const layoutState = reactive({
  w: 1280,
  h: 720,
  scale: 1,
  planeX: 0,
  planeY: 0,
  dockW: 208,
})

export function setViewport(w, h) {
  layoutState.w = w
  layoutState.h = h
  if (w < 1440) {
    layoutState.scale = w < 1680 ? (w < 1440 ? 0.8 : 0.9) : 1
    layoutState.dockW = w < 1440 ? 176 : 208
  } else {
    layoutState.scale = 1
    layoutState.dockW = 208
  }
}

function dockW() {
  return layoutState.dockW
}

export function dockSlot(i) {
  const w = layoutState.w
  const h = layoutState.h
  const dw = dockW()
  return {
    x: w - DOCK.right - dw / 2,
    y: DOCK.top + i * (DOCK.h + DOCK.gap) + DOCK.h / 2,
    hw: dw / 2,
    hh: DOCK.h / 2,
  }
}

/** 子 Agent 上台与 CEO 候场/上台共用的舞台水平中心（仅 x） */
export function stageCenterX() {
  const freeRight = dockLeftEdge()
  return Math.max(280, freeRight * 0.55)
}

export function stageSlot() {
  return {
    x: stageCenterX(),
    y: layoutState.h * 0.46,
    hw: dockW() / 2,
    hh: DOCK.h / 2,
  }
}

export function ceoSlot() {
  return {
    x: stageCenterX(),
    y: CEO_TOP + DOCK.h / 2 + 20,
    hw: 110,
    hh: DOCK.h / 2,
  }
}

export function dockLeftEdge() {
  return layoutState.w - DOCK.right - dockW()
}

/** 证据窗固定在左侧空白，不压 CEO 与右侧候场列；默认拉满舞台可视高度 */
export function evidencePanelBox(panelW = 360, panelH = null) {
  const ceo = ceoSlot()
  const left = 20
  const top = 12
  const bottom = 12
  const rightLimit = Math.min(dockLeftEdge() - 20, ceo.x - ceo.hw - 28)
  const w = Math.max(260, Math.min(panelW, rightLimit - left))
  const maxH = Math.max(220, layoutState.h - top - bottom)
  const h = panelH != null ? Math.min(panelH, maxH) : maxH
  return { x: left, y: top, w, h, flip: false }
}

/** 证据窗位置：卡片右侧 24px */
export function panelAnchor(card, panelW = 400, panelH = 280) {
  const stageRight = dockLeftEdge() - 16
  const flip = card.x + 24 + panelW > stageRight
  const x = flip ? card.x - panelW - 24 : card.x + card.hw + 24
  const y = card.y - panelH / 2
  return clampToStage({ x, y, w: panelW, h: panelH, flip })
}

export function clampToStage(box) {
  const left = 24
  const top = 72
  const right = dockLeftEdge() - 24
  const bottom = layoutState.h - 24
  let { x, y, w, h, flip } = box
  if (x < left) x = left
  if (y < top) y = top
  if (x + w > right) x = right - w
  if (y + h > bottom) y = bottom - h
  return { x, y, w, h, flip }
}

export function screenFromLocal(local, plane = layoutState) {
  const cx = plane.w / 2
  const cy = plane.h / 2
  return {
    x: plane.planeX + (local.x - cx) * plane.scale + cx,
    y: plane.planeY + (local.y - cy) * plane.scale + cy,
  }
}

export function linkPath(from, to) {
  const x1 = from.x + (from.hw || 0)
  const y1 = from.y
  const x2 = to.x - (to.hw || 0)
  const y2 = to.y
  const dx = Math.abs(x2 - x1) || 1
  const k = Math.min(dx * 0.45, 180)
  return `M ${x1} ${y1} C ${x1 + k} ${y1}, ${x2 - k} ${y2}, ${x2} ${y2}`
}

export const layout = readonly(layoutState)