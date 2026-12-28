<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue"
import {
  Eraser, Hand, ImagePlus, Layers3, MapPin, Milestone, Mountain, MousePointer2, Pentagon,
  Plus, Redo2, Route, Trash2, Trees, Type, Undo2, Waves, X,
} from "lucide-vue-next"
import SwSelect from "../../components/ui/SwSelect.vue"
import { useWorkspace } from "../../stores/workspace"
import MapCanvas from "./MapCanvas.vue"
import MapPanel from "./MapPanel.vue"
import { editable, erase, locate, names, type Tool } from "./model"
import { useMapDocument } from "./useMapDocument"

const tools = [
  { id: "select", label: "选择", icon: MousePointer2, key: "V" },
  { id: "pan", label: "平移", icon: Hand, key: "H" },
  { id: "mountain", label: names.mountain, icon: Mountain, key: "M" },
  { id: "forest", label: names.forest, icon: Trees, key: "F" },
  { id: "river", label: names.river, icon: Waves, key: "R" },
  { id: "road", label: names.road, icon: Milestone, key: "D" },
  { id: "route", label: names.route, icon: Route, key: "L" },
  { id: "region", label: names.region, icon: Pentagon, key: "A" },
  { id: "place", label: names.place, icon: MapPin, key: "P" },
  { id: "text", label: names.text, icon: Type, key: "T" },
  { id: "erase", label: "擦除", icon: Eraser, key: "E" },
] as const

const store = useWorkspace()
const {
  map, stored, history, asset, loading, loadFailed, importing, deleting, notice,
  open, load, change, canStep, step, importFile, remove,
} = useMapDocument(store)
const root = useTemplateRef("root")
const canvas = useTemplateRef("canvas")
const panel = useTemplateRef("panel")
const file = useTemplateRef("file")
const title = useTemplateRef("title")
const layer = ref("")
const selected = ref("")
const tool = ref<Tool>("select")
const compact = ref(false)
const panelOpen = ref(true)
const busy = computed(() => loading.value || importing.value || deleting.value)
const maps = computed(() => store.maps.map((item, i) => ({ value: item.id, label: item.title || `未命名地图 ${i + 1}` })))
const active = computed(() => map.value.layers.find(item => item.id === layer.value))
const hint = computed(() => {
  if (loading.value) return "正在读取底图…"
  if (importing.value) return "正在校验并压缩底图…"
  if (notice.value) return notice.value
  if (!active.value) return "请先添加图层"
  if (!active.value.visible || active.value.opacity === 0) return "当前图层不可见，请显示图层并调高不透明度。"
  if (active.value.locked) return "当前图层已锁定，解锁后可编辑。"
  if (tool.value === "select") return "拖动要素移动，拖动节点改形。滚轮缩放，按住空格平移。"
  if (tool.value === "pan") return "拖动画布平移，按 0 恢复全图。"
  if (tool.value === "erase") return "点击或划过要素擦除，Esc 取消。"
  if (tool.value === "place" || tool.value === "text") return "点击画布添加标注，或用方向键定位、回车放置。"
  return "按住拖动绘制，松开收笔。也可按回车落笔，方向键移动，再按回车收笔。"
})

let observer: ResizeObserver
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    const narrow = entry.contentRect.width < 780
    if (compact.value !== narrow) panelOpen.value = !narrow
    compact.value = narrow
  })
  observer.observe(root.value!)
})
onUnmounted(() => observer.disconnect())

function choose(id: Tool) {
  tool.value = id
  notice.value = ""
  if (compact.value) panelOpen.value = false
  canvas.value?.focus()
}
function switchLayer(id: string) {
  canvas.value?.reset()
  layer.value = id
  selected.value = notice.value = ""
}
async function select(id: string, edit = false, center = false) {
  selected.value = id
  const hit = locate(map.value, id)
  if (!hit) return
  layer.value = hit.layer.id
  if (edit || center) {
    tool.value = "select"
    panelOpen.value = edit || !compact.value
    await nextTick()
    if (selected.value !== id) return
    if (center) canvas.value?.locate(hit.feature.points[Math.floor(hit.feature.points.length / 2)])
    if (edit) panel.value?.edit()
  }
}
function show(id?: string, featureId?: string) {
  const item = id === undefined ? store.maps[0] : store.maps.find(entry => entry.id === id)
  canvas.value?.reset()
  open(item)
  tool.value = "select"
  switchLayer(map.value.layers.slice().reverse().find(editable)?.id ?? map.value.layers.at(-1)?.id ?? "")
  if (compact.value) panelOpen.value = false
  if (featureId && item && locate(item, featureId)) void select(featureId, false, true)
  else if (id === "") void nextTick(() => title.value?.focus())
}
// 外部定位按请求对象监听，重复点击同一地点也可重新居中；自动保存不切换视图。
watch([() => store.maps, () => store.studioTarget], ([, target], previous) => {
  if (target?.kind === "map") show(target.id, target.featureId)
  else if (previous[0] !== store.maps) show()
}, { immediate: true })

