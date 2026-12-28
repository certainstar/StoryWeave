import { describe, expect, it } from "vitest"
import { addArcEvent, arcDropIndex, arcEventCandidates, moveArcEvent, toggleId } from "./inspectorForm"

const events = [
  { id: "a", title: "启程", storyTime: "2001" },
  { id: "b", title: "启程", storyTime: "2007" },
  { id: "c", title: "抵达 Station", storyTime: null },
]

describe("故事线待加入事件", () => {
  it("同名保留时间，按 ID 加入且只排除本线已有项", () => {
    const matches = arcEventCandidates(events, [], " 启程 ")
    expect(matches.map(item => item.storyTime)).toEqual(["2001", "2007"])
    const ids = addArcEvent(["c"], matches[1].id)
    expect(ids).toEqual(["c", "b"])
    expect(arcEventCandidates(events, ids, "启")).toEqual([events[0]])
    expect(arcEventCandidates(events, [], "  ")).toEqual(events)
  })

  it("标题忽略大小写，时间和 ID 不参与匹配", () => {
    expect(arcEventCandidates(events, [], "STAT")).toEqual([events[2]])
    expect(arcEventCandidates(events, [], "2007")).toEqual([])
    expect(arcEventCandidates(events, [], "b")).toEqual([])
    expect(arcEventCandidates(events, ["a", "b", "c"], "")).toEqual([])
  })

  it("重复或空 ID 不提交；移出只改变关系，事件重新成为候选", () => {
    const ids = ["b", "a"]
    expect(addArcEvent(ids, "b")).toBe(ids)
    expect(addArcEvent(ids, "")).toBe(ids)
    const removed = toggleId(ids, "b", false)
    expect(removed).toEqual(["a"])
    expect(arcEventCandidates(events, removed, "启程")).toEqual([events[1]])
    expect(ids).toEqual(["b", "a"])
  })
})

describe("故事线事件排序", () => {
  it("按 ID 移动，不改原顺序；边界、无效和原位操作不提交", () => {
    const ids = ["a", "b", "c"]
    expect(moveArcEvent(ids, "b", 0)).toEqual(["b", "a", "c"])
    expect(moveArcEvent(ids, "b", 2)).toEqual(["a", "c", "b"])
    expect(moveArcEvent(ids, "a", -1)).toBe(ids)
    expect(moveArcEvent(ids, "c", 3)).toBe(ids)
    expect(moveArcEvent(ids, "missing", 1)).toBe(ids)
    expect(moveArcEvent(ids, "b", 1)).toBe(ids)
    expect(ids).toEqual(["a", "b", "c"])
  })

  it.each([
    [0, 2, -8, 1], [0, 2, 8, 2], [2, 0, -8, 0], [2, 0, 8, 1],
    [0, 1, -0.5, 1], [2, 1, 0.5, 1],
    [0, 1, -8, -1], [2, 1, 8, -1], [0, 0, 0, -1], [1, -1, 0, -1],
  ])("从 %i 拖到行 %i 的中心偏移 %i，对应目标 %i", (from, over, offset, expected) => {
    expect(arcDropIndex(from, over, offset)).toBe(expected)
  })
})
