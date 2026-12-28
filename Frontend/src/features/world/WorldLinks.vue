<script setup lang="ts">
import { computed, ref } from "vue"
import { ArrowUpRight, Plus, Search, X } from "lucide-vue-next"
import { useWorkspace } from "../../stores/workspace"

const props = defineProps<{
  kind: "character" | "chapter"
  options: { value: string; label: string }[]
  ids: string[]
}>()
const emit = defineEmits<{ change: [ids: string[]] }>()
const store = useWorkspace()
const view = computed(() => props.kind === "character" ? "characters" : "chapters")
const label = computed(() => props.kind === "character" ? "人物" : "章节")
const editing = ref(false)
const query = ref("")
const selected = computed(() => props.options.filter(option => props.ids.includes(option.value)))
const choices = computed(() => {
  const term = query.value.trim().toLowerCase()
  return props.options.filter(option => option.label.toLowerCase().includes(term))
})

function toggle(id: string) {
  emit("change", props.ids.includes(id) ? props.ids.filter(value => value !== id) : [...props.ids, id])
}
</script>

<template>
  <section class="world-links" @keydown.esc="editing = false">
    <header>
      <h3>关联{{ label }} <span>{{ selected.length }}</span></h3>
      <button v-if="store.enabled(view) && options.length" class="edit" type="button"
        :aria-expanded="editing" :aria-label="`${editing ? '完成' : '编辑'}关联${label}`"
        @click="editing = !editing; query = ''">
        <Plus v-if="!editing" :size="15" aria-hidden="true" />{{ editing ? "完成" : "关联" }}
      </button>
    </header>
    <button v-if="!store.enabled(view)" class="linkish" type="button" @click="store.showModules()">
      前往设置启用{{ label }}
    </button>
    <p v-else-if="!options.length" class="empty">还没有可关联的{{ label }}。</p>
    <div v-else-if="editing" class="picker">
      <label class="workbench-search">
        <Search :size="15" aria-hidden="true" />
        <input v-model="query" type="search" :placeholder="`查找${label}`" :aria-label="`查找${label}`">
      </label>
      <div class="choices">
        <label v-for="option in choices" :key="option.value" class="check">
          <input type="checkbox" :checked="ids.includes(option.value)" @change="toggle(option.value)">
          {{ option.label }}
        </label>
        <p v-if="!choices.length" class="empty">没有匹配的{{ label }}。</p>
      </div>
    </div>
    <div v-else-if="selected.length" class="selected">
      <div v-for="option in selected" :key="option.value" class="item">
        <button type="button" @click="store.select({ kind, id: option.value }, view)">
          {{ option.label }} <ArrowUpRight :size="14" aria-hidden="true" />
        </button>
        <button type="button" :aria-label="`解除关联：${option.label}`" @click="toggle(option.value)">
          <X :size="14" aria-hidden="true" />
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.world-links { padding: 15px 0; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
header, h3, button, .item, .selected { display: flex; align-items: center; }
header { justify-content: space-between; gap: 8px; }
h3 { margin: 0; gap: 8px; font-size: 14px; font-weight: 500; }
h3 span, .empty { font-size: 13px; color: var(--muted); }
button { gap: 4px; min-width: 0; text-align: left; border: 0; padding: 6px 8px; background: transparent; }
svg { flex: none; }
.edit, .linkish { color: var(--seal); }
.picker, .selected { margin-top: 8px; }
.selected { flex-wrap: wrap; gap: 8px; }
.item { background: var(--wash); max-width: 100%; border-radius: 8px; }
.item button:last-child { color: var(--muted); flex: none; }
.item button:hover, .edit:hover { color: var(--seal); text-decoration: underline; text-underline-offset: 3px; }
.choices { max-height: 196px; overflow: auto; padding: 6px 3px; }
.check { cursor: pointer; padding: 6px; border-radius: 6px; }
.check:hover { background: var(--wash); }
</style>