function undo(redo = false) {
  canvas.value?.reset()
  step(redo)
  if (!active.value) layer.value = map.value.layers.at(-1)?.id ?? ""
  if (!locate(map.value, selected.value)) selected.value = ""
}
function eraseSelection() {
  if (!selected.value || !editable(active.value)) return
  change(erase(map.value, new Set([selected.value])))
  selected.value = ""
}
async function deleteMap() {
  if (!window.confirm(`确定删除「${map.value.title || "未命名地图"}」及底图？删除地图无法撤销。`)) return
  if (await remove()) show()
}
function upload() {
  const image = file.value?.files?.[0]
  if (!image) return
  file.value!.value = ""
  void importFile(image)
}
function key(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.keyCode === 229) return
  if ((event.target as Element).closest("input,textarea,select,[contenteditable],[role=combobox]")) return
  const k = event.key.toLowerCase()
  if (event.ctrlKey || event.metaKey) {
    if (k !== "z" && k !== "y") return
    undo(k === "y" || event.shiftKey)
  } else if (k === "delete" || k === "backspace") eraseSelection()
  else if (k === "escape") {
    canvas.value?.reset()
    selected.value = ""
    choose("select")
  } else {
    const item = tools.find(entry => entry.key === k.toUpperCase())
    if (!item) return
    choose(item.id)
  }
  event.preventDefault()
}
</script>

<template>
  <section ref="root" class="maps-view" aria-label="地图设计" :inert="deleting" @keydown="key">
    <header class="map-header">
      <div class="map-document">
        <SwSelect compact aria-label="切换地图" :model-value="map.id" :options="maps" placeholder="新地图"
          :disabled="!maps.length" @update:model-value="show($event)" />
        <button title="新建地图" aria-label="新建地图" @click="show('')"><Plus /></button>
        <input ref="title" class="map-title" aria-label="地图名称" :value="map.title" maxlength="100"
          placeholder="未命名地图" @input="change({ ...map, title: ($event.target as HTMLInputElement).value }, 'title')"
          @blur="history.endGroup()" @keydown.enter="!$event.isComposing && canvas?.focus()">
        <button title="删除地图" aria-label="删除地图" :disabled="!stored || busy" @click="deleteMap"><Trash2 /></button>
      </div>
      <div class="map-actions">
        <button aria-label="撤销" title="撤销 (Ctrl/⌘ Z)" :disabled="!canStep()" @click="undo()"><Undo2 /></button>
        <button aria-label="重做" title="重做 (Ctrl/⌘ Shift Z)" :disabled="!canStep(true)" @click="undo(true)"><Redo2 /></button>
        <input ref="file" hidden type="file" accept="image/png,image/jpeg,image/webp" @change="upload">
        <button v-if="loadFailed" @click="load">重试读取</button>
        <button v-else title="PNG、JPEG 或 WebP，自动压缩至 2 MiB、长边 4096 像素以内" :disabled="busy" @click="file?.click()">
          <ImagePlus />{{ asset ? '替换底图' : '导入底图' }}
        </button>
        <button v-if="asset" aria-label="清除底图" title="清除底图" :disabled="busy" @click="change(map, undefined, null)"><X /></button>
        <button :aria-expanded="panelOpen" aria-label="图层与标注" title="图层与标注" @click="panelOpen = !panelOpen"><Layers3 />图层</button>
      </div>
    </header>

    <div class="map-stage" :class="{ expanded: panelOpen }">
      <div class="map-tools" role="group" aria-label="绘图工具">
        <button v-for="entry in tools" :key="entry.id" :aria-label="entry.label" :title="`${entry.label} (${entry.key})`"
          :aria-keyshortcuts="entry.key" :aria-pressed="entry.id === tool" @click="choose(entry.id)">
          <component :is="entry.icon" /><span>{{ entry.label }}</span>
        </button>
      </div>
      <MapCanvas ref="canvas" :key="map.id" :map="map" :tool="tool" :asset="asset" :layer="layer" :selected="selected"
        @change="change" @select="select" @notice="notice = $event" />
      <MapPanel v-if="panelOpen" ref="panel" :map="map" :layer="layer" :selected="selected"
        @layer="switchLayer" @change="change" @erase="eraseSelection" @end="history.endGroup()" @locate="select($event, false, true)" />
    </div>
    <footer class="map-footer">
      <span role="status">{{ hint }}</span>
      <span>{{ stored ? active?.name : '空白草稿未保存' }}</span>
    </footer>
  </section>
