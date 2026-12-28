import { afterEach, describe, expect, it, vi } from "vitest"
import { guideLayout, guideSteps, withoutTour } from "./guide"

describe("工作台引导", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it("首次记录不按项目区分，重载后仍能识别", async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => storage.set(key, value),
    })
    const guide = await import("./guide")
    expect(guide.hasSeenGuide()).toBe(false)
    guide.markGuideSeen()
    vi.resetModules()
    expect((await import("./guide")).hasSeenGuide()).toBe(true)
  })

  it("本地存储不可用时，当前会话不会反复弹出", async () => {
    vi.stubGlobal("localStorage", undefined)
    const guide = await import("./guide")
    expect(guide.hasSeenGuide()).toBe(false)
    guide.markGuideSeen()
    expect(guide.hasSeenGuide()).toBe(true)
  })

  it("重播只移除 tour，保留其他查询参数且不修改路由对象", () => {
    const query = Object.freeze({ tour: "1", filter: ["甲", "乙"], flag: null })
    expect(withoutTour(query)).toEqual({ filter: ["甲", "乙"], flag: null })
    expect(query.tour).toBe("1")
  })

  it("章节页优先高亮导出按钮，其他页面仅借用章节入口", () => {
    const all = guideSteps(true, () => true)
    expect(all.map(step => step.id)).toEqual(["nav", "create", "chapters", "inspector", "search", "export", "settings"])
    expect(all.find(step => step.id === "export")?.target).toBe("export")
    const overview = guideSteps(true, key => key !== "export")
    expect(overview.find(step => step.id === "export")?.target).toBe("chapters")
  })

  it("跳过未启用、隐藏或缺失的目标", () => {
    expect(guideSteps(false, key => key !== "create").map(step => step.id))
      .toEqual(["nav", "inspector", "search", "settings"])
    expect(guideSteps(true, key => key === "nav" || key === "settings").map(step => step.id))
      .toEqual(["nav", "settings"])
    expect(guideSteps(true, () => false)).toEqual([])
  })
})

describe("引导定位", () => {
  it("缩放后按可视视口偏移限制边缘卡片，箭头指向按钮", () => {
    const bounds = { left: 208, top: 108, right: 572, bottom: 732 }
    const { card, spot, side, arrow } = guideLayout({ left: 526, top: 116, right: 566, bottom: 156 }, bounds, 210)
    expect(side).toBe("bottom")
    expect(card.left + card.width).toBe(bounds.right)
    expect(card.left + arrow).toBe(546)
    expect(card.top).toBeGreaterThan(spot.top + spot.height)
  })

  it("窄屏侧栏不被说明遮住，底部新建按钮向上展开", () => {
    const bounds = { left: 8, top: 8, right: 312, bottom: 632 }
    const nav = guideLayout({ left: 0, right: 56, top: 58, bottom: 640 }, bounds, 230)
    expect(nav.side).toBe("right")
    expect(nav.card.left).toBeGreaterThan(nav.spot.left + nav.spot.width)
    expect(nav.card.left + nav.card.width).toBeLessThanOrEqual(bounds.right)
    const dock = guideLayout({ left: 258, right: 304, top: 578, bottom: 624 }, bounds, 220)
    expect(dock.side).toBe("top")
    expect(dock.card.top + 220).toBeLessThan(dock.spot.top)
  })

  it("矮窗口限制面板高度并保留两侧边距", () => {
    const bounds = { left: 8, top: 8, right: 592, bottom: 192 }
    const { card, side } = guideLayout({ left: 520, right: 560, top: 70, bottom: 110 }, bounds, 270)
    expect(side).toBe("left")
    expect(card.left).toBeGreaterThanOrEqual(bounds.left)
    expect(card.top + card.maxHeight).toBeLessThanOrEqual(bounds.bottom)
  })

  it("平移放大后目标离屏，隐藏箭头并在可视区内保留引导", () => {
    const bounds = { left: 380, top: 200, right: 700, bottom: 450 }
    const { card, side } = guideLayout({ left: 0, top: 0, right: 50, bottom: 60 }, bounds, 200)
    expect(side).toBeUndefined()
    expect(card).toEqual({ left: 380, top: 225, width: 320, maxHeight: 250 })
  })
})
