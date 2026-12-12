import gsap from 'gsap'
import { dockSlot, stageSlot, ceoSlot } from './useStageLayout'
import { dockIndex } from '../constants/agents'
import { requestLayoutTick } from './measuring'
import { pendingCount } from './useCueQueue'

/**
 * @param {object} ctx agentRefs Map, panelEl, edgeApi, getAgentPos, onPanelOpen, onPanelClose, onToast
 */
export function createCueExecutor(ctx) {
  return function executeCue(cue, tl, instant) {
    const run = handlers[cue.type] || handlers.stage
    run(cue, tl, instant, ctx)
  }
}

const handlers = {
  dispatch(cue, tl, instant, ctx) {
    const el = ctx.agentRefs.get('CEO')
    if (!el) return
    if (instant) return gsap.set(el, { scale: 1.02 })
    tl.to(el, { scale: 1.05, duration: 0.18, ease: 'power2.out' })
      .to(el, { scale: 1, duration: 0.25, ease: 'power2.out' })
    if (ctx.onToast) tl.call(() => ctx.onToast(cue.payload?.title || 'CEO 派单'))
  },

  stage(cue, tl, instant, ctx) {
    runStageCue(cue, tl, instant, ctx, false)
  },

  handoff(cue, tl, instant, ctx) {
    runStageCue(cue, tl, instant, ctx, true)
  },

  human(cue, tl, instant, ctx) {
    if (ctx.onToast) {
      const fn = () => ctx.onToast(cue.payload?.title || '② 审图复核窗口（WAIT_HUMAN）')
      instant ? fn() : tl.call(fn)
    }
  },

  toast(cue, tl, instant, ctx) {
    if (ctx.onToast) {
      const fn = () => ctx.onToast(cue.payload?.title || '系统通知')
      instant ? fn() : tl.call(fn, null, 0)
    }
  },

  recheck(cue, tl, instant, ctx) {
    if (ctx.onPanelOpen) tl.call(() => ctx.onPanelOpen(cue))
  },

  finalize(cue, tl, instant, ctx) {
    if (instant) return handlers.returnAll(cue, tl, true, ctx)
    tl.call(() => ctx.edgeApi?.retractAll?.())
    handlers.returnAll(cue, tl, false, ctx)
  },

  returnAll(cue, tl, instant, ctx) {
    const agents = [...ctx.agentRefs.keys()]
    agents.forEach((id, i) => {
      const el = ctx.agentRefs.get(id)
      if (!el) return
      const idx = dockIndex(id)
      const to = idx >= 0 ? dockSlot(idx) : ceoSlot()
      gsap.killTweensOf(el)
      if (instant) {
        gsap.set(el, { x: to.x, y: to.y, scale: 1, zIndex: 10, opacity: 1 })
        return
      }
      tl.to(el, {
        x: to.x,
        y: to.y,
        scale: 1,
        opacity: 1,
        zIndex: 20,
        duration: 0.35,
        ease: 'power2.inOut',
      }, i * 0.04)
    })
    ctx.activeStageId = null
    tl.call(() => ctx.onStageClear?.())
  },

  promote(cue, tl, instant, ctx) {
    if (ctx.onToast) tl.call(() => ctx.onToast('切换 focus 工作流'))
  },
}

function homeSlot(id) {
  const idx = dockIndex(id)
  return idx >= 0 ? dockSlot(idx) : ceoSlot()
}

function runStageCue(cue, tl, instant, ctx) {
  const id = cue.agentId
  const el = ctx.agentRefs.get(id)
  if (!el) return

  const start = ctx.getAgentPos?.(id) || homeSlot(id)
  const to = id === 'CEO' ? ceoSlot() : stageSlot()

  if (ctx.activeStageId && ctx.activeStageId !== id) {
    const prev = ctx.agentRefs.get(ctx.activeStageId)
    const back = homeSlot(ctx.activeStageId)
    if (prev) {
      if (instant) gsap.set(prev, { x: back.x, y: back.y, scale: 1, opacity: 1, zIndex: 20 })
      else tl.to(prev, { x: back.x, y: back.y, scale: 1, opacity: 1, zIndex: 20, duration: 0.35, ease: 'power2.inOut' }, 0)
    }
  }

  gsap.set(el, { x: start.x, y: start.y, xPercent: -50, yPercent: -50 })

  if (instant) {
    gsap.set(el, { x: to.x, y: to.y, scale: 1, zIndex: 300 })
    ctx.onPanelOpen?.(cue)
    ctx.activeStageId = id
    requestLayoutTick()
    return
  }

  el.style.pointerEvents = 'none'
  const midX = (start.x + to.x) / 2
  const midY = (start.y + to.y) / 2 - 36
  tl.to(el, { x: midX, y: midY, duration: 0.22, ease: 'power2.out', onUpdate: () => requestLayoutTick() }, 0)
  tl.to(el, { x: to.x, y: to.y, duration: 0.28, ease: 'power3.out', onUpdate: () => requestLayoutTick() }, 0.22)
  tl.to(el, { scale: 1.04, duration: 0.12, ease: 'power2.out' }, 0.42)
  tl.to(el, { scale: 1, duration: 0.12, ease: 'power2.out' }, 0.54)
  tl.set(el, { zIndex: 300, pointerEvents: '' }, 0.5)
  tl.to({}, { duration: 0.55 })
  tl.call(() => {
    ctx.onPanelOpen?.(cue)
    ctx.activeStageId = id
    requestLayoutTick()
    const dockAfter = id === 'A5' || id === 'A7' || (pendingCount() === 0 && id !== 'CEO')
    if (dockAfter) {
      const back = homeSlot(id)
      gsap.to(el, {
        x: back.x, y: back.y, scale: 1, zIndex: 20, duration: 0.4, ease: 'power2.inOut',
        onComplete: () => {
          if (id === 'A5' || id === 'A7') ctx.onAgentDocked?.()
          else ctx.onStageClear?.()
        },
      })
    }
  }, null, 0.7)
}