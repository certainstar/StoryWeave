import { computed, onScopeDispose, ref, watch } from "vue"
import { prepareAsset } from "./mapAsset"
import { MapHistory, newMap, type Frame, type StoryMap } from "./model"

interface MapStore {
  maps: StoryMap[]
  scheduleStudio(kind: "map", id: string): void
  mapAsset(id: string): Promise<string | null>
  saveMapAsset(id: string, url: string | null): void
  deleteStudio(kind: "map", id: string): Promise<boolean>
}

export function useMapDocument(store: MapStore) {
  const map = ref(newMap())
  const stored = computed(() => store.maps.some(item => item.id === map.value.id))
  const history = ref(new MapHistory())
  const histories = new Map<string, typeof history.value>()
  const asset = ref<string | null>(null)
  const loading = ref(false)
  const loadFailed = ref(false)
  const importing = ref(false)
  const deleting = ref(false)
  const notice = ref("")
  let version = 0
  onScopeDispose(() => { version++ })
  watch(() => store.maps, () => histories.clear(), { flush: "sync" })

  async function load() {
    const request = ++version
    loading.value = true
    loadFailed.value = false
    notice.value = ""
    try {
      const url = await store.mapAsset(map.value.id)
      if (request === version) asset.value = url || null
    } catch {
      if (request === version) {
        loadFailed.value = true
        notice.value = "底图读取失败，原图已保留。"
      }
    } finally {
      if (request === version) loading.value = false
    }
  }

  function open(item?: StoryMap) {
    version++
    importing.value = loading.value = deleting.value = loadFailed.value = false
    notice.value = ""
    asset.value = null
    history.value.endGroup()
    map.value = item ?? newMap()
    history.value = histories.get(map.value.id) ?? new MapHistory()
    if (item) void load()
  }

  function apply(frame: Frame) {
    const item = frame.map
    map.value = item
    if (frame.asset !== undefined) asset.value = frame.asset
    const index = store.maps.findIndex(other => other.id === item.id)
    if (index < 0) {
      // 空草稿可预配图层。第一次输入标题、完成笔画或导入底图时才进入项目。
      if (!item.title.trim() && !asset.value && !item.layers.some(layer => layer.features.length)) return
      store.maps.push(item)
    } else store.maps[index] = item
    store.scheduleStudio("map", item.id)
    if (frame.asset !== undefined) store.saveMapAsset(item.id, frame.asset)
  }

  function change(next: StoryMap, group?: string, url?: string | null) {
    if (deleting.value || next.id !== map.value.id || (next === map.value && url === undefined)) return
    notice.value = ""
    history.value.record({ map: map.value, asset: url === undefined ? undefined : asset.value }, group)
    if (!histories.has(next.id)) {
      // 仅保留最近编辑的几张地图，避免长时间切图积累过多底图。
      if (histories.size >= 4) histories.delete(histories.keys().next().value!)
      histories.set(next.id, history.value)
    }
    if (!stored.value && !next.title.trim() && (url || next.layers.some(layer => layer.features.length))) {
      next = { ...next, title: `未命名地图 ${store.maps.length + 1}` }
    }
    apply({ map: next, asset: url })
  }

  function canStep(redo = false) {
    const top = (redo ? history.value.future : history.value.past).at(-1)
    return !!top && !deleting.value && !loading.value && !importing.value && (!loadFailed.value || top.asset === undefined)
  }

  function step(redo = false) {
    if (!canStep(redo)) return
    const next = history.value.step({ map: map.value, asset: asset.value }, redo)
    if (next) { notice.value = ""; apply(next) }
  }

  async function importFile(file: File) {
    if (loading.value || importing.value || deleting.value || loadFailed.value) return
    const request = ++version
    notice.value = ""
    importing.value = true
    try {
      const result = await prepareAsset(file)
      if (version !== request) return
      const item = map.value
      // 空图按原图比例开纸；已有标注时保持纸张坐标系，底图等比居中。
      const ratio = 1200 / Math.max(result.width, result.height)
      const next = item.layers.some(layer => layer.features.length) ? item : {
        ...item,
        width: Math.max(1, Math.round(result.width * ratio)),
        height: Math.max(1, Math.round(result.height * ratio)),
      }
      change(next, undefined, result.url)
      notice.value = `底图已压缩至 ${result.width} × ${result.height} 像素，${Math.ceil(result.bytes / 1024)} KiB。`
    } catch (error) {
      if (version === request) notice.value = error instanceof Error ? error.message : "底图导入失败。"
    } finally {
      if (version === request) importing.value = false
    }
  }

  async function remove() {
    if (!stored.value || deleting.value || loading.value || importing.value) return false
    const request = ++version
    const id = map.value.id
    deleting.value = true
    try {
      const ok = await store.deleteStudio("map", id)
      if (request !== version) return false
      if (ok) histories.delete(id)
      else notice.value = "删除地图失败，请重试。"
      return ok
    } catch {
      if (request === version) notice.value = "删除地图失败，请重试。"
      return false
    } finally {
      if (request === version) deleting.value = false
    }
  }

  return {
    map, stored, history, asset, loading, loadFailed, importing, deleting, notice,
    open, load, change, canStep, step, importFile, remove,
  }
}
