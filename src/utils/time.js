// 后端返回 UTC ISO 时间（无时区后缀，如 2026-12-07T06:52:16）：
// 无 Z / 偏移标记则按 UTC 解析，再转本地时区格式化显示（YYYY-MM-DD HH:mm:ss）
export function fmtTime(s) {
  if (!s) return '—'
  const iso = /[Zz]$|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s}Z`
  const d = new Date(iso)
  if (isNaN(d)) return s
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
