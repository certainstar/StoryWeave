/** 公历日期仅用于故事内部计算，不读取系统时钟，也不解析自由纪年。 */
export function isStoryDate(text: string): boolean {
  if (!/^\d{4}(?:-\d{2}-\d{2})?$/.test(text) || text.startsWith("0000")) return false
  if (text.length === 4) return true
  const [year, month, day] = text.split("-").map(Number)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day >= 1 && day <= days[month - 1]
}

type DateValue = string | null | undefined
export type StoryAge =
  | { kind: "unknown" }
  | { kind: "beforeBirth" }
  | { kind: "exact"; years: number }
  | { kind: "range"; min: number; max: number }

function fullYears(birth: string, story: string) {
  const years = Number(story.slice(0, 4)) - Number(birth.slice(0, 4))
  return years - (story.slice(5) < birth.slice(5) ? 1 : 0)
}

export function storyAge(birth: DateValue, story: DateValue): StoryAge {
  if (!birth || !story || !isStoryDate(birth) || !isStoryDate(story)) return { kind: "unknown" }
  // 仅给出年份时，分别计算最早、最晚可能日期，不默认生日已过。
  const earliest = (s: string) => s.length === 4 ? `${s}-01-01` : s
  const latest = (s: string) => s.length === 4 ? `${s}-12-31` : s
  const max = fullYears(earliest(birth), latest(story))
  if (max < 0) return { kind: "beforeBirth" }
  if (birth.length === 10 && story.length === 10) return { kind: "exact", years: max }
  return { kind: "range", min: Math.max(0, fullYears(latest(birth), earliest(story))), max }
}

export function ageLabel(age: StoryAge): string {
  switch (age.kind) {
    case "unknown": return "年龄未知"
    case "beforeBirth": return "尚未出生（故事日期早于生辰）"
    case "exact": return `${age.years} 周岁`
    case "range": return `约 ${age.min === age.max ? age.min : `${age.min}–${age.max}`} 周岁（按年份估算）`
  }
}
