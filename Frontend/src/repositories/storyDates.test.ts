import { afterEach, expect, it, vi } from "vitest"
import { createMemoryRepository } from "./memory"
import { createInvokeRepository } from "./invoke"
import { invoke } from "@tauri-apps/api/core"

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function preview() {
  const data = new Map<string, string>()
  vi.stubGlobal("window", { addEventListener: vi.fn() })
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key),
    setItem: (key: string, value: string) => data.set(key, value),
  })
  return createMemoryRepository()
}

it("预览仓库：生辰和两个独立故事日期持久化，拒绝无效日期，清空时保留纪年", async () => {
  const repo = preview()
  const { id } = await repo.projectCreate("书", "")
  const person = await repo.characterCreate(id, "甲", "1990")
  const chapter = await repo.chapterCreate(id, "章", "2020-03-01")
  const scene = await repo.sceneCreate(id, chapter.id, "场", "2001")
  await repo.sceneUpdate(id, { ...scene, storyTime: "永宁三年" })
  await expect(repo.characterUpdate(id, { ...person, birthDate: "1990-02-29" })).rejects.toMatchObject({ reason: "INVALID_DATE" })
  const reopened = createMemoryRepository()
  expect((await reopened.characterList(id))[0].birthDate).toBe("1990")
  expect((await reopened.chapterList(id))[0].storyDate).toBe("2020-03-01")
  const [saved] = await reopened.sceneList(id, chapter.id)
  expect(saved.storyDate).toBe("2001")
  expect(await reopened.sceneUpdate(id, { ...saved, storyDate: null })).toMatchObject({ storyDate: null, storyTime: "永宁三年" })
})

it("桌面仓库：创建使用驼峰参数，显式清空传空串，未传则保留", async () => {
  const memory = preview()
  const { id } = await memory.projectCreate("书", "")
  const person = await memory.characterCreate(id, "甲")
  const chapter = await memory.chapterCreate(id, "章")
  const scene = await memory.sceneCreate(id, chapter.id, "场")
  const desktop = createInvokeRepository()
  vi.mocked(invoke).mockResolvedValue({ ok: true })
  await desktop.characterCreate(id, "甲", "1990")
  await desktop.chapterCreate(id, "章", "2020")
  await desktop.sceneCreate(id, chapter.id, "场", "1999")
  await desktop.characterUpdate(id, { ...person, birthDate: null })
  await desktop.chapterUpdate(id, { ...chapter, storyDate: undefined })
  await desktop.sceneUpdate(id, { ...scene, storyTime: "永宁三年", storyDate: null })
  expect(invoke).toHaveBeenCalledWith("character_create", expect.objectContaining({ birthDate: "1990" }))
  expect(invoke).toHaveBeenCalledWith("chapter_create", expect.objectContaining({ storyDate: "2020" }))
  expect(invoke).toHaveBeenCalledWith("scene_create", expect.objectContaining({ storyDate: "1999" }))
  expect(invoke).toHaveBeenCalledWith("character_update", expect.objectContaining({ birthDate: "" }))
  expect(invoke).toHaveBeenCalledWith("chapter_update", expect.objectContaining({ storyDate: undefined }))
  expect(invoke).toHaveBeenCalledWith("scene_update", expect.objectContaining({ storyTime: "永宁三年", storyDate: "" }))
})
