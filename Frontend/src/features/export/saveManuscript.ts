import { invoke, isTauri } from "@tauri-apps/api/core"
import { ApiError } from "../../repositories/errors"
import { formats, type ManuscriptFile } from "./manuscript"

export async function saveManuscript({ projectId, title, format, bytes }: ManuscriptFile) {
  if (isTauri()) {
    // 使用原始二进制 IPC，长篇书稿无需展开成 JSON 数字数组。
    try {
      return await invoke<boolean>("manuscript_export", bytes, {
        headers: { "x-project-id": projectId, "x-manuscript-format": format },
      })
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && "message" in error
        && typeof error.code === "string" && typeof error.message === "string") {
        throw new ApiError(error.code, error.message)
      }
      throw error
    }
  }

  const link = document.createElement("a")
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim()
  link.download = `书稿-${Array.from(name).slice(0, 55).join("")}.${format}`
  link.href = URL.createObjectURL(new Blob([bytes], { type: formats[format].mime }))
  try {
    document.body.append(link)
    link.click()
    return true
  } finally {
    link.remove()
    // 浏览器可能在 click 返回后才开始读取 Blob。
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  }
}
