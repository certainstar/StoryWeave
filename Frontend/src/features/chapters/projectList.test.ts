import { effectScope, ref } from "vue"
import { afterEach, expect, it, vi } from "vitest"
import { navigateList, useCompactList } from "./projectList"

afterEach(() => vi.unstubAllGlobals())

it("目录与名册独立记忆，换书和重新挂载不会串用偏好", () => {
  const values = new Map<string, string>()
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  })
  const project = ref<string>()
  const scope = effectScope()
  scope.run(() => {
    const chapters = useCompactList("chapters", () => project.value)
    const characters = useCompactList("characters", () => project.value)
    chapters.value = true
    expect(values.size).toBe(0)
    project.value = "甲"
    expect(chapters.value).toBe(false)
    chapters.value = true
    expect(characters.value).toBe(false)
    project.value = "乙"
    expect(chapters.value).toBe(false)
    characters.value = true
    project.value = "甲"
    expect([chapters.value, characters.value]).toEqual([true, false])
    expect(useCompactList("characters", () => "乙").value).toBe(true)
    chapters.value = false
    expect(useCompactList("chapters", () => "甲").value).toBe(false)
  })
  scope.stop()
})

it("本地存储被禁用时仍能切换，切书恢复默认卡片", () => {
  vi.stubGlobal("localStorage", undefined)
  const project = ref("甲")
  const scope = effectScope()
  scope.run(() => {
    const compact = useCompactList("characters", () => project.value)
    compact.value = true
    expect(compact.value).toBe(true)
    project.value = "乙"
    expect(compact.value).toBe(false)
  })
  scope.stop()
})

it("目录和筛选名册按可见顺序移动焦点，卡片按列数导航", () => {
  vi.stubGlobal("CSS", { escape: (value: string) => value })
  const row = { focus: vi.fn(), scrollIntoView: vi.fn() }
  const select = vi.fn()
  const querySelector = vi.fn(() => row)
  function move(key: string, columns: number) {
    const event = {
      key, target: { dataset: { id: "b" } }, currentTarget: { querySelector }, preventDefault: vi.fn(),
    } as unknown as KeyboardEvent
    navigateList(event, ["a", "b", "d", "e"], columns, select)
  }
  move("ArrowDown", 1)
  expect(querySelector).toHaveBeenCalledWith('[data-id="d"]')
  move("ArrowDown", 2)
  move("Home", 1)
  move("End", 1)
  move("F10", 1)
  expect(select.mock.calls.flat()).toEqual(["d", "e", "a", "e"])
  expect(row.focus).toHaveBeenCalledTimes(4)
})
