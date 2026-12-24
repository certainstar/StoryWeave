import { describe, expect, it } from "vitest"
import { isStoryDate, storyAge } from "./storyDate"

describe("公历故事日期", () => {
  it.each(["0001", "0099-12-31", "2000-02-29", "2024"])("接受 %s", value => {
    expect(isStoryDate(value)).toBe(true)
  })
  it.each(["", "0000", "1900-02-29", "2024-04-31", "2024-00-01", "2024-1-01", "2024-02", "永宁三年"])("拒绝 %s", value => {
    expect(isStoryDate(value)).toBe(false)
  })
  it("按生日计算周岁，闰日生日在非闰年的三月一日满周岁", () => {
    expect(storyAge("1990-05-10", "2020-05-09")).toEqual({ kind: "exact", years: 29 })
    expect(storyAge("1990-05-10", "2020-05-10")).toEqual({ kind: "exact", years: 30 })
    expect(storyAge("2000-02-29", "2001-02-28")).toEqual({ kind: "exact", years: 0 })
    expect(storyAge("2000-02-29", "2001-03-01")).toEqual({ kind: "exact", years: 1 })
  })
  it("任一方仅有年份时按可能区间估算，不出现负年龄", () => {
    for (const [birth, story] of [["1990", "2020"], ["1990-05-10", "2020"], ["1990", "2020-05-10"]]) {
      expect(storyAge(birth, story)).toEqual({ kind: "range", min: 29, max: 30 })
    }
    expect(storyAge("1990", "1990")).toEqual({ kind: "range", min: 0, max: 0 })
    expect(storyAge("1990-01-01", "2020")).toEqual({ kind: "range", min: 30, max: 30 })
  })
  it("不猜测缺失或无效日期，早于生辰单独提示", () => {
    expect(storyAge(undefined, "2020")).toEqual({ kind: "unknown" })
    expect(storyAge("1990", null)).toEqual({ kind: "unknown" })
    expect(storyAge("1990", "二十年后")).toEqual({ kind: "unknown" })
    expect(storyAge("1990", "1989")).toEqual({ kind: "beforeBirth" })
    expect(storyAge("1990-05-10", "1990-05-09")).toEqual({ kind: "beforeBirth" })
  })
})
