<script setup lang="ts">
import { computed, useTemplateRef } from "vue"
import { ArrowUpRight, ChevronDown, ChevronUp, Eye, EyeOff, LockKeyhole, LockKeyholeOpen, Plus, Trash2 } from "lucide-vue-next"
import SwSelect from "../../components/ui/SwSelect.vue"
import { useWorkspace } from "../../stores/workspace"
import {
  editable, names, newLayer, putFeature, reorder, updateLayer,
  type Brush, type MapFeature, type MapLayer, type StoryMap,
} from "./model"

const props = defineProps<{ map: StoryMap; layer: string; selected: string }>()
const emit = defineEmits<{
  layer: [id: string]
  change: [map: StoryMap, group?: string]
  locate: [id: string]
  erase: []
  end: []
}>()
const store = useWorkspace()
const label = useTemplateRef("label")
const layers = computed(() => props.map.layers.slice().reverse())
const active = computed(() => props.map.layers.find(item => item.id === props.layer))
const feature = computed(() => active.value?.features.find(item => item.id === props.selected))
const options = computed(() => props.map.layers.flatMap(item => item.features.map((entry, i) => ({
  value: entry.id, label: entry.label || `${names[entry.type as Brush]} ${i + 1}`, detail: item.name,
}))))
const worlds = computed(() => store.worlds.map(entry => ({
  value: entry.id, label: entry.title || "未命名设定", detail: entry.category,
})))
const chapters = computed(() => store.chapters.map((entry, i) => ({
  value: entry.id, label: entry.title || "未命名章节", detail: `第 ${i + 1} 章`,
})))
const world = computed(() => worlds.value.find(entry => entry.value === feature.value?.worldId))
const chapter = computed(() => chapters.value.find(entry => entry.value === feature.value?.chapterId))
defineExpose({ edit() { label.value?.select() } })

function patchLayer(layer: MapLayer, patch: Partial<MapLayer>, group?: string) {
  emit("change", updateLayer(props.map, layer.id, patch), group)
}
function addLayer() {
  const layer = newLayer(`图层 ${layers.value.length + 1}`)
  emit("change", { ...props.map, layers: [...props.map.layers, layer] })
  emit("layer", layer.id)
}
function deleteLayer(layer: MapLayer) {
  if (layer.locked || layers.value.length < 2) return
  if (layer.features.length && !window.confirm(`确定删除「${layer.name}」及其中的 ${layer.features.length} 个要素？`)) return
  const rest = props.map.layers.filter(item => item.id !== layer.id)
  emit("change", { ...props.map, layers: rest })
  emit("layer", rest[rest.length - 1].id)
}
function patchFeature(patch: Partial<MapFeature>, group?: string) {
  if (!feature.value) return
  emit("change", putFeature(props.map, props.layer, { ...feature.value, ...patch }), group)
}
function input(event: Event) {
  return (event.target as HTMLInputElement).value
}
</script>

