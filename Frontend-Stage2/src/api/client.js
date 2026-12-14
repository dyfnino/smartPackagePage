const BASE = import.meta.env.VITE_API_BASE || ''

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
  else if (auth.devRole) {
    h['X-Dev-Role'] = auth.devRole
    if (auth.station) h['X-Dev-Station'] = auth.station
  }
  if (idem) h['Idempotency-Key'] = extra.idempotency_key || crypto.randomUUID()
  return h
}

async function request(method, path, { body, params, idem, raw, timeoutMs } = {}) {
  let url = BASE + path
  if (params) {
    url += '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null))
  }
  const ctrl = timeoutMs ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null
  let resp
  try {
    resp = await fetch(url, {
      method,
      headers: headers(body?.idempotency_key ? { idempotency_key: body.idempotency_key } : {}, { idem }),
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl?.signal,
    })
  } catch (e) {
    if (e?.name === 'AbortError') {
      throw Object.assign(new Error(`请求超时（${Math.round(timeoutMs / 1000)}s）`), { code: 'TIMEOUT' })
    }
    throw e
  } finally {
    if (timer) clearTimeout(timer)
  }
  if (resp.status === 429) {
    throw Object.assign(new Error('限流，请稍后重试'), { code: 'RATE_LIMITED', retryAfter: resp.headers.get('Retry-After') })
  }
  if (raw) return resp
  const json = await resp.json().catch(() => ({ code: 'BAD_JSON', message: `HTTP ${resp.status}` }))
  if (json.code && json.code !== 'OK') {
    throw Object.assign(new Error(json.message || json.code), { code: json.code, data: json.data, traceId: json.trace_id })
  }
  return json.data
}

export const api = {
  get: (path, params) => request('GET', path, { params }),
  post: (path, body, opts) => request('POST', path, { body, ...opts }),
  async page(path, params = {}, { maxItems = 200 } = {}) {
    let items = [], cursor = undefined, guard = 0
    do {
      const data = await request('GET', path, { params: { ...params, cursor, limit: 50 } })
      items = items.concat(data.items || [])
      cursor = data.next_cursor
    } while (cursor && items.length < maxItems && ++guard < 20)
    return { items, next_cursor: cursor }
  },
}