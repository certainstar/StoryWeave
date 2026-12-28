<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from "vue"
import { Plus, Search } from "lucide-vue-next"
import type { StoryEvent } from "../../../domain/types"
import { arcEventCandidates } from "./inspectorForm"

const props = defineProps<{
  ids: string[]
  events: StoryEvent[]
  busy: boolean
  add: (id: string) => Promise<boolean>
}>()

const listId = useId()
const input = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
const query = ref("")
const choice = ref(0)
const matches = computed(() => arcEventCandidates(props.events, props.ids, query.value))

watch(matches, () => {
  choice.value = 0
  if (list.value) list.value.scrollTop = 0
})

async function choose(id: string) {
  if (props.busy) return
  if (await props.add(id)) query.value = ""
}

function onKey(event: KeyboardEvent) {
  if (event.key === "Escape") event.stopPropagation()
  if (props.busy || event.isComposing || event.keyCode === 229) return
  if (event.key === "Escape") {
    event.preventDefault()
    if (query.value) query.value = ""
    else input.value?.blur()
    return
  }
  const count = matches.value.length
  if (event.key === "Enter") {
    event.preventDefault()
    const current = matches.value[choice.value]
    if (current && !event.repeat) void choose(current.id)
    return
  }
  if (!count || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return
  event.preventDefault()
  choice.value = (choice.value + (event.key === "ArrowDown" ? 1 : -1) + count) % count
  void nextTick(() => list.value?.children[choice.value]?.scrollIntoView({ block: "nearest" }))
}
</script>

<template>
  <div class="arc-picker">
    <label class="workbench-search">
      <Search :size="16" />
      <input ref="input" v-model="query" type="search" role="combobox" aria-expanded="true"
        autocomplete="off" aria-autocomplete="list" aria-label="搜索待加入事件" placeholder="按标题搜索事件"
        :aria-controls="listId" :aria-activedescendant="matches.length ? `${listId}-${choice}` : undefined"
        :disabled="busy" @keydown="onKey">
    </label>
    <div :id="listId" ref="list" role="listbox" aria-label="待加入事件" class="arc-candidates">
      <button v-for="(item, index) in matches" :id="`${listId}-${index}`" :key="item.id"
        type="button" role="option" tabindex="-1" :aria-selected="index === choice" :disabled="busy"
        :data-event-id="item.id" :title="`加入：${item.title} · ${item.storyTime || '时间未定'}`"
        @mousedown.prevent @click="choose(item.id)">
        <span>{{ item.title || "未命名事件" }}</span>
        <small>{{ item.storyTime || "时间未定" }}</small>
        <Plus :size="16" aria-hidden="true" />
      </button>
    </div>
    <p v-if="!matches.length" class="empty" role="status">
      {{ query.trim() ? "没有匹配的待加入事件。" : events.length ? "已加入全部事件。" : "还没有可加入的事件。" }}
    </p>
  </div>
</template>

<style scoped>
.arc-candidates { margin-top: 6px; max-height: min(36vh, 252px); overflow-y: auto; scrollbar-width: thin; }
.arc-candidates button {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 1px 8px;
  width: 100%;
  padding: 6px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  font: 14px/1.4 var(--sans);
  text-align: left;
}
.arc-candidates :is(span, small) { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.arc-candidates small, .arc-candidates svg { color: var(--muted); }
.arc-candidates small { font-size: 12px; }
.arc-candidates svg { grid-area: 1 / 2 / 3; }
.arc-picker:focus-within [aria-selected="true"], button:enabled:hover { background: var(--wash); }
.arc-picker:focus-within [aria-selected="true"] svg, button:enabled:hover svg { color: var(--seal); }
button:disabled { opacity: .55; cursor: wait; }
.empty { font-size: 14px; }
</style>
