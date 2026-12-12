/** @type {'live' | 'demo'} */
let mode = 'live'

export function enterDemo() {
  mode = 'demo'
}

export function exitDemo() {
  mode = 'live'
}

export function isDemoMode() {
  return mode === 'demo'
}

export function isLiveMode() {
  return mode === 'live'
}