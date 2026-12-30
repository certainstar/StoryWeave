import { isTauri } from "@tauri-apps/api/core"
import { call } from "../repositories/invoke"
import { pluginExamples, type PluginExampleId } from "./examples"
import official from "./official.json"
import { MANIFEST_BYTES, validateInput, validateManifest, validateResult, type PluginInfo, type PluginRequest, type PluginResult } from "./manifest"
import { runPipeline } from "./pipeline"

const KEY = "storyweave.plugins.v1"
const bundled = official.map(item => validateManifest(item, true))
const revision = () => globalThis.crypto.randomUUID()

export function browserShelf(storage: Pick<Storage, "getItem" | "setItem">) {
  function list(): PluginInfo[] {
    const raw = storage.getItem(KEY)
    const saved: PluginInfo[] = raw ? JSON.parse(raw) : []
    if (!Array.isArray(saved)) throw new Error("本地插件清单无法读取。")
    return [
      ...bundled.map(manifest => {
        const row = saved.find(p => p.official && p.manifest.id === manifest.id)
        return { manifest, official: true, enabled: row?.enabled ?? true, revision: `${manifest.version}:${row?.revision ?? "bundled"}` }
      }),
      ...saved.filter(p => !p.official).map(p => ({ ...p, manifest: validateManifest(p.manifest) })),
    ]
  }
  function save(list: PluginInfo[]) {
    storage.setItem(KEY, JSON.stringify(list.map(row => row.official
      ? { ...row, revision: row.revision.split(":").at(-1) }
      : row)))
    return list
  }
  return {
    list,
    import(filename: string, raw: string, keepExisting = false) {
      if (filename !== "manifest.json" || new TextEncoder().encode(raw).byteLength > MANIFEST_BYTES)
        throw new Error("请选择不超过 64 KiB 的 manifest.json。")
      let data: unknown
      try { data = JSON.parse(raw) } catch { throw new Error("manifest.json 不是有效的 JSON。") }
      const manifest = validateManifest(data)
      if (manifest.kind === "javascript") throw new Error("JavaScript 插件仅桌面端支持安装和运行。")
      const rows = list()
      const previous = rows.findIndex(row => row.manifest.id === manifest.id)
      if (keepExisting && previous >= 0) return rows
      const entry = { manifest, official: false, enabled: false, revision: revision() }
      if (previous >= 0) rows[previous] = entry
      else {
        if (rows.filter(row => !row.official).length >= 32) throw new Error("本地插件数量已达上限。")
        rows.push(entry)
      }
      return save(rows)
    },
    enable(id: string, enabled: boolean) {
      const rows = list()
      const row = rows.find(row => row.manifest.id === id)
      if (!row) throw new Error("插件已不存在，请刷新。")
      if (row.enabled === enabled) return rows
      row.enabled = enabled
      row.revision = row.official ? `${row.manifest.version}:${revision()}` : revision()
      return save(rows)
    },
    remove(id: string) {
      const rows = list()
      if (!rows.some(row => !row.official && row.manifest.id === id)) throw new Error("只能卸载已安装的本地插件。")
      return save(rows.filter(row => row.manifest.id !== id))
    },
  }
}

export const desktopPlugins = isTauri
export async function listPlugins(): Promise<PluginInfo[]> {
  return desktopPlugins() ? call("plugin_list") : browserShelf(localStorage).list()
}
export async function importPlugin(file?: File): Promise<PluginInfo[] | null> {
  if (desktopPlugins()) return call("plugin_import")
  if (!file) return null
  if (file.size > MANIFEST_BYTES) throw new Error("manifest.json 不能超过 64 KiB。")
  return browserShelf(localStorage).import(file.name, await file.text())
}
export async function importPluginExample(id: PluginExampleId): Promise<PluginInfo[]> {
  if (desktopPlugins()) return call("plugin_import", { exampleId: id })
  const example = pluginExamples.find(item => item.id === id)
  if (!example || example.id !== "example.clean-spacing") throw new Error("JavaScript 示例只能在桌面版导入。")
  return browserShelf(localStorage).import("manifest.json", example.files[0].source, true)
}
export async function enablePlugin(id: string, enabled: boolean): Promise<PluginInfo[]> {
  return desktopPlugins() ? call("plugin_set_enabled", { id, enabled }) : browserShelf(localStorage).enable(id, enabled)
}
export async function removePlugin(id: string): Promise<PluginInfo[]> {
  return desktopPlugins() ? call("plugin_remove", { id }) : browserShelf(localStorage).remove(id)
}

export function findCommand(rows: PluginInfo[], request: Pick<PluginRequest, "id" | "revision" | "commandId" | "scope">) {
  const plugin = rows.find(row => row.manifest.id === request.id)
  const command = plugin?.manifest.commands.find(item => item.id === request.commandId)
  if (!plugin?.enabled || plugin.revision !== request.revision || !command?.scopes.includes(request.scope))
    throw new Error("插件或授权范围已变化，请关闭面板重新运行。")
  return { plugin, command }
}

export async function runPlugin(request: PluginRequest): Promise<PluginResult> {
  validateInput(request.text, request.value)
  const { plugin, command } = findCommand(await listPlugins(), request)
  if (plugin.manifest.kind === "pipeline") return runPipeline(command, request.text, request.value)
  if (!desktopPlugins()) throw new Error("JavaScript 插件仅桌面端可运行。")
  return validateResult(await call("plugin_run", { ...request }))
}
