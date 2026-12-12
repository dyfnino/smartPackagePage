import gsap from 'gsap'

let queue = []
let busy = false
let tl = null
let reducedMotion = false
let buildFn = null
let stagePaused = false
let watchdog = null
let onQueueEmpty = null

export function setOnQueueEmpty(fn) {
  onQueueEmpty = fn
}

export function setReducedMotion(v) {
  reducedMotion = !!v
}

export function setCueBuilder(fn) {
  buildFn = fn
}

export function push(cue) {
  queue.push(cue)
  if (!busy) drain()
}

export function interrupt() {
  clearTimeout(watchdog)
  watchdog = null
  tl?.kill()
  tl = null
  busy = false
  drain()
}

export function clearQueue() {
  queue = []
  interrupt()
}

function finishCurrent() {
  if (!busy) return
  clearTimeout(watchdog)
  watchdog = null
  const done = tl
  tl = null
  busy = false
  if (done) {
    done.eventCallback('onComplete', null)
    done.kill()
  }
  if (!stagePaused) drain()
  if (!busy && queue.length === 0) onQueueEmpty?.()
}

function drain() {
  if (!buildFn || busy) return
  const cue = queue.shift()
  if (!cue) {
    busy = false
    return
  }
  busy = true
  if (reducedMotion) {
    try { buildFn(cue, gsap.timeline(), true) } catch { /* 单步失败不堵队列 */ }
    busy = false
    drain()
    if (!busy && queue.length === 0) onQueueEmpty?.()
    return
  }
  tl = gsap.timeline({ onComplete: finishCurrent })
  try {
    buildFn(cue, tl, false)
  } catch {
    finishCurrent()
    return
  }
  if (!tl || tl.getChildren().length === 0) {
    finishCurrent()
    return
  }
  const cap = Math.min(6, (tl.duration() || 1) + 0.8)
  clearTimeout(watchdog)
  watchdog = setTimeout(() => {
    if (busy) finishCurrent()
  }, cap * 1000)
  if (stagePaused) tl.pause()
}

export function pauseAll(paused) {
  stagePaused = !!paused
  if (paused) tl?.pause()
  else tl?.resume()
}

export function isBusy() {
  return busy
}

export function queueLength() {
  return queue.length + (busy ? 1 : 0)
}

export function pendingCount() {
  return queue.length
}