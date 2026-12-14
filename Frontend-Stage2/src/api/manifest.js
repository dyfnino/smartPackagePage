import demoManifestBundled from '../assets/demo-ingest-manifest.jsonl?raw'
import packageListBundled from '../../list.txt?raw'

const CURSOR_KEY = 'spv-manifest-cursor'
const DEMO_MANIFEST_NAME = 'demo-ingest-manifest.jsonl'
const PACKAGE_LIST_NAME = 'list.txt'

function isBundledDemoManifest(url) {
  const p = String(url || '').split('?')[0].split('#')[0]
  return p === `/${DEMO_MANIFEST_NAME}` || p.endsWith(`/${DEMO_MANIFEST_NAME}`) || p === DEMO_MANIFEST_NAME
}

function isPackageListManifest(url) {
  const p = String(url || '').split('?')[0].split('#')[0]
  return p === `/${PACKAGE_LIST_NAME}` || p.endsWith(`/${PACKAGE_LIST_NAME}`) || p === PACKAGE_LIST_NAME
}

function resolveFetchUrl(url) {
  const u = url || manifestFetchPath()
  if (u.startsWith('http://') || u.startsWith('https://')) return u
  if (typeof window !== 'undefined' && window.location?.origin) {
    return new URL(u.startsWith('/') ? u : `/${u}`, window.location.origin).href
  }
  return u
}

/** @typedef {{ lineNo: number, barcode?: string, parcelId?: string, imageUrl: string, station?: string, scanTime?: string, selected: boolean }} ManifestRow */

export function manifestFetchPath() {
  const p = import.meta.env.VITE_MANIFEST_PATH || '/list.txt'
  if (String(p).startsWith('http://') || String(p).startsWith('https://')) return p
  return String(p).startsWith('/') ? p : `/${p}`
}

export function loadManifestCursor() {
  const n = Number(localStorage.getItem(CURSOR_KEY))
  return Number.isFinite(n) && n >= 0 ? n : 0
}

export function saveManifestCursor(offset) {
  localStorage.setItem(CURSOR_KEY, String(Math.max(0, offset)))
}

export async function fetchManifestText(url, { timeoutMs = 20000 } = {}) {
  const u = url || manifestFetchPath()
  if (isPackageListManifest(u)) {
    const raw = String(packageListBundled || '').trim()
    if (!raw) {
      throw Object.assign(
        new Error('list.txt 为空：请在 Frontend-Stage2/list.txt 每行写一个包裹号（如 CN2601…）'),
        { code: 'MANIFEST_EMPTY' },
      )
    }
    return packageListBundled
  }
  if (isBundledDemoManifest(u)) {
    return demoManifestBundled
  }
  const fetchUrl = resolveFetchUrl(u)
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  let resp
  try {
    resp = await fetch(fetchUrl, { cache: 'no-store', signal: ctrl.signal })
  } catch (e) {
    if (e?.name === 'AbortError') {
      if (isBundledDemoManifest(u)) return demoManifestBundled
      throw Object.assign(new Error(`清单拉取超时（${timeoutMs / 1000}s）：${u}`), { code: 'MANIFEST_TIMEOUT' })
    }
    throw Object.assign(new Error(`清单拉取失败：${e?.message || e}`), { code: 'MANIFEST_NETWORK' })
  } finally {
    clearTimeout(timer)
  }
  if (!resp.ok) {
    const hint = u.includes('/manifest-remote/')
      ? '（远程清单：请确认 VITE_MANIFEST_PROXY_TARGET 与对象 key，或改用 /demo-ingest-manifest.jsonl / 本地文件）'
      : ''
    throw Object.assign(
      new Error(`清单拉取失败 HTTP ${resp.status}${hint}`),
      { code: 'MANIFEST_HTTP', status: resp.status },
    )
  }
  return resp.text()
}

export function parseManifestText(text, name = '') {
  return parseManifest(text, { name })
}

function pickImageUrl(obj) {
  const image = obj?.image
  const from嵌套 = typeof image === 'object' && image?.url ? String(image.url).trim() : ''
  return from嵌套 || String(obj?.image_url || obj?.url || '').trim()
}

const FEEDER_INGEST_MODE = String(import.meta.env.VITE_FEEDER_INGEST_MODE || 'demo-package').toLowerCase()

function rowFromObject(obj, lineNo) {
  const useUrlIngest = FEEDER_INGEST_MODE === 'url'
  const imageUrl = pickImageUrl(obj)
  const barcode = obj.barcode ? String(obj.barcode).trim() : ''
  const parcelId = (obj.parcel_id || obj.parcelId || barcode) ? String(obj.parcel_id || obj.parcelId || barcode).trim() : ''
  if (useUrlIngest) {
    if (!imageUrl) {
      throw Object.assign(new Error('缺少 image_url / image.url'), { code: 'IMAGE_URL_REQUIRED', lineNo })
    }
  } else if (!parcelId) {
    throw Object.assign(new Error('demo-package 清单须填写 barcode / parcel_id'), { code: 'PACKAGE_NO_REQUIRED', lineNo })
  }
  return {
    lineNo,
    barcode,
    parcelId,
    imageUrl,
    station: obj.station ? String(obj.station).trim() : '',
    scanTime: obj.scan_time ? String(obj.scan_time).trim() : '',
    selected: true,
  }
}

