import { expect, it } from "vitest"
import type { StoryThread, WorldEntry } from "../../domain/studio"
import { newMap } from "../maps/model"
import { backlinks } from "./backlinks"
import { commitTitle, worldCatalog, worldCategories } from "./studioCatalog"

const world: WorldEntry = {
  id: "w", title: "雾港", category: "地理", body: "旧称 Port A", characterIds: ["p"], chapterIds: ["c"],
}

it("空白草稿不入库，补上标题后保留先录入的正文和关联，改名不会重复插入", () => {
  const entries: WorldEntry[] = []
  const draft = { ...world, id: "", title: "" }
  expect(commitTitle(entries, draft, "　 ")).toBe(false)
  expect(entries).toEqual([])
  expect(draft.id).toBe("")
  expect(commitTitle(entries, draft, " 港口 ")).toBe(true)
  const id = draft.id
  expect(id).toBeTruthy()
  expect(commitTitle(entries, draft, "雾港")).toBe(true)
  expect(commitTitle(entries, draft, "")).toBe(false)
  expect(entries).toEqual([{ ...world, id }])
})

it("内置及自定义分类去重，并可组合检索分类、标题与正文", () => {
  const entries = [world, { ...world, id: "f", category: "节庆" }, { ...world, id: "g", category: "节庆" }]
  expect(worldCategories(entries)).toEqual(["世界背景", "地理", "势力", "历史", "规则", "物品", "节庆"])
  expect(worldCatalog(entries, "  porT a ", "地理")[0].rows.map(row => row.id)).toEqual(["w"])
  expect(worldCatalog(entries, "节庆", "")[0].rows.map(row => row.id)).toEqual(["f", "g"])
  expect(worldCatalog(entries, "雾", "")).toHaveLength(2)
  expect(worldCatalog(entries, "节庆", "地理")).toEqual([])
})

it("按引用类型查找世界、伏笔和地图，保留具体标记，同一伏笔同章只列一次", () => {
  const map = newMap()
  map.title = "群岛"
  map.layers[0].visible = false
  const place = { id: "a", label: "灯塔", type: "place", points: [], worldId: world.id, chapterId: "c" }
  map.layers[0].features = [place, { ...place, id: "b", label: "港湾", worldId: "other" }]
  const thread: StoryThread = {
    id: "t", title: "熄灭的灯", notes: "", steps: [
      { id: "s", chapterId: "c", stage: "plant", note: "" },
      { id: "u", chapterId: "c", stage: "develop", note: "" },
      { id: "v", chapterId: "other", stage: "resolve", note: "" },
    ],
  }
  const source = { worlds: [world], threads: [thread], maps: [map] }
  expect(backlinks(source, "character", "p").flatMap(group => group.items)).toEqual([
    { kind: "world", id: "w", label: "地理 · 雾港" },
  ])
  expect(backlinks(source, "chapter", "c").flatMap(group => group.items)).toEqual([
    { kind: "world", id: "w", label: "地理 · 雾港" },
    { kind: "thread", id: "t", label: "熄灭的灯 · 埋设、推进" },
    { kind: "map", id: map.id, featureId: "a", label: "群岛 · 灯塔" },
    { kind: "map", id: map.id, featureId: "b", label: "群岛 · 港湾" },
  ])
  expect(backlinks(source, "world", "w").flatMap(group => group.items)).toEqual([
    { kind: "map", id: map.id, featureId: "a", label: "群岛 · 灯塔" },
  ])
  expect(backlinks(source, "character", "c")).toEqual([])
  expect(backlinks(source, "world", "")).toEqual([])
})
