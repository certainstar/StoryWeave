import type { LocationQuery } from "vue-router"

const storageKey = "storyweave.workspace-guide"
let seenInSession = false

// 引导属于这台设备，不随项目包迁移；禁用本地存储时也只播放一次。
export function hasSeenGuide() {
  if (seenInSession) return true
  try {
    return localStorage.getItem(storageKey) === "1"
  } catch {
    return false
  }
}

export function markGuideSeen() {
  seenInSession = true
  try {
    localStorage.setItem(storageKey, "1")
  } catch { /* 本次会话已记录 */ }
}

export function withoutTour(query: LocationQuery) {
  const { tour, ...rest } = query
  return rest
}

export type GuideTarget = "nav" | "create" | "chapters" | "inspector" | "search" | "export" | "settings"
export type GuideStep = { id: GuideTarget; target: GuideTarget; title: string; text: string }

export function guideSteps(chapters: boolean, available: (target: GuideTarget) => boolean) {
  const steps: GuideStep[] = []
  function add(id: GuideTarget, title: string, text: string, target = id) {
    if (available(target)) steps.push({ id, target, title, text })
  }
  add("nav", "从概览开始", "左侧列出这本书已启用的板块。切换板块，或回到概览查看创作进度。")
  add("create", "随时记下灵感", "点「新建」选择要添加的内容。按钮挡住文字时，可以把它拖到别处。")
  if (chapters) {
    add("chapters", "打开章节，接着写", "进入「章节」，点选一章就能编辑正文。写作时，工作台会自动保存。")
  }
  add("inspector", "展开详情", "选中一项内容后，点这里查看或补充它的资料。再点一次就能收起右栏。")
  add("search", "找回一段线索", "输入关键词，在这本书已启用的板块里搜索。点选结果，跳到对应内容。")
  if (chapters) {
    // 仅解释入口，不切换页面或触发导出、保存。
    add("export", "导出书稿", "在章节页点「导出书稿」，可将整书或选中的章节保存为 TXT、Markdown 或 Word。备份全部资料请用完整项目包。",
      available("export") ? "export" : "chapters")
  }
  add("settings", "调整这本书的板块", "在设置中选择「项目板块」。关闭板块只会隐藏入口，内容仍会保留。需要时也可在设置中重播引导。")
  return steps
}

type Bounds = Pick<DOMRect, "top" | "bottom" | "left" | "right">
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

/** 使用浮层共用的可视视口坐标；窄屏先给导航留出侧边，矮屏让正文内部滚动。 */
export function guideLayout(rect: Bounds, bounds: Bounds, cardHeight: number) {
  const pad = 5
  const gap = 16
  const left = Math.max(bounds.left - 8, rect.left - pad)
  const top = Math.max(bounds.top - 8, rect.top - pad)
  const right = Math.min(bounds.right + 8, rect.right + pad)
  const bottom = Math.min(bounds.bottom + 8, rect.bottom + pad)
  const spot = { left, top, width: right - left, height: bottom - top }
  const cx = (left + right) / 2
  const cy = (top + bottom) / 2
  const room = {
    left: left - bounds.left - gap,
    right: bounds.right - right - gap,
    top: top - bounds.top - gap,
    bottom: bounds.bottom - bottom - gap,
  }
  const horizontal = room.right >= room.left ? "right" : "left"
  const vertical = room.bottom >= room.top ? "bottom" : "top"
  const beside = room[vertical] < 224 && room[horizontal] >= 188
  // 捏合缩放后目标可能完全离开可视区，不能让面板或跳过按钮跟着消失。
  if (spot.width <= 0 || spot.height <= 0 || (!beside && room[vertical] < 146)) {
    const width = Math.min(344, bounds.right - bounds.left)
    const maxHeight = bounds.bottom - bounds.top
    const x = (bounds.left + bounds.right - width) / 2
    const y = (bounds.top + bounds.bottom - Math.min(cardHeight, maxHeight)) / 2
    return { spot, card: { left: x, top: y, width, maxHeight }, side: undefined, arrow: 0 }
  }
  const side = beside ? horizontal : vertical
  const width = Math.min(344, beside ? room[horizontal] : bounds.right - bounds.left)
  const maxHeight = beside ? bounds.bottom - bounds.top : room[vertical]
  const height = Math.min(cardHeight, maxHeight)
  const x = beside
    ? side === "right" ? right + gap : left - gap - width
    : clamp(cx - width / 2, bounds.left, bounds.right - width)
  const y = beside
    ? clamp(cy - height / 2, bounds.top, bounds.bottom - height)
    : side === "bottom" ? bottom + gap : top - gap - height
  const arrow = beside ? clamp(cy - y, 20, height - 20) : clamp(cx - x, 20, width - 20)
  return { spot, card: { left: x, top: y, width, maxHeight }, side, arrow }
}
