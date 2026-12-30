// 只提取时间用于显示，恢复时仍须传回带升级标识或同秒序号的完整 ID。
const compact = /^(?:before-)?(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z(?:-pre-v\d+-[a-z0-9]+|-s\d+)?$/i

export function parseSnapshotAt(raw: string): Date | null {
  const text = raw.trim()
  const iso = text.replace(compact, "$1-$2-$3T$4:$5:$6Z")
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(iso)) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

export function formatLocalDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function formatRelativeZh(date: Date, now = new Date()): string {
  const sec = Math.round((now.getTime() - date.getTime()) / 1000)
  if (sec < 60) return "刚刚"
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min} 分钟前`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr} 小时前`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day} 天前`
  return formatLocalDateTime(date)
}

export function savedTime(raw: string | null) {
  const date = raw && parseSnapshotAt(raw)
  return date ? formatLocalDateTime(date) : "未记录"
}

/** 在对比和恢复回执里也保留同秒序号，不能仅用秒级时间区分版本。 */
export function snapshotReference(raw: string) {
  return `${formatSnapshotDisplay(raw).primary} · ${snapshotLabel(raw)}`
}

function snapshotLabel(raw: string) {
  const upgrade = /-pre-v(\d+)-/i.exec(raw)
  const sequence = /-s(\d+)$/i.exec(raw)
  const kind = upgrade ? `升级至 v${upgrade[1]} 前` : raw.startsWith("before-") ? "恢复前备份" : "项目快照"
  return sequence ? `${kind} · 同秒第 ${Number(sequence[1]) + 1} 份` : kind
}

export function formatSnapshotDisplay(raw: string, now = new Date()) {
  const date = parseSnapshotAt(raw)
  const primary = date ? formatLocalDateTime(date) : "时间未知"
  const relative = date && date <= now ? formatRelativeZh(date, now) : ""
  return {
    primary,
    datetime: date?.toISOString(),
    secondary: [snapshotLabel(raw), relative !== primary && relative].filter(Boolean).join(" · "),
  }
}