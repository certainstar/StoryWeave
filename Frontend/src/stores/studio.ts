import { computed, ref, type Ref } from "vue"
import type { Router } from "vue-router"
import { KIND_VIEW, normalizeViews, projectNavigation, readStudio, type StudioKind, type StudioTarget } from "../domain/studio"
import type { ProjectSummary, SearchHit, ViewId } from "../domain/types"
import type { StoryRepository } from "../repositories"
import type { createSaveQueue } from "./saveQueue"

interface StudioContext {
  repo: StoryRepository
  router: Router
  project: Ref<ProjectSummary | null>
  saves: ReturnType<typeof createSaveQueue>
  serialize: (action: () => Promise<boolean>) => Promise<boolean>
  fail: (error: unknown) => void
  markSaved: () => void
}

export function createStudio({ repo, router, project, saves, serialize, fail, markSaved }: StudioContext) {
  const enabledViews = ref(normalizeViews())
  const navigation = computed(() => projectNavigation(enabledViews.value))
  const worlds = ref<ReturnType<typeof readStudio>["worlds"]>([])
  const maps = ref<ReturnType<typeof readStudio>["maps"]>([])
  const threads = ref<ReturnType<typeof readStudio>["threads"]>([])
  const studioTarget = ref<StudioTarget | null>(null)
  const docs = { world: worlds, map: maps, thread: threads }
  const pendingAssets = new Map<string, { url: string | null }>()
  const deleting = new Set<string>()
  const enabled = (view: ViewId) => enabledViews.value.includes(view)

  function replace(data = readStudio([])) {
    enabledViews.value = data.views
    worlds.value = data.worlds
    maps.value = data.maps
    threads.value = data.threads
    studioTarget.value = null
    pendingAssets.clear()
  }

  function setViews(views: ViewId[]) {
    const owner = project.value
    const next = normalizeViews(views)
    return serialize(async () => {
      if (!owner || owner !== project.value || !await saves.flush()) return false
      try {
        await repo.studioPut(owner.id, { kind: "settings", id: "workspace", data: JSON.stringify({ views: next }) })
        enabledViews.value = next
        markSaved()
        return true
      } catch (error) {
        fail(error)
        return false
      }
    })
  }

  function showModules() {
    if (project.value) return router.push({ name: "settings", params: { id: project.value.id }, query: { section: "modules" } })
  }

  function scheduleStudio(kind: StudioKind, id: string) {
    const owner = project.value
    const key = `${kind}:${id}`
    if (!owner || deleting.has(key)) return
    saves.schedule(key, async () => {
      const item = docs[kind].value.find(doc => doc.id === id)
      if (!item || owner !== project.value) return
      const asset = kind === "map" ? pendingAssets.get(id) : undefined
      await repo.studioPut(owner.id, { kind, id, data: JSON.stringify(item) })
      // 底图独立存储，但和地图共用一个串行队列，避免首张底图先于地图写入或旧请求清除新图。
      if (asset) {
        if (asset.url === null) await repo.studioDelete(owner.id, "asset", id)
        else await repo.studioPut(owner.id, { kind: "asset", id, data: JSON.stringify(asset.url) })
        if (pendingAssets.get(id) === asset) pendingAssets.delete(id)
      }
    })
  }

  function saveMapAsset(id: string, url: string | null) {
    if (!maps.value.some(map => map.id === id) || deleting.has(`map:${id}`)) return
    pendingAssets.set(id, { url })
    scheduleStudio("map", id)
  }

  async function mapAsset(id: string): Promise<string | null> {
    const owner = project.value
    if (!owner) return null
    const pending = pendingAssets.get(id)
    if (pending) return pending.url
    const stored = await repo.studioGet(owner.id, "asset", id)
    if (owner !== project.value) return null
    const latest = pendingAssets.get(id)
    return latest ? latest.url : stored ? JSON.parse(stored) : null
  }

  function deleteStudio(kind: StudioKind, id: string) {
    const owner = project.value
    return serialize(async () => {
      if (!owner || owner !== project.value || !await saves.flush()) return false
      const items = docs[kind].value
      const key = `${kind}:${id}`
      deleting.add(key)
      try {
        await repo.studioDelete(owner.id, kind, id)
        const index = items.findIndex(doc => doc.id === id)
        if (index >= 0) items.splice(index, 1)
        if (studioTarget.value?.kind === kind && studioTarget.value.id === id) studioTarget.value = null
        markSaved()
        return true
      } catch (error) {
        fail(error)
        return false
      } finally {
        deleting.delete(key)
      }
    })
  }

  function searchStudio(query: string): SearchHit[] {
    const hits: SearchHit[] = []
    const needle = query.trim().toLocaleLowerCase()
    const matches = (text: string) => text.toLocaleLowerCase().includes(needle)
    const add = (kind: StudioKind, item: { id: string; title: string }) =>
      hits.push({ kind, id: item.id, title: item.title })
    if (enabled(KIND_VIEW.world)) for (const item of worlds.value) {
      if ([item.title, item.category, item.body].some(matches)) add("world", item)
    }
    if (enabled(KIND_VIEW.thread)) for (const item of threads.value) {
      if (matches(item.title) || matches(item.notes) || item.steps.some(step => matches(step.note))) add("thread", item)
    }
    if (enabled(KIND_VIEW.map)) for (const item of maps.value) {
      if (matches(item.title) || item.layers.some(layer => layer.features.some(f => matches(f.label)))) add("map", item)
    }
    return hits
  }

  return {
    replace, searchStudio,
    api: { enabledViews, navigation, enabled, setViews, showModules, worlds, threads, maps, studioTarget,
      scheduleStudio, deleteStudio, mapAsset, saveMapAsset },
  }
}
