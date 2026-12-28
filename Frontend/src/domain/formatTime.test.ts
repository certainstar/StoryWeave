import { expect, it } from "vitest"
import { formatLocalDateTime, formatSnapshotDisplay, parseSnapshotAt } from "./formatTime"

it("迁移前备份与普通快照都显示本地时间，副标题不暴露文件名或重复日期", () => {
  const iso = "2026-12-28T08:54:34Z"
  const now = new Date("2027-02-01T00:00:00Z")
  const display = formatSnapshotDisplay("20261228T085434Z-pre-v5-01MAXXQKAX3CMKQQNW6G1GYN21", now)
  expect(display.primary).toBe(formatLocalDateTime(new Date(iso)))
  expect(display.datetime).toBe("2026-12-28T08:54:34.000Z")
  expect(display.secondary).toBe("升级至 v5 前")
  expect(formatSnapshotDisplay(iso, now).secondary).toBe("项目快照")
  expect(formatSnapshotDisplay("20261228T085434Z", now).primary).toBe(display.primary)
})

it("同秒快照可以区分，恢复前记录兼容旧格式", () => {
  const now = new Date("2026-12-28T08:56:34Z")
  expect(formatSnapshotDisplay("20261228T085434Z-s000001", now).secondary).toBe("项目快照 · 同秒第 2 份 · 2 分钟前")
  expect(formatSnapshotDisplay("before-20261228T085434Z", now).secondary).toBe("恢复前备份 · 2 分钟前")
  expect(parseSnapshotAt("bad-name")).toBeNull()
})
