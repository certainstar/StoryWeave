<script setup lang="ts">
import { CalendarDays, X } from "lucide-vue-next"
import { computed } from "vue"
import SwSelect from "../../components/ui/SwSelect.vue"
import type { Scene } from "../../domain/types"
import { defaults, type EditorPreferences } from "./editorPreferences"

const props = defineProps<{ prefs: EditorPreferences; scenes: Scene[]; charactersEnabled: boolean }>()
defineEmits<{ close: [] }>()
const sceneId = defineModel<string>("sceneId", { required: true })
const dateOptions = computed(() => [
  { value: "", label: "按章节日期" },
  ...props.scenes.map(scene => ({
    value: scene.id, label: scene.title || "未命名场景", detail: scene.storyDate || "未填日期",
  })),
])
const sliders = [
  { field: "fontSize", name: "字号", min: 14, max: 28, step: 1, unit: "px" },
  { field: "lineHeight", name: "行距", min: 1.4, max: 2.6, step: 0.05, unit: " 倍" },
  { field: "columns", name: "栏宽", min: 24, max: 56, step: 1, unit: " 字" },
] as const
</script>

<template>
  <div class="writing-settings">
    <header>
      <strong>写作设置</strong>
      <button type="button" class="editor-command" @click="Object.assign(prefs, defaults); sceneId = ''">恢复默认</button>
      <button type="button" class="editor-command" aria-label="关闭写作设置" @click="$emit('close')"><X :size="16" /></button>
    </header>
    <div class="sliders">
      <label v-for="s in sliders" :key="s.field">
        {{ s.name }}
        <input v-model.number="prefs[s.field]" type="range" :min="s.min" :max="s.max" :step="s.step" :aria-label="s.name"
          :style="{ '--level': `${(prefs[s.field] - s.min) / (s.max - s.min) * 100}%` }">
        <output>{{ prefs[s.field] }}{{ s.unit }}</output>
      </label>
    </div>
    <div class="switches">
      <label><input v-model="prefs.indent" type="checkbox">首行缩进两字</label>
      <label><input v-model="prefs.pairs" type="checkbox">中文标点配对</label>
      <label><input v-model="prefs.typewriter" type="checkbox">打字机滚动</label>
      <label v-if="charactersEnabled"><input v-model="prefs.assist" type="checkbox">人物写作辅助</label>
    </div>
    <div v-if="charactersEnabled && prefs.assist && scenes.length" class="basis">
      <span>年龄依据</span>
      <SwSelect v-model="sceneId" compact :options="dateOptions" aria-label="年龄计算依据">
        <template #icon><CalendarDays :size="15" aria-hidden="true" /></template>
      </SwSelect>
    </div>
  </div>
</template>

<style scoped>
.writing-settings, .sliders, .switches { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
.writing-settings { padding: 12px 18px 18px; }
header, label { display: flex; align-items: center; gap: 8px; }
header strong { margin-right: auto; font-size: 16px; font-family: var(--serif); }
header button { padding: 0 6px; font-size: 13px; }
.switches { grid-template-columns: repeat(auto-fit, minmax(135px, 1fr)); padding-top: 14px; border-top: 1px solid var(--line); }
label { white-space: nowrap; cursor: pointer; }
input[type="range"] {
  flex: 1; width: 0; min-width: 0; padding: 0; height: 20px; appearance: none;
  background: linear-gradient(to right, var(--seal) var(--level), var(--line) var(--level)) center / 100% 3px no-repeat;
}
input[type="range"]::-webkit-slider-thumb {
  appearance: none; width: 14px; height: 14px; border-radius: 50%; background: var(--seal);
}
input { accent-color: var(--seal); cursor: pointer; }
input[type="checkbox"] {
  display: block; width: 30px; height: 18px; padding: 3px; border: none;
  border-radius: 12px; background: color-mix(in srgb, var(--muted) 65%, var(--sheet)); transition: background-color .16s;
}
input[type="checkbox"]:checked::after { content: none; }
input[type="checkbox"]::before {
  content: ""; display: block; width: 12px; height: 12px; border-radius: 50%;
  background: var(--sheet); transition: transform .16s ease-out;
}
input[type="checkbox"]:checked { background: var(--seal); }
input[type="checkbox"]:checked::before { transform: translateX(12px); }
output { width: 4.5em; font-variant-numeric: tabular-nums; text-align: right; color: var(--muted); }
.basis { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 12px; align-items: center; }
</style>
