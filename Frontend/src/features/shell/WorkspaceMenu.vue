<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, useTemplateRef, watch } from "vue"
import { fit, usePositioning, viewport, type MenuItem, type Point } from "./floatingMenu"

const props = defineProps<{
  items: MenuItem[]
  anchor: HTMLElement | Point
  label: string
  grid?: boolean
  startAtEnd?: boolean
}>()
const emit = defineEmits<{ close: [] }>()
const menu = useTemplateRef("menu")
const previous = document.activeElement

function place() {
  const el = menu.value
  if (!el) return
  const bounds = viewport()
  const width = bounds.right - bounds.left
  const height = bounds.bottom - bounds.top
  // 触控板捏合改变可见视口，但不会触发 CSS 的宽高媒体查询。
  el.classList.toggle("is-compact", props.grid && (height < 390 || width < 258))
  el.style.maxWidth = `${width}px`
  el.style.maxHeight = `${height}px`
  const size = el.getBoundingClientRect()
  const anchor = props.anchor instanceof HTMLElement
    ? props.anchor.getBoundingClientRect()
    : new DOMRect(props.anchor.x, props.anchor.y, 0, 0)
  const gap = props.grid ? 10 : 2
  const above = anchor.top - bounds.top
  const below = bounds.bottom - anchor.bottom
  const left = anchor.left - bounds.left
  const right = bounds.right - anchor.right
  let x = right >= left ? anchor.left : anchor.right - size.width
  let y = below >= above ? anchor.bottom + gap : anchor.top - gap - size.height
  if (props.grid && Math.max(above, below) < size.height + gap) {
    if (Math.max(left, right) >= size.width + gap) {
      x = right >= left ? anchor.right + gap : anchor.left - gap - size.width
      y = anchor.top + (anchor.height - size.height) / 2
    } else {
      el.style.maxHeight = `${Math.max(1, Math.max(above, below) - gap)}px`
      y = below >= above ? anchor.bottom + gap : bounds.top
    }
  }
  const point = fit({ x, y }, el.getBoundingClientRect(), bounds)
  el.style.left = `${point.x}px`
  el.style.top = `${point.y}px`
}

// 先让按钮完成窗口限位，再按其实际位置测量浮层。
usePositioning(() => menu.value, () => void nextTick(place))

function focusItem(index: number) {
  const buttons = menu.value?.querySelectorAll("button")
  if (!buttons?.length) return
  const button = buttons[(index + buttons.length) % buttons.length]
  button.focus({ preventScroll: true })
  button.scrollIntoView({ block: "nearest", inline: "nearest" })
}

function close(restore: boolean) {
  emit("close")
  if (!restore) return
  const target = props.anchor instanceof HTMLElement ? props.anchor : previous
  if (target instanceof HTMLElement) target.focus({ preventScroll: true })
}

function onKey(event: KeyboardEvent) {
  if (event.key === "Tab") {
    close(true)
    return
  }
  if (event.key === "Escape") {
    event.preventDefault()
    close(true)
    return
  }
  const index = Array.from(menu.value?.children ?? []).indexOf(event.target as Element)
  const columns = props.grid ? 3 : 1
  const destinations: Record<string, number> = {
    ArrowUp: index - columns, ArrowDown: index + columns,
    ArrowLeft: index - 1, ArrowRight: index + 1,
    Home: 0, End: -1,
  }
  if (!(event.key in destinations)) return
  event.preventDefault()
  focusItem(destinations[event.key])
}

function outside(event: Event) {
  const target = event.target as Node
  if (menu.value?.contains(target)) return
  if (props.anchor instanceof HTMLElement && props.anchor.contains(target)) return
  close(false)
}

function run(item: MenuItem) {
  close(true)
  void item.run()
}

function reset() {
  place()
  focusItem(props.startAtEnd ? -1 : 0)
}
watch(() => props.anchor, reset, { flush: "post" })
onMounted(() => {
  reset()
  document.addEventListener("pointerdown", outside, true)
  document.addEventListener("focusin", outside, true)
})
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", outside, true)
  document.removeEventListener("focusin", outside, true)
})
</script>

<template>
  <div
    ref="menu"
    role="menu"
    :aria-label="label"
    :class="grid ? 'create-menu' : 'workspace-menu'"
    @keydown.stop="onKey"
    @contextmenu.prevent.stop
  >
    <button
      v-for="(item, index) in items"
      :key="index"
      :class="grid ? 'create-item' : 'workspace-menu-item'"
      type="button"
      role="menuitem"
      tabindex="-1"
      @click="run(item)"
    >
      <span v-if="item.hint" class="create-hint">{{ item.hint }}</span>
      <span>{{ item.label }}</span>
    </button>
  </div>
</template>
