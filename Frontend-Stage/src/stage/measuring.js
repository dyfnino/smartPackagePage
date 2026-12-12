const listeners = new Set()
let raf = 0

export function onLayoutTick(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function requestLayoutTick() {
  if (raf) return
  raf = requestAnimationFrame(() => {
    raf = 0
    for (const fn of listeners) fn()
  })
}