<template>
  <aside class="map-panel" aria-label="图层与标注">
    <section>
      <header>
        <h2>图层</h2>
        <button aria-label="添加图层" title="添加图层" @click="addLayer"><Plus /></button>
      </header>
      <div v-for="item in layers" :key="item.id" class="layer-row" :class="{ active: layer === item.id }">
        <button :aria-label="item.visible ? `隐藏${item.name}` : `显示${item.name}`" :title="item.visible ? '隐藏图层' : '显示图层'"
          @click="patchLayer(item, { visible: !item.visible })">
          <Eye v-if="item.visible" /><EyeOff v-else />
        </button>
        <button class="layer-name" :aria-pressed="layer === item.id" :title="item.name" @click="emit('layer', item.id)">
          <span>{{ item.name || '未命名图层' }}</span><small>{{ item.features.length }}</small>
        </button>
        <button :aria-label="item.locked ? `解锁${item.name}` : `锁定${item.name}`" :title="item.locked ? '解锁图层' : '锁定图层'"
          @click="patchLayer(item, { locked: !item.locked })">
          <LockKeyhole v-if="item.locked" /><LockKeyholeOpen v-else />
        </button>
      </div>
      <template v-if="active">
        <div class="panel-line">
          <input class="sw-input" aria-label="图层名称" :value="active.name" maxlength="48" :disabled="active.locked"
            @input="patchLayer(active, { name: input($event) }, 'layer-name')" @blur="emit('end')">
          <button title="上移图层" aria-label="上移图层" :disabled="active === layers[0] || active.locked"
            @click="emit('change', reorder(map, layer, 1))"><ChevronUp /></button>
          <button title="下移图层" aria-label="下移图层" :disabled="active === map.layers[0] || active.locked"
            @click="emit('change', reorder(map, layer, -1))"><ChevronDown /></button>
          <button title="删除图层" aria-label="删除图层" :disabled="layers.length < 2 || active.locked" @click="deleteLayer(active)"><Trash2 /></button>
        </div>
        <label class="panel-line opacity-line">不透明度
          <input type="range" min="0" max="100" :value="Math.round(active.opacity * 100)" :disabled="active.locked"
            @input="patchLayer(active, { opacity: Number(input($event)) / 100 }, 'opacity')" @change="emit('end')">
          <output>{{ Math.round(active.opacity * 100) }}%</output>
        </label>
      </template>
    </section>

    <section>
      <header>
        <h2>{{ feature ? names[feature.type as Brush] : '地图要素' }}</h2>
        <button v-if="feature" aria-label="删除要素" title="删除要素" :disabled="!editable(active)" @click="emit('erase')"><Trash2 /></button>
      </header>
      <SwSelect compact :options="options" :model-value="selected" aria-label="定位地图要素"
        :placeholder="options.length ? '选择要素并定位' : '尚无地图要素'" :disabled="!options.length"
        @update:model-value="emit('locate', $event)" />
      <template v-if="feature">
        <label class="sw-field"><span class="sw-label">标注文字</span>
          <input ref="label" class="sw-input" :value="feature.label" maxlength="80" :disabled="!editable(active)"
            placeholder="输入名称" @input="patchFeature({ label: input($event) }, 'label')" @blur="emit('end')"
            @keydown.enter="!$event.isComposing && label?.blur()">
        </label>
        <template v-if="feature.type === 'place'">
          <div class="sw-field">
            <span class="sw-label">世界设定</span>
            <div v-if="store.enabled('world')" class="panel-line">
              <SwSelect compact :model-value="feature.worldId ?? ''" :disabled="!editable(active)"
                :options="[{ value: '', label: '未关联设定' }, ...worlds]" aria-label="关联设定" placeholder="设定已不存在"
                @update:model-value="patchFeature({ worldId: $event || undefined })" />
              <button title="打开设定" aria-label="打开设定" :disabled="!world" @click="world && store.openStudio('world', world.value)"><ArrowUpRight /></button>
            </div>
            <button v-else class="module-link" @click="store.showModules()">启用世界设定 <ArrowUpRight /></button>
          </div>
          <div class="sw-field">
            <span class="sw-label">章节</span>
            <div v-if="store.enabled('chapters')" class="panel-line">
              <SwSelect compact :model-value="feature.chapterId ?? ''" :disabled="!editable(active)"
                :options="[{ value: '', label: '未关联章节' }, ...chapters]" aria-label="关联章节" placeholder="章节已不存在"
                @update:model-value="patchFeature({ chapterId: $event || undefined })" />
              <button title="打开章节" aria-label="打开章节" :disabled="!chapter"
                @click="chapter && store.select({ kind: 'chapter', id: chapter.value }, 'chapters')"><ArrowUpRight /></button>
            </div>
            <button v-else class="module-link" @click="store.showModules()">启用章节 <ArrowUpRight /></button>
          </div>
        </template>
      </template>
    </section>
  </aside>
</template>

<style scoped>
.map-panel {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--sheet);
  border-left: 1px solid var(--line);
}
section { display: grid; gap: 10px; padding: 12px 14px 18px; grid-template-columns: minmax(0, 1fr); }
section + section { border-top: 1px solid var(--line); }
header, .panel-line, .layer-row { display: flex; align-items: center; }
header { justify-content: space-between; min-height: 32px; }
h2 { font: 600 17px/1.5 var(--serif); margin: 0; letter-spacing: .08em; }
.layer-row { border-radius: 8px; }
.layer-row + .layer-row { margin-top: -6px; }
.layer-row.active { background: color-mix(in srgb, var(--seal) 9%, transparent); color: var(--seal); }
.layer-row .layer-name { flex: 1; min-width: 0; justify-content: space-between; gap: 6px; }
.layer-name span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.layer-name small { color: var(--muted); font-variant-numeric: tabular-nums; }
.panel-line { gap: 3px; }
.panel-line > * { min-width: 0; }
.sw-input { padding: 6px 9px; }
.opacity-line { gap: 8px; font-size: 13px; }
.opacity-line input { flex: 1; accent-color: var(--seal); }
output { width: 4ch; font-variant-numeric: tabular-nums; text-align: right; }
.module-link { gap: 6px; color: var(--seal); }
</style>
