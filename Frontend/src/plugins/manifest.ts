export type PluginScope = "selection" | "chapter"
export const scopeLabel: Record<PluginScope, string> = { selection: "当前选区", chapter: "当前章" }
export const moduleIds = ["trim-line-ends", "collapse-blank-lines", "chinese-punctuation", "word-frequency"] as const
type ModuleId = typeof moduleIds[number]
export interface PluginCommand {
  id: string
  title: string
  scopes: PluginScope[]
  prompt?: string
  steps?: { module: ModuleId }[]
}
export interface PluginManifest {
  apiVersion: 1
  id: string
  name: string
  version: string
  description?: string
  kind: "pipeline" | "javascript"
  commands: PluginCommand[]
}
export interface PluginInfo {
  manifest: PluginManifest
  official: boolean
  enabled: boolean
  revision: string
}
export type PluginResult = { kind: "replace" | "report"; text: string }
export interface PluginRequest {
  projectId: string
  chapterId: string
  id: string
  revision: string
  commandId: string
  scope: PluginScope
  text: string
  value: string
}
export const MANIFEST_BYTES = 64 * 1024
export const TEXT_BYTES = 512 * 1024
export const VALUE_BYTES = 1024

const utf8 = new TextEncoder()
export const bytes = (text: string) => utf8.encode(text).byteLength
const idPattern = /^[a-z0-9][a-z0-9._-]{0,79}$/
const versionPattern = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/
const fields = (item: unknown, keys: string): item is Record<string, unknown> =>
  item !== null && typeof item === "object" && !Array.isArray(item) &&
  Object.keys(item).every(key => keys.split(" ").includes(key))
const label = (item: unknown, max: number): item is string =>
  typeof item === "string" && item.trim() !== "" && bytes(item) <= max && !/[\u0000-\u001f\u007f]/.test(item)

/** 浏览器也用相同的 v1 清单，不在 WebView 解析成可执行代码。 */
export function validateManifest(data: unknown, official = false): PluginManifest {
  if (!fields(data, "apiVersion id name version description kind commands") || data.apiVersion !== 1)
    throw new Error("清单字段无效，或不支持此 apiVersion。")
  const { id, name, version, description, kind, commands } = data
  if (typeof id !== "string" || !idPattern.test(id) || (!official && id.startsWith("storyweave.")))
    throw new Error("插件 ID 无效，或使用了官方保留前缀 storyweave.。")
  if (!label(name, 120) || typeof version !== "string" || !versionPattern.test(version) ||
      (description !== undefined && !label(description, 600)) ||
      (kind !== "pipeline" && kind !== "javascript") || !Array.isArray(commands) || !commands.length || commands.length > 16)
    throw new Error("请检查插件名称、版本、类型或命令数量。")
  const ids = new Set<string>()
  for (const command of commands) {
    if (!fields(command, "id title scopes prompt steps") || typeof command.id !== "string" ||
        !idPattern.test(command.id) || ids.has(command.id) || !label(command.title, 120) ||
        (command.prompt !== undefined && !label(command.prompt, 120)) ||
        !Array.isArray(command.scopes) || !command.scopes.length || new Set(command.scopes).size !== command.scopes.length ||
        !command.scopes.every(scope => scope === "selection" || scope === "chapter"))
      throw new Error("命令 ID、名称、参数或正文范围无效。")
    ids.add(command.id)
    const steps = command.steps
    if (kind === "javascript") {
      if (steps !== undefined) throw new Error("JavaScript 命令不能声明内置步骤。")
      continue
    }
    if (!Array.isArray(steps) || steps.length === 0 || steps.length > 16 ||
        !steps.every((step, index) => fields(step, "module") && moduleIds.includes(step.module as ModuleId) &&
          (step.module !== "word-frequency" || (index === steps.length - 1 && command.prompt))))
      throw new Error("步骤无效：词频统计必须放在最后且需要声明输入提示。")
  }
  return data as unknown as PluginManifest
}

export function validateInput(text: string, value: string) {
  if (!text.length) throw new Error("没有可处理的正文。")
  if (bytes(text) > TEXT_BYTES) throw new Error("正文超过 512 KiB，请改用较短的选区。")
  if (bytes(value) > VALUE_BYTES) throw new Error("参数过长，请缩短后重试。")
}

export function validateResult(data: unknown): PluginResult {
  if (!fields(data, "kind text") || (data.kind !== "replace" && data.kind !== "report") ||
      typeof data.text !== "string" || bytes(data.text) > TEXT_BYTES)
    throw new Error("插件返回了无效或过大的结果。")
  return { kind: data.kind, text: data.text }
}
