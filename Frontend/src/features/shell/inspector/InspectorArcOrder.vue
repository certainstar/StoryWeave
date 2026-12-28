<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { ArrowDown, ArrowUp, GripVertical, X } from "lucide-vue-next"
import type { StoryEvent } from "../../../domain/types"
import { arcDropIndex, moveArcEvent, toggleId } from "./inspectorForm"

const props = defineProps<{ ids: string[]; events: StoryEvent[]; busy: boolean }>()
const emit = defineEmits<{ change: [ids: string[]] }>()
const rows = computed(() => {
  const byId = new Map(props.events.map(item => [item.id, item]))
  return props.ids.map(id => {
    const item = byId.get(id)
    return { id, title: item?.title || "未命名事件", time: item?.storyTime || "时间未定" }
  })
})

const drag = ref<{ pointer: number; from: number; to: number }>()

function startDrag(event: PointerEvent, from: number) {
  if (props.busy || drag.value || props.ids.length < 2 || event.button !== 0 || !event.isPrimary) return
  event.preventDefault()
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
  drag.value = { pointer: event.pointerId, from, to: -1 }
}

function dragOver(event: PointerEvent) {
  const state = drag.value
  if (!state || event.pointerId !== state.pointer) return
  const list = (event.currentTarget as HTMLElement).closest("ol")
  const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(".arc-event-row")
  if (!row || row.parentElement !== list) {
    state.to = -1
    return
  }
  const rect = row.getBoundingClientRect()
  const offset = event.clientY - rect.top - rect.height / 2
  state.to = arcDropIndex(state.from, props.ids.indexOf(row.dataset.eventId ?? ""), offset)
}

function drop(event: PointerEvent) {
  const state = drag.value
  if (!state || event.pointerId !== state.pointer) return
  dragOver(event)
  drag.value = undefined
  if (!props.busy && state.to >= 0) emit("change", moveArcEvent(props.ids, props.ids[state.from], state.to))
}

function cancel() {
  drag.value = undefined
}

function onKey(event: KeyboardEvent) {
  if (event.key !== "Escape") return
  event.stopPropagation()
  cancel()
}

watch([() => props.busy, () => props.ids], cancel)
watch(drag, (state, _, onCleanup) => {
  if (!state) return
  document.addEventListener("keydown", onKey, true)
  onCleanup(() => document.removeEventListener("keydown", onKey, true))
})
</script>

<template>
  <TransitionGroup tag="ol" class="arc-event-order" name="arc-event" aria-label="事件顺序">
    <li v-for="(row, index) in rows" :key="row.id" class="arc-event-row" :data-event-id="row.id"
      :class="{
        'is-dragging': drag?.from === index,
        'drop-before': drag?.to === index && index < drag.from,
        'drop-after': drag?.to === index && index > drag.from,
      }">
      <span class="arc-event-handle" aria-hidden="true" title="拖动调整顺序"
        :class="{ 'can-drag': !busy && ids.length > 1 }"
        @pointerdown="startDrag($event, index)" @pointermove="dragOver" @pointerup="drop"
        @pointercancel="cancel" @lostpointercapture="cancel">
        <GripVertical :size="15" />
      </span>
      <span class="arc-event-index">{{ index + 1 }}</span>
      <span class="arc-event-text" :title="`${row.title} · ${row.time}`">
        <span>{{ row.title }}</span>
        <small>{{ row.time }}</small>
      </span>
      <button type="button" title="上移" aria-label="上移" :disabled="busy || index === 0"
        @click="emit('change', moveArcEvent(ids, row.id, index - 1))">
        <ArrowUp :size="15" />
      </button>
      <button type="button" title="下移" aria-label="下移" :disabled="busy || index === ids.length - 1"
        @click="emit('change', moveArcEvent(ids, row.id, index + 1))">
        <ArrowDown :size="15" />
      </button>
      <button type="button" title="从故事线移出，保留事件" aria-label="移出" :disabled="busy"
        @click="emit('change', toggleId(ids, row.id, false))">
        <X :size="15" />
      </button>
    </li>
  </TransitionGroup>
  <p v-if="!ids.length" class="empty">还没有事件。</p>
</template>

<style scoped>
.arc-event-order { margin: 0; padding: 0; list-style: none; }
.arc-event-row {
  position: relative;
  display: flex;
  align-items: center;
  padding-block: 6px;
  border-bottom: 1px solid var(--line);
  font: 14px/1.4 var(--sans);
}
.arc-event-handle, button { display: grid; place-items: center; flex: none; color: var(--muted); }
.arc-event-handle { align-self: stretch; width: 20px; opacity: .45; }
.arc-event-handle.can-drag { cursor: grab; touch-action: none; user-select: none; opacity: 1; }
.arc-event-index, small { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.arc-event-index { min-width: 1.5em; text-align: center; }
.arc-event-text { flex: 1; min-width: 0; margin-inline: 5px; }
.arc-event-text > * { display: block; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
button { width: 26px; height: 28px; padding: 0; background: transparent; border: 0; border-radius: 6px; }
button:enabled:hover { background: var(--wash); color: var(--ink); }
button:last-child:enabled:hover { color: var(--seal); }
button:focus-visible { outline: 2px solid var(--seal); }
button:disabled { opacity: .35; cursor: default; }
.empty { font-size: 14px; }
.is-dragging { background: var(--wash); opacity: .65; }
.is-dragging .arc-event-handle { cursor: grabbing; }
.drop-before::before, .drop-after::after {
  content: "";
  position: absolute;
  inset-inline: 0;
  height: 2px;
  background: var(--seal);
  pointer-events: none;
}
.drop-before::before { top: -1px; }
.drop-after::after { bottom: -1px; }
@media (prefers-reduced-motion: no-preference) {
  .arc-event-enter-active, .arc-event-move { transition: transform 180ms ease-out; }
  .arc-event-enter-from { transform: translateY(-6px); }
}
</style>
