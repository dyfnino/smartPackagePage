import { getAuth } from './client'

const DEFAULT_OBS_HOSTS = [
  'myhuaweicloud.com',
  'huaweicloud.com',
]

function obsHosts() {
  const raw = import.meta.env.VITE_OBS_HOSTS || ''
  const extra = raw.split(',').map(s => s.trim()).filter(Boolean)
  return [...DEFAULT_OBS_HOSTS, ...extra]
}

export function isObsHost(hostname) {
  const h = String(hostname || '').toLowerCase()
  return obsHosts().some(suffix => h.includes(suffix))
}

/** 开发/生产同源 OBS 反代；非 OBS 或空则原样返回 */
export function srcForDisplayUrl(absUrl) {
  const s = String(absUrl || '').trim()
  if (!s || s === '***') return ''
  if (s.startsWith('/obs-media/') || s.startsWith('/local-xray/')) return s
  try {
    const u = new URL(s)
    if (isObsHost(u.hostname)) {
      return `/obs-media${u.pathname}${u.search}`
    }
  } catch { /* 非绝对 URL */ }
  return s
}

/**
 * demo-package 本地落盘图（backend/.data/demo_pkg_{barcode}.jpg）
 * OBS 对象未上传时由 Vite /local-xray 提供。
 */
export function localDemoImageSrc(barcodeOrTitle) {
  const s = String(barcodeOrTitle || '').trim()
  const m = s.match(/\b(CN\d{10,})\b/i) || s.match(/^(CN\d{10,})$/i)
  if (!m) return ''
  return `/local-xray/demo_pkg_${m[1]}.jpg`
}

/** 从 OBS URL 路径里抠包裹号，便于本地兜底 */
export function barcodeFromImageUrl(url) {
  const s = String(url || '')
  const m = s.match(/\/(CN\d{10,})\//i) || s.match(/\b(CN\d{10,})\b/i)
  return m ? m[1] : ''
}

export function explainImageFailure({ url, imgError, role } = {}) {
  const r = role ?? getAuth().devRole
  if (r === 'system') return '当前 dev 角色为 system，image_url 已脱敏；请设置 supervisor（见 README）'
  const raw = String(url || '').trim()
  if (!raw) return '接口未返回可用的 HTTP(S) 图像地址'
  if (raw === '***') return '图像地址被脱敏，请切换查验主管/操作员角色'
  if (imgError) {
    return '图像加载失败：OBS 对象可能不存在（demo 未上传）或网络异常；已尝试本地 .data 兜底'
  }
  return '未能展示图像'
}