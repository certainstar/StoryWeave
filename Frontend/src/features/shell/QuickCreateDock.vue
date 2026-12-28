<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue"
import { useRoute } from "vue-router"
import type { ViewId } from "../../domain/types"
import { useWorkspace } from "../../stores/workspace"
import { createActions } from "./createActions"
import { fit, usePositioning, viewport, type Point } from "./floatingMenu"
import WorkspaceMenu from "./WorkspaceMenu.vue"

const DOCK_POS_KEY = "storyweave.create-dock-pos"

const store = useWorkspace()
const route = useRoute()
const open = ref(false)
const fab = useTemplateRef("fab")
const startAtEnd = ref(false)
const pos = ref<Point>()
let custom = loadPosition()
const drag = ref({
  pointerId: -1,
  moved: false,
  offsetX: 0,
  offsetY: 0,
  startX: 0,
  startY: 0,
})

const actions = computed(() => createActions(store, route.name as ViewId))

const dockStyle = computed(() => {
  if (!pos.value) return undefined
  return {
    left: `${pos.value.x}px`,
    top: `${pos.value.y}px`,
    right: "auto",
    bottom: "auto",
  }
})

usePositioning(() => fab.value, () => {
  const rect = fab.value?.getBoundingClientRect()
  if (!rect || (drag.value.pointerId >= 0 && drag.value.moved)) return
  const bounds = viewport()
  pos.value = fit(custom ?? {
    x: bounds.right - rect.width - 16,
    y: bounds.bottom - rect.height - 16,
  }, rect, bounds)
})

function loadPosition(): Point | undefined {
  try {
    const raw = localStorage.getItem(DOCK_POS_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as { x?: number; y?: number }
    if (typeof parsed.x === "number" && typeof parsed.y === "number" && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
      return { x: parsed.x, y: parsed.y }
    }
  } catch {
    /* 忽略 */
  }
}

function onFabPointerDown(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary || !pos.value) return
  drag.value = {
    pointerId: event.pointerId,
    moved: false,
    offsetX: event.clientX - pos.value.x,
    offsetY: event.clientY - pos.value.y,
    startX: event.clientX,
    startY: event.clientY,
  }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function onFabPointerMove(event: PointerEvent) {
  if (drag.value.pointerId !== event.pointerId || !pos.value) return
  const dx = event.clientX - drag.value.startX
  const dy = event.clientY - drag.value.startY
  if (!drag.value.moved && Math.hypot(dx, dy) < 7) return
  drag.value.moved = true
  open.value = false
  pos.value = fit({
    x: event.clientX - drag.value.offsetX,
    y: event.clientY - drag.value.offsetY,
  }, (event.currentTarget as HTMLElement).getBoundingClientRect())
}

function onFabPointerUp(event: PointerEvent) {
  if (drag.value.pointerId !== event.pointerId) return
  drag.value.pointerId = -1
  if (!drag.value.moved || !pos.value) return
  custom = fit(pos.value, (event.currentTarget as HTMLElement).getBoundingClientRect())
  pos.value = custom
  try {
    localStorage.setItem(DOCK_POS_KEY, JSON.stringify(custom))
  } catch {
    /* 存储不可用时保留本次会话的锚点。 */
  }
}

function toggle(event: MouseEvent) {
  if (event.detail && drag.value.moved) return
  startAtEnd.value = false
  open.value = !open.value
}

function openFromKey(end: boolean) {
  startAtEnd.value = end
  open.value = true
}

watch(() => route.fullPath, () => { open.value = false })
</script>

<template>
  <div
    v-if="actions.length"
    class="create-dock"
    :class="{ 'is-dragging': drag.pointerId >= 0 && drag.moved }"
    :style="dockStyle"
  >
    <button
      ref="fab"
      data-tour="create"
      class="create-fab"
      type="button"
      :aria-expanded="open"
      aria-haspopup="menu"
      aria-label="新建（可拖动）"
      @click="toggle"
      @keydown.down.prevent.stop="openFromKey(false)"
      @keydown.up.prevent.stop="openFromKey(true)"
      @pointerdown="onFabPointerDown"
      @pointermove="onFabPointerMove"
      @pointerup="onFabPointerUp"
      @pointercancel="onFabPointerUp"
      @lostpointercapture="onFabPointerUp"
    >
      <span class="create-fab-glyph">{{ open ? "收起" : "新建" }}</span>
    </button>
    <WorkspaceMenu
      v-if="open && fab"
      :anchor="fab"
      :items="actions"
      :start-at-end="startAtEnd"
      label="快捷新建"
      grid
      @close="open = false"
    />
  </div>
</template>