</template>

<style scoped lang="scss">
.maps-view {
  height: 100%;
  min-height: 440px;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  container-type: inline-size;
  background: var(--sheet);
  border: 1px solid var(--line);
  border-radius: 16px;
  overflow: hidden;
}
.maps-view :deep(:where(button:not(.sw-select-trigger))) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: none;
  min-width: 32px;
  min-height: 32px;
  padding: 4px 6px;
  border: none;
  border-radius: 8px;
  background: none;
  white-space: nowrap;
  svg { width: 17px; height: 17px; stroke-width: 1.65; }
  &:hover:not(:disabled), &[aria-pressed="true"], &[aria-expanded="true"] {
    color: var(--seal);
    background: color-mix(in srgb, var(--seal) 9%, transparent);
  }
  &:disabled { opacity: .42; cursor: default; }
}
.map-header, .map-actions, .map-document, .map-footer { display: flex; gap: 6px; align-items: center; }
.map-header {
  padding: 10px 14px;
  border-bottom: 1px solid var(--line);
  justify-content: space-between;
}
.map-document { min-width: 0; flex: 1; }
.map-document .sw-select-root { width: clamp(130px, 20cqw, 225px); min-width: 0; }
.map-title {
  min-width: 0;
  flex: 1;
  font: 600 19px/1.5 var(--serif);
  background: none;
  border: 0;
  padding: 2px 6px;
  letter-spacing: .05em;
}
.map-actions { border-left: 1px solid var(--line); padding-left: 8px; }
.map-stage {
  position: relative;
  min-height: 0;
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
}
.map-stage.expanded { grid-template-columns: 64px minmax(0, 1fr) clamp(250px, 25cqw, 310px); }
.map-tools {
  display: flex;
  align-items: center;
  flex-direction: column;
  gap: 3px;
  overflow-y: auto;
  padding: 8px 4px;
  border-right: 1px solid var(--line);
  scrollbar-width: thin;
  button {
    width: 100%;
    flex-direction: column;
    line-height: 1.25;
    font-size: 12px;
    gap: 3px;
    padding: 6px 0;
  }
  button:nth-child(3), button:nth-child(9), button:last-child { margin-top: 6px; }
}
.map-footer {
  justify-content: space-between;
  border-top: 1px solid var(--line);
  font-size: 13px;
  color: color-mix(in srgb, var(--ink) 32%, var(--muted));
  padding: 8px 16px;
  span + span { white-space: nowrap; max-width: 32%; text-overflow: ellipsis; overflow: hidden; }
}
@container (max-width: 779px) {
  .map-header { flex-wrap: wrap; gap: 4px; padding: 8px; }
  .map-document { flex-basis: 100%; }
  .map-actions { border: 0; padding: 0; gap: 2px; flex-wrap: wrap; }
  .map-title { font-size: 16px; }
  .map-stage, .map-stage.expanded { grid-template-columns: 46px minmax(0, 1fr); }
  .map-panel {
    position: absolute;
    inset: 0 0 0 auto;
    width: min(280px, 100% - 46px);
    box-shadow: var(--shadow);
  }
  .map-tools button span, .map-footer span + span { display: none; }
}
@media (max-height: 800px) {
  .map-tools button { flex-direction: row; gap: 4px; }
}
</style>
