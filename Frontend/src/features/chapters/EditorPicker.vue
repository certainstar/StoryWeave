<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, watch } from "vue"
import { Check, CornerDownLeft, MapPin, Search, UserRound, X } from "lucide-vue-next"
import { searchChapters, type ChapterLink } from "./chapterNavigation"
import type { insertOptions } from "./editorToolbar"

const props = defineProps<{
  chapters?: ChapterLink[]
  currentId?: string
  options?: ReturnType<typeof insertOptions>
  scenesOnly?: boolean
}>()
const emit = defineEmits<{ pick: [value: string]; close: [] }>()
const input = ref<HTMLInputElement>()
const list = ref<HTMLDivElement>()
const id = useId()
const query = ref("")
const choice = ref(0)
const matches = computed(() => {
  if (props.chapters) return searchChapters(props.chapters, query.value).map(item => ({
    value: item.id, text: item.title, detail: `第 ${item.sortOrder} 章`, kind: "chapter" as const,
  }))
  const term = query.value.trim().toLowerCase()
  return (props.options ?? []).filter(item => `${item.text} ${item.detail}`.toLowerCase().includes(term))
    .map(item => ({ ...item, value: item.text }))
})
const empty = computed(() => {
  if (props.chapters) return "没有匹配的章节"
  if (props.scenesOnly) return props.options?.length ? "没有匹配的场景" : "本章还没有场景"
  return props.options?.length ? "没有匹配的人物或场景" : "还没有人物或本章场景"
})

function reveal() {
  void nextTick(() => {
    const el = list.value
    const row = el?.children[choice.value] as HTMLElement | undefined
    if (!el || !row) return
    if (row.offsetTop < el.scrollTop) el.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > el.scrollTop + el.clientHeight)
      el.scrollTop = row.offsetTop + row.offsetHeight - el.clientHeight
  })
}
watch(matches, rows => {
  choice.value = query.value ? 0 : Math.max(0, rows.findIndex(item => item.value === props.currentId))
  reveal()
}, { immediate: true })

function onKey(event: KeyboardEvent) {
  const count = matches.value.length
  if (event.isComposing || event.keyCode === 229 || !count) return
  if (event.key === "Enter") {
    event.preventDefault()
    emit("pick", matches.value[choice.value].value)
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault()
    choice.value = (choice.value + (event.key === "ArrowDown" ? 1 : -1) + count) % count
    reveal()
  }
}

onMounted(() => input.value?.focus({ preventScroll: true }))
</script>

<template>
  <div :class="chapters ? 'chapter-directory' : 'editor-insert'">
    <div class="insert-search">
      <Search :size="17" />
      <input ref="input" v-model="query" type="text" role="combobox" aria-expanded="true"
        :aria-controls="id" :aria-activedescendant="matches.length ? `${id}-${choice}` : undefined"
        :placeholder="chapters ? '搜索章号或标题' : scenesOnly ? '搜索本章场景' : '搜索姓名、别名或本章场景'"
        :aria-label="chapters ? '搜索章节' : '筛选插入内容'" autocomplete="off" @keydown="onKey">
      <button type="button" class="editor-command" :aria-label="chapters ? '关闭目录' : '关闭插入'"
        @click="emit('close')"><X :size="16" /></button>
    </div>
    <div :id="id" ref="list" role="listbox" :aria-label="chapters ? '章节目录' : '可插入的文字'" class="insert-options">
      <button v-for="(item, i) in matches" :id="`${id}-${i}`" :key="i" role="option" tabindex="-1"
        type="button" :aria-selected="choice === i" :aria-current="item.value === currentId ? 'page' : undefined"
        @mousemove="choice = i" @mousedown.prevent @click="emit('pick', item.value)">
        <small v-if="item.kind === 'chapter'" class="chapter-index">{{ item.detail }}</small>
        <component v-else :is="item.kind === 'person' ? UserRound : MapPin" :size="16" />
        <span :title="item.text">{{ item.text }}</span>
        <small v-if="item.kind !== 'chapter'">{{ item.detail }}</small>
        <Check v-if="item.value === currentId" :size="16" />
        <CornerDownLeft v-else :size="15" class="enter" />
      </button>
    </div>
    <p v-if="!matches.length" role="status">{{ empty }}</p>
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
  position: relative; padding: 6px; max-height: min(38vh, 270px); overflow-y: auto; overscroll-behavior: contain;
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
.insert-options .chapter-index { margin-left: 0; min-width: 5em; flex: none; }
.chapter-index + span { margin-right: auto; font: 16px var(--serif); }
.insert-options svg { flex-shrink: 0; }
.insert-options button[aria-selected="true"] { background: var(--wash); color: var(--seal); }
.insert-options button[aria-selected="false"] .enter { visibility: hidden; }
p { text-align: center; margin: 0; padding: 22px 12px; color: var(--muted); }
</style>
