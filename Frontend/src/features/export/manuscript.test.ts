import { invoke } from "@tauri-apps/api/core"
import JSZip from "jszip"
import { describe, expect, it, vi } from "vitest"
import { encodeManuscript, exportManuscript, orderedChapters, type ManuscriptFile } from "./manuscript"
import { saveManuscript } from "./saveManuscript"

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: vi.fn() }))

function workspace() {
  return {
    project: { id: "project", name: "远山 & 星海", description: "私密设定" },
    chapters: [
      { id: "c", sortOrder: 103, title: "归来", content: "　　星辰 🌙\r\n\r\n山<海 & 月\t末", summary: "私密摘要" },
      { id: "b", sortOrder: 2, title: "不选", content: "不应导出", summary: "" },
      { id: "a", sortOrder: 1, title: "相遇", content: " **原文**  \n下一行\n", summary: "私密批注" },
    ],
    flushPending: vi.fn(async () => true),
  }
}

describe("书稿导出", () => {
  it.each(["txt", "md", "docx"] as const)("桌面端原样传输 %s 二进制书稿和项目、格式请求头", async format => {
    const source = workspace()
    const bytes = await encodeManuscript(format, source.project.name, orderedChapters(source.chapters))
    const ipc = vi.mocked(invoke).mockClear().mockResolvedValueOnce(true)
    const file = { projectId: source.project.id, title: source.project.name, format, bytes }
    expect(await saveManuscript(file)).toBe(true)
    expect(ipc).toHaveBeenCalledTimes(1)
    const [command, body, options] = ipc.mock.calls[0]
    expect(command).toBe("manuscript_export")
    expect(body).toBeInstanceOf(ArrayBuffer)
    expect(body).toBe(bytes)
    expect(bytes.byteLength).toBeGreaterThan(0)
    expect(options?.headers).toEqual({ "x-project-id": source.project.id, "x-manuscript-format": format })
  })

  it("按保存后的章序而非点击顺序导出 UTF-8 原文，保留章号且不附加项目资料", async () => {
    const source = workspace()
    source.flushPending.mockImplementation(async () => {
      source.chapters[2].content = "最后修改"
      return true
    })
    const save = vi.fn(async (_file: ManuscriptFile) => true)
    expect(await exportManuscript(source, "txt", new Set(["c", "a"]), save)).toBe(true)
    const file = save.mock.calls[0][0]
    expect(file.projectId).toBe("project")
    expect(new TextDecoder("utf-8", { fatal: true }).decode(file.bytes)).toBe(
      "远山 & 星海\n\n第 1 章 相遇\n\n最后修改\n\n第 103 章 归来\n\n　　星辰 🌙\r\n\r\n山<海 & 月\t末",
    )
    expect(source.chapters.map(chapter => chapter.id)).toEqual(["c", "b", "a"])
  })

  it("Markdown 仅添加标题，不转换正文、换行或段尾空格", async () => {
    const source = workspace()
    const chapters = orderedChapters(source.chapters)
    const bytes = await encodeManuscript("md", "《[远山]》", [chapters[0]])
    expect(new TextDecoder().decode(bytes)).toBe("# 《\\[远山\\]》\n\n## 第 1 章 相遇\n\n **原文**  \n下一行\n")
  })

  it("空章保留标题且标记为空，不因空白而跳过", () => {
    const source = workspace()
    source.chapters[1].content = "\r\n　"
    expect(orderedChapters(source.chapters).map(c => [c.heading, c.empty])).toEqual([
      ["第 1 章 相遇", false], ["第 2 章 不选", true], ["第 103 章 归来", false],
    ])
  })

  it("DOCX 可解包，中文书名与分章标题有样式，保留空行、制表符、特殊字符和分页", async () => {
    const source = workspace()
    const chapters = orderedChapters(source.chapters)
    const data = await encodeManuscript("docx", source.project.name, [chapters[0], chapters[2]])
    const zip = await JSZip.loadAsync(data, { checkCRC32: true })
    expect(await zip.file("[Content_Types].xml")!.async("string")).toContain("wordprocessingml.document.main+xml")
    const xml = await zip.file("word/document.xml")!.async("string")
    const paragraphs = xml.match(/<w:p(?: [^>]*)?>.*?<\/w:p>/gs)!
    expect(paragraphs).toHaveLength(9)
    expect(paragraphs[0]).toContain('w:val="Title"')
    expect(paragraphs[0]).toContain("远山 &amp; 星海")
    expect(paragraphs[1]).toContain('w:val="Heading1"')
    expect(paragraphs[1]).toContain("第 1 章 相遇")
    expect(paragraphs[1]).not.toContain("<w:pageBreakBefore/>")
    expect(paragraphs[5]).toContain("第 103 章 归来")
    expect(paragraphs[5]).toContain("<w:pageBreakBefore/>")
    expect(paragraphs[6]).toContain("　　星辰 🌙")
    expect(paragraphs[8]).toContain("山&lt;海 &amp; 月")
    expect(paragraphs[8]).toContain("<w:tab/>")
    expect(xml).not.toMatch(/不应导出|私密/)
  })

  it("Word 无法表示的字符中止生成，不写入损坏的文件", async () => {
    const source = workspace()
    source.chapters[0].content = "前\u0000后"
    const save = vi.fn()
    await expect(exportManuscript(source, "docx", new Set(["c"]), save)).rejects.toThrow("控制字符")
    expect(save).not.toHaveBeenCalled()
  })

  it("无选择、保存失败、章节缺失或切换项目均不写文件", async () => {
    const source = workspace()
    const save = vi.fn()
    const ids = new Set(["a"])
    expect(await exportManuscript(source, "txt", new Set(), save)).toBe(false)
    expect(source.flushPending).not.toHaveBeenCalled()
    source.flushPending.mockResolvedValueOnce(false)
    await expect(exportManuscript(source, "txt", ids, save)).rejects.toThrow("未能保存")
    await expect(exportManuscript(source, "txt", new Set(["a", "missing"]), save)).rejects.toThrow("重新选择")
    source.flushPending.mockImplementationOnce(async () => {
      source.project = { ...source.project, id: "another" }
      return true
    })
    expect(await exportManuscript(source, "txt", ids, save)).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it("文件对话框取消或保存异常保留当前章选择，允许重试", async () => {
    const source = workspace()
    const ids = new Set(["a"])
    const save = vi.fn(async () => true).mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("同名文件"))
    expect(await exportManuscript(source, "txt", ids, save)).toBe(false)
    await expect(exportManuscript(source, "txt", ids, save)).rejects.toThrow("同名文件")
    expect(await exportManuscript(source, "txt", ids, save)).toBe(true)
    expect([...ids]).toEqual(["a"])
  })
})
