/** 与后端 8 类审图编码对齐（class_id 0–7） */
export const CATEGORY_COLORS = {
  Mobile_Phone: { stroke: '#00d4ff', fill: 'rgba(0, 212, 255, 0.14)' },
  Laptop: { stroke: '#2de2e6', fill: 'rgba(45, 226, 230, 0.14)' },
  Portable_Charger_1: { stroke: '#f1c40f', fill: 'rgba(241, 196, 15, 0.16)' },
  Portable_Charger_2: { stroke: '#e67e22', fill: 'rgba(230, 126, 34, 0.16)' },
  Cosmetic: { stroke: '#ff6bcb', fill: 'rgba(255, 107, 203, 0.14)' },
  Tablet: { stroke: '#b388ff', fill: 'rgba(179, 136, 255, 0.14)' },
  Water: { stroke: '#2ecc71', fill: 'rgba(46, 204, 113, 0.14)' },
  Nonmetallic_Lighter: { stroke: '#ff5757', fill: 'rgba(255, 87, 87, 0.14)' },
}

const DEFAULT_STYLE = { stroke: '#2de2e6', fill: 'rgba(45, 226, 230, 0.12)' }

const LABEL_TO_CODE = [
  ['Mobile_Phone', /手机|mobile.?phone/i],
  ['Laptop', /笔记本|laptop/i],
  ['Portable_Charger_1', /充电宝\s*1|portable_charger_1/i],
  ['Portable_Charger_2', /充电宝\s*2|portable_charger_2|^充电宝$/i],
  ['Cosmetic', /化妆品|cosmetic/i],
  ['Tablet', /平板|tablet/i],
  ['Water', /水|液体|water/i],
  ['Nonmetallic_Lighter', /打火机|lighter/i],
]

export function resolveCategoryCode(obj) {
  const raw = String(obj?.category || '').trim()
  if (raw && CATEGORY_COLORS[raw]) return raw
  const label = String(obj?.label || obj?.category || '').trim()
  if (CATEGORY_COLORS[label]) return label
  for (const [code, re] of LABEL_TO_CODE) {
    if (re.test(label)) return code
  }
  return raw || label || 'unknown'
}

export function categoryVisual(obj) {
  const code = resolveCategoryCode(obj)
  const style = CATEGORY_COLORS[code] || DEFAULT_STYLE
  const label = obj?.label || code
  return { code, label, ...style }
}

export function uniqueCategoryLegend(objects) {
  const seen = new Map()
  for (const o of objects || []) {
    const v = categoryVisual(o)
    const prev = seen.get(v.code)
    const n = Number(o?.count) || 1
    if (prev) {
      prev.count += 1
      prev.instances += n
    } else {
      seen.set(v.code, { ...v, count: 1, instances: n })
    }
  }
  return [...seen.values()]
}