import type { Chapter } from "../../domain/types"
import { ApiError } from "../../repositories/errors"

export const formats = {
  txt: { label: "TXT", mime: "text/plain;charset=utf-8" },
  md: { label: "Markdown", mime: "text/markdown;charset=utf-8" },
  docx: { label: "Word", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
}
export type Format = keyof typeof formats
type SourceChapter = Pick<Chapter, "id" | "sortOrder" | "title" | "content">
type Source = {
  project: { id: string; name: string } | null
  chapters: SourceChapter[]
  flushPending(): Promise<boolean>
}

export function orderedChapters(chapters: readonly SourceChapter[]) {
  // 在过滤前取原章号。只投影书稿需要的字段，不把摘要、人物关联等传给格式化器。
  return [...chapters].sort((a, b) => a.sortOrder - b.sortOrder).map(({ id, sortOrder, title, content }) => ({
    id,
    heading: `第 ${sortOrder} 章 ${title.trim() || "未命名章节"}`,
    content,
    empty: !content.trim(),
  }))
}

type Section = ReturnType<typeof orderedChapters>[number]

function markdownHeading(value: string) {
  return value.replace(/[\\`*_[\]<>#~]/g, "\\$&")
}

async function word(title: string, chapters: Section[]) {
  const { Document, HeadingLevel, Packer, Paragraph, Tab, TextRun } = await import("docx")
  function text(value: string) {
    // XML 1.0 无法表示这些字符。不要静默丢字，也不要生成打不开的文件。
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(value)) {
      throw new ApiError("EXPORT_ERROR", "书稿含有 Word 不支持的控制字符，请清理后重试或导出为 TXT。")
    }
    return new TextRun({
      children: value.split(/(\t)/).map(part => part === "\t" ? new Tab() : part),
    })
  }
  const children = [new Paragraph({ heading: HeadingLevel.TITLE, children: [text(title)] })]
  chapters.forEach(({ heading, content }, index) => {
    children.push(new Paragraph({
      heading: HeadingLevel.HEADING_1,
      pageBreakBefore: index > 0,
      children: [text(heading)],
    }))
    for (const line of content.split(/\r\n?|\n/)) {
      children.push(new Paragraph({ children: [text(line)] }))
    }
  })
  return Packer.toArrayBuffer(new Document({
    creator: "墨织",
    styles: {
      default: {
        document: {
          run: { font: { eastAsia: "宋体" }, size: 24, language: { eastAsia: "zh-CN" } },
          paragraph: { spacing: { line: 360, after: 0 } },
        },
      },
    },
    sections: [{ children }],
  }))
}

export async function encodeManuscript(format: Format, title: string, chapters: Section[]): Promise<ArrayBuffer> {
  if (format === "docx") return word(title, chapters)
  const markdown = format === "md"
  const blocks = [markdown ? `# ${markdownHeading(title)}` : title]
  for (const { heading, content } of chapters) {
    blocks.push(markdown ? `## ${markdownHeading(heading)}` : heading, content)
  }
  return new TextEncoder().encode(blocks.join("\n\n")).buffer
}

export interface ManuscriptFile {
  projectId: string
  title: string
  format: Format
  bytes: ArrayBuffer
}

export async function exportManuscript(
  source: Source,
  format: Format,
  ids: ReadonlySet<string>,
  save: (file: ManuscriptFile) => Promise<boolean>,
) {
  const project = source.project
  if (!project || !ids.size) return false
  const projectId = project.id
  const stillOpen = () => source.project === project && project.id === projectId
  if (!await source.flushPending()) {
    throw new ApiError("EXPORT_ERROR", "未能保存全部改动，已停止导出。请先保存后重试。")
  }
  if (!stillOpen()) return false
  const chapters = orderedChapters(source.chapters).filter(chapter => ids.has(chapter.id))
  if (chapters.length !== ids.size) {
    throw new ApiError("EXPORT_ERROR", "所选章节已变化，请重新选择。")
  }
  const title = project.name
  const bytes = await encodeManuscript(format, title, chapters)
  // 加载 Word 模块、打包期间也可能切换工作台或恢复快照。
  if (!stillOpen()) return false
  return save({ projectId, title, format, bytes })
}
