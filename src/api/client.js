// 统一 API 客户端：envelope 解析 / 鉴权头 / 幂等键 / 游标分页 / 错误归一
// 后端契约（src/spv/api/http.py）：
//   响应信封 { code: "OK"|"...", message, data, trace_id }
//   鉴权    Authorization: Bearer <jwt>（生产）；X-Dev-Role（auth.enabled=false 联调）
//   写接口  必带 Idempotency-Key（开鉴权时缺失即 400）
//   列表    { items, next_cursor }（keyset 游标）

const BASE = import.meta.env.VITE_API_BASE || ''   // 生产同域反代留空；跨域填 http://host:8080

// 2026-11-30：按用户要求取消前端权限验证 —— 不做登录，所有请求按最高权限角色（查验主管 supervisor，
// 含指令审批；后端 auth.enabled=false 时经 X-Dev-Role 头放行）。保留 setAuth 以便联调时临时换角色。
const auth = JSON.parse(localStorage.getItem('spv-auth') || '{}')
if (!auth.devRole && !auth.token) auth.devRole = 'supervisor'

export function getAuth() { return auth }
export function setAuth(next) {
  Object.assign(auth, next)
  localStorage.setItem('spv-auth', JSON.stringify(auth))
}

function headers(extra = {}, { idem = false } = {}) {
  const h = { 'Content-Type': 'application/json', ...extra }
  if (auth.token) h.Authorization = `Bearer ${auth.token}`
  else if (auth.devRole) { h['X-Dev-Role'] = auth.devRole; if (auth.station) h['X-Dev-Station'] = auth.station }
  if (idem) h['Idempotency-Key'] = extra.idempotency_key || crypto.randomUUID()
  return h
}

async function request(method, path, { body, params, idem, raw } = {}) {
  let url = BASE + path
  if (params) url += '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null))
  const resp = await fetch(url, { method, headers: headers(body?.idempotency_key ? { idempotency_key: body.idempotency_key } : {}, { idem }), body: body ? JSON.stringify(body) : undefined })
  // 429 背压：后端返回 Retry-After
  if (resp.status === 429) throw Object.assign(new Error('限流，请稍后重试'), { code: 'RATE_LIMITED', retryAfter: resp.headers.get('Retry-After') })
  if (raw) return resp
  const json = await resp.json().catch(() => ({ code: 'BAD_JSON', message: `HTTP ${resp.status}` }))
  if (json.code && json.code !== 'OK') throw Object.assign(new Error(json.message || json.code), { code: json.code, data: json.data, traceId: json.trace_id })
  return json.data
}

export const api = {
  get: (path, params) => request('GET', path, { params }),
  post: (path, body, opts) => request('POST', path, { body, ...opts }),
  // 游标分页：自动跟随 next_cursor 拉满 limit 条（避免裸 offset）
  async page(path, params = {}, { maxItems = 200 } = {}) {
    let items = [], cursor = undefined, guard = 0
    do {
      const data = await request('GET', path, { params: { ...params, cursor, limit: 50 } })
      items = items.concat(data.items || [])
      cursor = data.next_cursor
    } while (cursor && items.length < maxItems && ++guard < 20)
    return { items, next_cursor: cursor }
  },
  raw: (method, path, opts) => request(method, path, { ...opts, raw: true }),
}
