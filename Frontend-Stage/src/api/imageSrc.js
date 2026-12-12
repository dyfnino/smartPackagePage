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
  if (s.startsWith('/obs-media/')) return s
  try {
    const u = new URL(s)
    if (isObsHost(u.hostname)) {
      return `/obs-media${u.pathname}${u.search}`
    }
  } catch { /* 非绝对 URL */ }
  return s
}

export function explainImageFailure({ url, imgError, role } = {}) {
  const r = role ?? getAuth().devRole
  if (r === 'system') return '当前 dev 角色为 system，image_url 已脱敏；请设置 supervisor（见 README）'
  const raw = String(url || '').trim()
  if (!raw) return '接口未返回可用的 HTTP(S) 图像地址'
  if (raw === '***') return '图像地址被脱敏，请切换查验主管/操作员角色'
  if (imgError) {
    return `图像加载失败（可能被 OBS 防盗链/预签名过期）；可配置 /obs-media 反代或检查网络`
  }
  return '未能展示图像'
}