/** list.txt：每行一个包裹号，# 开头为注释；兼容 JSONL 单行 */
function parsePlainPackageList(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  /** @type {ManifestRow[]} */
  const rows = []
  /** @type {{ lineNo: number, message: string }[]} */
  const errors = []
  lines.forEach((ln, i) => {
    const s = ln.trim()
    if (!s || s.startsWith('#')) return
    const lineNo = i + 1
    if (s.startsWith('{')) {
      try {
        rows.push(rowFromObject(JSON.parse(s), lineNo))
      } catch (e) {
        errors.push({ lineNo, message: e?.message || 'JSON 解析失败' })
      }
      return
    }
    const packageNo = s.split(/[\s,;\t]+/).find(tok => tok.trim())?.trim() || ''
    if (!packageNo) return
    rows.push({
      lineNo,
      barcode: packageNo,
      parcelId: packageNo,
      imageUrl: '',
      station: '',
      scanTime: '',
      selected: true,
    })
  })
  return { rows, errors, format: 'txt' }
}

function parseJsonl(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  /** @type {ManifestRow[]} */
  const rows = []
  /** @type {{ lineNo: number, message: string }[]} */
  const errors = []
  lines.forEach((ln, i) => {
    const s = ln.trim()
    if (!s) return
    const lineNo = i + 1
    try {
      rows.push(rowFromObject(JSON.parse(s), lineNo))
    } catch (e) {
      errors.push({ lineNo, message: e?.message || 'JSON 解析失败' })
    }
  })
  return { rows, errors, format: 'jsonl' }
}

function splitCsvLine(line) {
  const out = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i]
    if (c === '"') {
      if (q && line[i + 1] === '"') { cur += '"'; i += 1 }
      else q = !q
      continue
    }
    if (c === ',' && !q) { out.push(cur); cur = ''; continue }
    cur += c
  }
  out.push(cur)
  return out.map(s => s.trim())
}

function parseCsv(text) {
  const raw = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim())
  if (!raw.length) return { rows: [], errors: [], format: 'csv' }
  const headers = splitCsvLine(raw[0]).map(h => h.toLowerCase())
  const rows = []
  const errors = []
  for (let i = 1; i < raw.length; i += 1) {
    const lineNo = i + 1
    const cols = splitCsvLine(raw[i])
    const obj = {}
    headers.forEach((h, j) => { if (cols[j] !== undefined && cols[j] !== '') obj[h] = cols[j] })
    try {
      rows.push(rowFromObject(obj, lineNo))
    } catch (e) {
      errors.push({ lineNo, message: e?.message || String(e) })
    }
  }
  return { rows, errors, format: 'csv' }
}

function detectManifestFormat(text, name) {
  const lowerName = String(name || '').toLowerCase()
  if (lowerName.endsWith('.txt') || lowerName === PACKAGE_LIST_NAME) return 'txt'
  if (lowerName.endsWith('.csv')) return 'csv'
  if (lowerName.endsWith('.jsonl') || lowerName.endsWith('.ndjson')) return 'jsonl'
  const first = (text || '').replace(/^\uFEFF/, '').split(/\r?\n/).find(l => l.trim() && !l.trim().startsWith('#'))?.trim() || ''
  if (first.startsWith('{') || first.startsWith('[')) return 'jsonl'
  if (first && !first.includes(',') && /^CN[\w-]+$|^P[\w-]+$/i.test(first)) return 'txt'
  // 真 CSV：首行为表头，不能是 JSON（JSON 行里也常含 barcode/image 字样）
  if (first && !first.startsWith('{') && /^[a-zA-Z_][\w-]*\s*,/.test(first) && /image/i.test(first)) {
    return 'csv'
  }
  return 'jsonl'
}

export function parseManifest(text, { name = '' } = {}) {
  const trimmed = (text || '').trim()
  if (!trimmed) return { rows: [], errors: [{ lineNo: 0, message: '清单为空' }], format: 'unknown' }
  const format = detectManifestFormat(trimmed, name)
  if (format === 'csv') return parseCsv(text)
  if (format === 'txt') return parsePlainPackageList(text)
  return parseJsonl(text)
}

export async function loadManifest(options = {}) {
  const text = await fetchManifestText(options.url)
  const name = options.url || manifestFetchPath()
  const fileName = name.split(/[/\\]/).pop() || ''
  return parseManifest(text, { name: fileName })
}

/**
 * @param {ManifestRow[]} rows
 * @param {{ offset?: number, batchSize?: number, onlySelected?: boolean }} opts
 */
export function sliceBatch(rows, opts = {}) {
  const offset = opts.offset ?? 0
  const batchSize = Math.min(500, Math.max(1, opts.batchSize ?? 10))
  const window = rows.slice(offset, offset + batchSize)
  const slice = opts.onlySelected === false ? window : window.filter(r => r.selected)
  return { slice, nextOffset: offset + window.length, total: rows.length }
}

export function summarizeUrl(url, max = 56) {
  const s = String(url || '')
  if (s.length <= max) return s
  return `${s.slice(0, max - 1)}…`
}