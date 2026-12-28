<script setup lang="ts">
import { computed } from "vue"
import { DEFAULT_VIEWS, normalizeViews, projectNavigation } from "../../domain/studio"
import { VIEWS, type ViewId } from "../../domain/types"
import AppIcon from "./AppIcon.vue"

const selected = defineModel<ViewId[]>({ required: true })
const props = defineProps<{ disabled?: boolean }>()

const presets: { label: string; views: ViewId[] }[] = [
  { label: "专注写作", views: ["overview", "chapters", "notes", "reader"] },
  { label: "长篇创作", views: DEFAULT_VIEWS },
  { label: "世界构建", views: VIEWS.map(view => view.id) },
]

const details: Record<ViewId, [group: string, hint: string]> = {
  overview: ["写作与阅读", "固定入口"],
  chapters: ["写作与阅读", "编排章节，撰写正文"],
  notes: ["写作与阅读", "随手记下灵感"],
  reader: ["写作与阅读", "连贯阅读全书"],
  characters: ["人物与情节", "整理人物档案"],
  graph: ["人物与情节", "梳理人物关系"],
  arcs: ["人物与情节", "编排叙事顺序"],
  timeline: ["人物与情节", "按时间串联事件"],
  foreshadowing: ["人物与情节", "追踪伏笔的埋设与回收"],
  world: ["世界与地理", "整理背景、势力和规则"],
  maps: ["世界与地理", "绘制地形，标记地点"],
}

const groups = [...new Set(Object.values(details).map(([group]) => group))].map(label => ({
  label,
  views: VIEWS.filter(view => details[view.id][0] === label),
}))
const preview = computed(() => projectNavigation(selected.value))
const activePreset = computed(() => presets.find(preset =>
  preset.views.length === preview.value.length && preview.value.every((view, i) => preset.views[i] === view.id),
))

function apply(views: ViewId[]) {
  if (props.disabled) return
  selected.value = normalizeViews(views)
}

function toggle(id: ViewId) {
  apply(selected.value.includes(id) ? selected.value.filter(view => view !== id) : [...selected.value, id])
}
</script>

<template>
  <div class="project-modules" :aria-busy="disabled">
    <div class="presets" role="group" aria-label="板块预设">
      <button
        v-for="preset in presets"
        :key="preset.label"
        type="button"
        :disabled="disabled"
        :aria-pressed="activePreset === preset"
        @click="activePreset !== preset && apply(preset.views)"
      >
        {{ preset.label }}
      </button>
    </div>
    <div class="module-layout">
      <div>
        <fieldset v-for="group in groups" :key="group.label" :disabled="disabled">
          <legend>{{ group.label }}</legend>
          <label v-for="view in group.views" :key="view.id" class="module-row">
            <input
              type="checkbox"
              :checked="view.id === 'overview' || selected.includes(view.id)"
              :disabled="view.id === 'overview'"
              @change="toggle(view.id)"
            >
            <AppIcon :name="view.icon" :size="17" />
            <span>{{ view.label }}</span>
            <small>{{ details[view.id][1] }}</small>
          </label>
        </fieldset>
      </div>
      <aside class="module-preview" aria-label="侧栏预览">
        <div class="preview-title">
          侧栏预览
          <span role="status">{{ activePreset?.label ?? "自定义" }} · {{ preview.length }} 项</span>
        </div>
        <ul>
          <li v-for="view in preview" :key="view.id" :class="{ current: view.id === 'overview' }">
            <AppIcon :name="view.icon" :size="16" />
            <span class="nav-index">{{ view.folio }}</span>
            {{ view.label }}
          </li>
        </ul>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.project-modules {
  container-type: inline-size;
  --secondary: color-mix(in srgb, var(--ink) 38%, var(--muted));
}
.presets {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  margin-bottom: 16px;
  background: var(--wash);
  border-radius: 12px;
}
.presets button {
  padding: 7px 2px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: var(--secondary);
}
.presets button:hover:not(:disabled) { color: var(--ink); background: var(--sheet); }
.presets button[aria-pressed="true"] {
  background: var(--sheet);
  border-color: color-mix(in srgb, var(--seal) 42%, var(--line));
  color: var(--ink);
  font-weight: 600;
}
.module-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(180px, 30%);
  align-items: start;
  gap: 20px;
}
fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
fieldset + fieldset { margin-top: 12px; }
legend, .preview-title {
  font-size: 13px;
  font-weight: 600;
  padding: 0 0 5px;
  color: var(--secondary);
}
legend { width: 100%; border-bottom: 1px solid var(--line); }
.module-row {
  display: grid;
  grid-template-columns: auto auto 4.5em minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 5px 6px;
  border-radius: 7px;
}
.module-row:has(:enabled), .module-row input:enabled { cursor: pointer; }
.module-row:has(:enabled):hover, .module-row:has(:focus-visible) { background: var(--wash); }
.module-row input:disabled { opacity: .55; }
.module-row :checked + .app-icon { color: var(--seal); }
small, .preview-title span { font-size: 12px; color: var(--secondary); font-weight: 400; }
.module-preview {
  position: sticky;
  top: 0;
  padding: 12px;
  background: color-mix(in srgb, var(--wash) 62%, var(--sheet));
  border-radius: var(--radius);
}
.preview-title { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px; }
ul { list-style: none; margin: 4px 0 0; padding: 0; }
li { display: flex; gap: 8px; align-items: center; padding: 7px 10px; }
.current {
  background: var(--sheet);
  border-radius: 999px;
  box-shadow: inset 3px 0 var(--seal);
  font-weight: 600;
}
@container (max-width: 530px) {
  .module-layout { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .module-preview { position: static; }
  ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); }
  li { padding: 6px; gap: 5px; }
}
@container (max-width: 310px) {
  .presets button { font-size: 13px; }
  .module-row { grid-template-columns: auto auto minmax(0, 1fr); row-gap: 0; }
  small { grid-column: 3; }
}
</style>
