import { describe, expect, it, vi } from "vitest"
import { browserShelf, findCommand, importPluginExample } from "./host"
import { TEXT_BYTES, validateInput, validateManifest, validateResult } from "./manifest"
import { runPipeline } from "./pipeline"
import official from "./official.json"

const manifest = {
  apiVersion: 1, id: "local.test", name: "测试插件", version: "1.0.0", kind: "pipeline",
  commands: [{ id: "tidy", title: "清理", scopes: ["selection"], steps: [{ module: "trim-line-ends" }] }],
}

function fixture() {
  let raw: string | null = null
  const storage = { getItem: () => raw, setItem: vi.fn((_: string, next: string) => { raw = next }) }
  const shelf = browserShelf(storage)
  const get = () => shelf.list().find(row => row.manifest.id === manifest.id)!
  return { shelf, storage, get }
}

describe("本地插件", () => {
  it("可直接导入随包 JSON 示例，重复导入不覆盖现有副本", async () => {
    const { shelf, storage } = fixture()
    vi.stubGlobal("localStorage", storage)
    try {
      const id = "example.clean-spacing"
      const find = (rows = shelf.list()) => rows.find(row => row.manifest.id === id)!
      const installed = find(await importPluginExample(id))
      expect(installed).toMatchObject({ official: false, enabled: false })
      shelf.import("manifest.json", JSON.stringify({ ...installed.manifest, name: "我的清理步骤" }))
      shelf.enable(id, true)
      const saved = find()
      expect(find(await importPluginExample(id))).toEqual(saved)
      await expect(importPluginExample("example.paragraph-prefix")).rejects.toThrow("只能在桌面版导入")
    } finally { vi.unstubAllGlobals() }
  })

  it("导入不启用，重载保留启停，旧预览在停用、重启用、重装或卸载后不能应用", () => {
    const { shelf, storage, get } = fixture()
    shelf.import("manifest.json", JSON.stringify(manifest))
    expect(get().enabled).toBe(false)
    shelf.enable(manifest.id, true)
    const req = { id: manifest.id, commandId: "tidy", scope: "selection" as const, revision: get().revision }
    expect(findCommand(browserShelf(storage).list(), req).command.title).toBe("清理")
    expect(() => findCommand(shelf.list(), { ...req, scope: "chapter" })).toThrow()
    shelf.enable(manifest.id, false)
    expect(() => findCommand(shelf.list(), req)).toThrow()
    shelf.enable(manifest.id, true)
    expect(() => findCommand(shelf.list(), req)).toThrow()
    shelf.import("manifest.json", JSON.stringify({ ...manifest, version: "1.1.0" }))
    expect(get()).toMatchObject({ enabled: false, manifest: { version: "1.1.0" } })
    shelf.remove(manifest.id)
    expect(get()).toBeUndefined()
    expect(() => shelf.remove(official[0].id)).toThrow()
  })

  it("拒绝无效或保留清单，存储失败保留旧版，浏览器不安装 JavaScript", () => {
    const { shelf, storage, get } = fixture()
    shelf.import("manifest.json", JSON.stringify(manifest))
    const saved = get()
    for (const invalid of [
      { ...manifest, apiVersion: 2 }, { ...manifest, id: official[0].id },
      { ...manifest, version: "latest" }, { ...manifest, foo: true },
      { ...manifest, commands: [...manifest.commands, ...manifest.commands] },
      { ...manifest, commands: [{ ...manifest.commands[0], scopes: ["project"] }] },
      { ...manifest, commands: [{ ...manifest.commands[0], steps: [{ module: "read-file" }] }] },
    ]) expect(() => shelf.import("manifest.json", JSON.stringify(invalid))).toThrow()
    const script = { ...manifest, kind: "javascript", commands: [{ id: "tidy", title: "清理", scopes: ["selection"] }] }
    expect(() => shelf.import("manifest.json", JSON.stringify(script))).toThrow("仅桌面端")
    storage.setItem.mockImplementationOnce(() => { throw new Error("写入失败") })
    expect(() => shelf.import("manifest.json", JSON.stringify({ ...manifest, version: "2.0.0" }))).toThrow()
    expect(get()).toEqual(saved)
  })

  it("官方插件支持主题无关的纯文本结果，词频报告不修改正文", () => {
    const [tidy, punctuation, frequency] = official.map(data => validateManifest(data, true).commands[0])
    expect(runPipeline(tidy, "长夜 🌙  \n　 \n\n静  ", "").text).toBe("长夜 🌙\n\n静")
    const text = "你,我;他?\n```js\n甲,乙!\n```\n逛 https://例.cn/甲,乙\n小数 1.25，千位 1,000"
    expect(runPipeline(punctuation, text, "").text).toBe(text.replace("你,我;他?", "你，我；他？"))
    expect(runPipeline(frequency, "北境🌙 北境🌙 北境", "北境🌙")).toMatchObject({ kind: "report", text: expect.stringContaining("2 次") })
    expect(() => runPipeline(frequency, "正文", " ")).toThrow()
  })

  it("拒绝空正文、超长内容和异常输出", () => {
    expect(() => validateInput("", "")).toThrow()
    expect(() => validateInput("🌙".repeat(TEXT_BYTES / 4 + 1), "")).toThrow("512 KiB")
    expect(() => validateResult({ kind: "replace", text: 10 })).toThrow()
    expect(() => validateResult({ kind: "replace", text: "", html: "<b>" })).toThrow()
  })
})
