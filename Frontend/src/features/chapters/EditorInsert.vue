<script setup lang="ts">
import type { EditorView } from "@codemirror/view"
import { computed, nextTick, onMounted, ref, watch } from "vue"
import { CornerDownLeft, MapPin, Search, UserRound, X } from "lucide-vue-next"
import type { Scene } from "../../domain/types"
import { useWorkspace } from "../../stores/workspace"
import { insertText, insertOptions } from "./editorToolbar"

const props = defineProps<{ view: EditorView; scenes: Scene[] }>()
const emit = defineEmits<{ close: [] }>()
const store = useWorkspace()
const input = ref<HTMLInputElement>()
const list = ref<HTMLDivElement>()
const query = ref("")
const choice = ref(0)
const options = computed(() => insertOptions(store.characters, props.scenes))
const matches = computed(() => {
  const term = query.value.trim().toLocaleLowerCase()
  return options.value.filter(item => `${item.text} ${item.detail}`.toLocaleLowerCase().includes(term))
})
watch(matches, () => {
  choice.value = 0
  if (list.value) list.value.scrollTop = 0
})

function insert(index: number) {
  const item = matches.value[index]
  if (item && insertText(props.view, item.text)) emit("close")
}

function onKey(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || !matches.value.length) return
  if (event.key === "Enter") {
    event.preventDefault()
    insert(choice.value)
    return
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
  event.preventDefault()
  const count = matches.value.length
  choice.value = (choice.value + (event.key === "ArrowDown" ? 1 : -1) + count) % count
  void nextTick(() => list.value?.children[choice.value]?.scrollIntoView({ block: "nearest" }))
}

onMounted(() => input.value?.focus({ preventScroll: true }))
</script>

<template>
  <div class="editor-insert">
    <div class="insert-search">
      <Search :size="17" />
      <input ref="input" v-model="query" type="text" role="combobox" aria-expanded="true"
        aria-controls="insert-options" :aria-activedescendant="matches.length ? `insert-${choice}` : undefined"
        placeholder="搜索姓名、别名或本章场景" aria-label="筛选插入内容" autocomplete="off" @keydown="onKey">
      <button type="button" class="editor-command" aria-label="关闭插入" @click="emit('close')"><X :size="16" /></button>
    </div>
    <div id="insert-options" ref="list" role="listbox" aria-label="可插入的文字" class="insert-options">
      <button v-for="(item, i) in matches" :id="`insert-${i}`" :key="i" role="option" tabindex="-1"
        type="button" :aria-selected="choice === i" @mousemove="choice = i" @mousedown.prevent @click="insert(i)">
        <component :is="item.kind === 'person' ? UserRound : MapPin" :size="16" />
        <span>{{ item.text }}</span>
        <small>{{ item.detail }}</small>
        <CornerDownLeft :size="15" class="enter" />
      </button>
    </div>
    <p v-if="!matches.length" role="status">{{ options.length ? "没有匹配的人物或场景" : "还没有人物或本章场景" }}</p>
  </div>
</template>

<style scoped>
.insert-search, .insert-options button { display: flex; align-items: center; gap: 10px; }
.insert-search { padding: 8px 10px 8px 18px; color: var(--muted); border-bottom: 1px solid var(--line); }
.insert-search:focus-within { color: var(--seal); }
.insert-search input {
  flex: 1; min-width: 0; padding: 0; color: var(--ink); background: transparent;
  font-size: 15px; outline: none; border: none; box-shadow: none;
}
.insert-options {
  padding: 6px; max-height: min(38vh, 270px); overflow-y: auto; overscroll-behavior: contain;
  scrollbar-width: thin; scrollbar-color: var(--line) transparent;
}
.insert-options:empty { padding: 0; }
.insert-options button {
  width: 100%; padding: 9px 12px; border: 0; background: transparent; border-radius: 10px;
  color: var(--muted); font-size: 14px; text-align: left;
}
.insert-options span, small { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.insert-options span { color: var(--ink); font-weight: 500; max-width: 58%; }
.insert-options small { margin-left: auto; font-size: 13px; }
.insert-options svg { flex-shrink: 0; }
.insert-options button[aria-selected="true"] { background: var(--wash); color: var(--seal); }
.insert-options button[aria-selected="false"] .enter { visibility: hidden; }
p { text-align: center; margin: 0; padding: 22px 12px; color: var(--muted); }
</style>
