<script setup lang="ts">
import { undo } from "@codemirror/commands"
import type { EditorView } from "@codemirror/view"
import { ScanText } from "lucide-vue-next"
import { computed, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from "vue"
import AppIcon from "../../components/ui/AppIcon.vue"
import SwSelect from "../../components/ui/SwSelect.vue"
import { hitIndex, markHits, observeRevision, repeatHits, replaceHits, searchHits, selectHit, type RevisionHit } from "./revision"

const props = defineProps<{ view: EditorView; mode: "find" | "replace" | "repeat" }>()
const emit = defineEmits<{ close: [] }>()
const { view, mode } = props
const initial = view.state.selection.main
const selected = initial.to - initial.from <= 100 ? view.state.sliceDoc(initial.from, initial.to) : ""
const query = ref(selected.includes("\n") ? "" : selected)
const replacement = ref("")
const input = ref<HTMLInputElement>()
const scope = ref(initial.empty ? "chapter" : "selection")
const scopeOptions = [
  { value: "chapter", label: "本章" },
  { value: "selection", label: "初始选区", disabled: initial.empty },
]
const originalRange = shallowRef(initial)
const ignored = shallowReactive(new Set<string>())
const hits = shallowRef<RevisionHit[]>([])
const selection = shallowRef(initial)
const index = computed(() => hitIndex(hits.value, selection.value))
const current = computed(() => hits.value[index.value])
const stale = ref(false)
const canUndo = ref(false)
const canReplace = computed(() => hits.value.length > 0 && !view.state.readOnly && query.value !== replacement.value)
const status = computed(() => {
  if (stale.value) return mode === "repeat" ? "正文已修改" : "查找中…"
  if (!hits.value.length) return mode === "repeat" ? "未发现近距重词" : query.value ? "未找到" : ""
  return index.value < 0 ? `共 ${hits.value.length} 处` : `${index.value + 1} / ${hits.value.length}`
})
let timer: number | undefined
let dispose: (() => void) | undefined

function show(next: RevisionHit[], jump: boolean) {
  hits.value = next
  stale.value = false
  markHits(view, next)
  if (jump && next.length) selectHit(view, current.value ?? next[hitIndex(next, selection.value, 1)])
}

function checkRepeats() {
  const { from, to } = scope.value === "selection" ? originalRange.value : { from: 0, to: view.state.doc.length }
  show(repeatHits(view.state.sliceDoc(from, to), from, ignored), true)
}

function ignoreWord() {
  const word = current.value?.word
  if (!word) return
  ignored.add(word)
  show(hits.value.filter(hit => hit.word !== word), true)
}

function find(jump: boolean) {
  window.clearTimeout(timer)
  show(searchHits(view.state, query.value), jump)
}

function scheduleFind(jump: boolean) {
  window.clearTimeout(timer)
  hits.value = []
  stale.value = true
  timer = window.setTimeout(() => find(jump), jump ? 120 : 300)
}

function move(step: -1 | 1) {
  if (stale.value && mode !== "repeat") find(false)
  const hit = hits.value[hitIndex(hits.value, selection.value, step)]
  if (hit) selectHit(view, hit)
}

function replace(all: boolean) {
  if (stale.value) find(true)
  if (!canReplace.value || (!all && !current.value)) return
  if (replaceHits(view, query.value, replacement.value, all)) {
    canUndo.value = true
    find(false)
  }
}

function onKey(event: KeyboardEvent) {
  if (event.key !== "Escape" && event.key !== "Enter") return
  if (event.key === "Enter" && !(event.target instanceof HTMLInputElement)) return
  event.stopPropagation()
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  if (event.key === "Escape") emit("close")
  else if (event.target === input.value) move(event.shiftKey ? -1 : 1)
  else replace(false)
}

watch(scope, checkRepeats)
watch(query, text => {
  if (!text) return find(false)
  markHits(view, [])
  scheduleFind(true)
})

onMounted(() => {
  dispose = observeRevision(view, update => {
    selection.value = update.state.selection.main
    if (!update.docChanged) return
    canUndo.value = false
    if (mode === "repeat") {
      originalRange.value = originalRange.value.map(update.changes)
      hits.value = []
      stale.value = true
    } else if (query.value) scheduleFind(false)
  })
  if (mode === "repeat") checkRepeats()
  else if (query.value) find(true)
})
onBeforeUnmount(() => {
  window.clearTimeout(timer)
  dispose?.()
})
defineExpose({ focus: () => {
  input.value?.focus()
  input.value?.select()
} })
</script>

<template>
  <div class="revision" :class="{ 'is-repeat': mode === 'repeat' }" role="search"
    :aria-label="mode === 'repeat' ? '查重词' : '查找和替换'" @keydown="onKey">
    <div class="row primary">
      <SwSelect v-if="mode === 'repeat'" v-model="scope" compact class="scope" :options="scopeOptions" aria-label="查重范围">
        <template #icon><ScanText :size="15" aria-hidden="true" /></template>
      </SwSelect>
      <input
        v-else ref="input" v-model="query" type="text" placeholder="查找本章" aria-label="查找本章"
        autocomplete="off" :spellcheck="false"
      />
      <span class="count" role="status">{{ status }}</span>
      <div class="arrows">
        <button type="button" :disabled="!hits.length" title="上一项" aria-label="上一项" @click="move(-1)">
          <AppIcon name="chevron-up" />
        </button>
        <button type="button" :disabled="!hits.length" title="下一项" aria-label="下一项" @click="move(1)">
          <AppIcon name="chevron-down" />
        </button>
      </div>
    </div>
    <div v-if="mode === 'replace'" class="row">
      <input v-model="replacement" type="text" placeholder="替换为" aria-label="替换为" autocomplete="off" :spellcheck="false" />
      <button type="button" :disabled="!canReplace || !current" @click="replace(false)">替换</button>
      <button type="button" :disabled="!canReplace" @click="replace(true)">全部替换</button>
      <button v-if="canUndo" type="button" title="撤销替换" @click="undo(view)">撤销</button>
    </div>
    <div v-if="mode === 'repeat'" class="row">
      <button type="button" @click="checkRepeats">重新检查</button>
      <template v-if="current">
        <strong>{{ current.word }}</strong>
        <button type="button" @click="ignoreWord">忽略此词</button>
      </template>
      <button v-if="ignored.size" type="button" @click="ignored.clear(); checkRepeats()">取消忽略（{{ ignored.size }}）</button>
    </div>
    <button class="close" type="button" title="关闭 (Esc)" aria-label="关闭改稿面板" @click="emit('close')">
      <AppIcon name="close" />
    </button>
  </div>
</template>

<style scoped>
.revision {
  display: flex;
  flex-wrap: wrap;
  flex: none;
  gap: 6px 12px;
  padding: 8px;
  font-size: 14px;
  border-bottom: 1px solid var(--line);
  background: color-mix(in srgb, var(--wash) 40%, var(--sheet));
}
.row {
  display: flex;
  flex: 1 1 360px;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}
.primary { flex-wrap: nowrap; }
.is-repeat .row { flex: 0 1 auto; }
.is-repeat .primary { flex-wrap: wrap; }
.scope { width: 128px; }
input, button {
  width: auto;
  min-width: 0;
  height: 34px;
  padding: 4px 8px;
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--sheet);
}
input { flex: 1 1 90px; }
button { display: inline-flex; flex: none; align-items: center; justify-content: center; white-space: nowrap; }
button:hover:not(:disabled), button:focus-visible {
  border-color: var(--seal);
  color: var(--seal);
}
button:disabled { cursor: default; opacity: 0.5; }
.count {
  margin-inline: 4px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
  white-space: nowrap;
}
.arrows { display: flex; }
.arrows button, .close { width: 34px; border-color: transparent; background: transparent; padding: 0; }
.close { margin-left: auto; }
strong { padding-inline: 4px; color: var(--seal); overflow-wrap: anywhere; }
</style>
