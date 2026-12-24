<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from "vue"
import { Check } from "lucide-vue-next"
import AppIcon from "./AppIcon.vue"

type Option = { value: string; label: string; detail?: string; disabled?: boolean }

const props = withDefaults(
  defineProps<{
    modelValue: string
    options: readonly (string | Option)[]
    compact?: boolean
    id?: string
    disabled?: boolean
    placeholder?: string
    ariaLabel?: string
  }>(),
  { placeholder: "请选择", disabled: false },
)

const emit = defineEmits<{ "update:modelValue": [value: string] }>()

const open = ref(false)
const root = useTemplateRef("root")
const menu = useTemplateRef("menu")
const listId = `sw-select-${useId()}`
const activeIndex = ref(-1)
const items = computed(() => props.options.map((item): Option =>
  typeof item === "string" ? { value: item, label: item } : item))
const selected = computed(() => items.value.find(item => item.value === props.modelValue))

function revealActive() {
  void nextTick(() => {
    const list = menu.value
    const item = list?.children[activeIndex.value] as HTMLElement | undefined
    if (!list || !item) return
    if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop
    else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight
  })
}

function toggle() {
  if (props.disabled) return
  open.value = !open.value
  if (open.value) {
    const idx = items.value.findIndex(item => item === selected.value && !item.disabled)
    activeIndex.value = idx >= 0 ? idx : items.value.findIndex(item => !item.disabled)
    revealActive()
  }
}

function pick(item?: Option) {
  if (!item || item.disabled) return
  emit("update:modelValue", item.value)
  open.value = false
}

watch(open, (shown, _, cleanup) => {
  const list = menu.value
  const anchor = root.value
  if (!shown || !list || !anchor) return
  function dismiss(event: Event) {
    const target = event.target as Node
    if (!anchor?.contains(target) && !list?.contains(target)) open.value = false
  }
  document.addEventListener("pointerdown", dismiss, true)
  document.addEventListener("focusin", dismiss)
  cleanup(() => {
    document.removeEventListener("pointerdown", dismiss, true)
    document.removeEventListener("focusin", dismiss)
  })
  if (!props.compact) return

  // 紧凑菜单浮在可滚动面板外，优先向下展开，靠近窗口底部时向上展开。
  const rect = anchor.getBoundingClientRect()
  const width = Math.min(Math.max(rect.width, 156), window.innerWidth - 16)
  const below = window.innerHeight - rect.bottom - 14
  const above = rect.top - 14
  list.style.width = `${width}px`
  list.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`
  const flip = list.offsetHeight > below && above > below
  list.style.maxHeight = `${Math.min(280, flip ? above : below)}px`
  if (flip) list.style.bottom = `${window.innerHeight - rect.top + 6}px`
  else list.style.top = `${rect.bottom + 6}px`
  const close = (event: Event) => {
    if (event.target !== list) open.value = false
  }
  window.addEventListener("resize", close)
  window.addEventListener("scroll", close, true)
  cleanup(() => {
    window.removeEventListener("resize", close)
    window.removeEventListener("scroll", close, true)
  })
}, { flush: "post" })

function onKey(event: KeyboardEvent) {
  if (props.disabled || event.isComposing) return
  if (!open.value) {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
      event.preventDefault()
      toggle()
    }
    return
  }
  if (event.key === "Escape") {
    event.preventDefault()
    event.stopPropagation()
    open.value = false
    return
  }
  if (event.key === "Tab") open.value = false
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault()
    const step = event.key === "ArrowDown" ? 1 : -1
    let index = activeIndex.value + step
    while (items.value[index]?.disabled) index += step
    if (items.value[index]) {
      activeIndex.value = index
      revealActive()
    }
  }
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault()
    pick(items.value[activeIndex.value])
  }
}
</script>

<template>
  <div
    ref="root"
    class="sw-select-root"
    :class="{ 'is-open': open, 'is-disabled': disabled, 'is-compact': compact }"
  >
    <button
      :id="id"
      type="button"
      class="sw-select-trigger"
      :disabled="disabled"
      role="combobox"
      :aria-label="ariaLabel"
      :aria-controls="open ? listId : undefined"
      :aria-activedescendant="open && activeIndex >= 0 ? `${listId}-opt-${activeIndex}` : undefined"
      aria-haspopup="listbox"
      :aria-expanded="open"
      @click="toggle"
      @keydown="onKey"
    >
      <slot name="icon" />
      <span class="sw-select-value" :class="{ 'is-placeholder': !selected }">{{ selected?.label ?? placeholder }}</span>
      <small v-if="selected?.detail">{{ selected.detail }}</small>
      <AppIcon name="chevron-down" :size="16" class="sw-select-chevron" />
    </button>
    <Teleport to="body" :disabled="!compact">
      <ul v-if="open" :id="listId" ref="menu" class="sw-select-menu" :class="{ 'is-compact': compact }"
        role="listbox" :aria-label="ariaLabel" @mousedown.prevent>
        <li v-for="(item, index) in items" :id="`${listId}-opt-${index}`" :key="item.value"
          role="option" class="sw-select-option"
          :class="{ 'is-on': item === selected, 'is-active': index === activeIndex }"
          :aria-selected="item === selected" :aria-disabled="item.disabled"
          @mousemove="!item.disabled && (activeIndex = index)" @click="pick(item)">
          <span class="sw-select-check" aria-hidden="true"><Check v-if="item === selected" :size="15" /></span>
          <span class="sw-select-value" :title="item.label">{{ item.label }}</span>
          <small v-if="item.detail">{{ item.detail }}</small>
        </li>
      </ul>
    </Teleport>
  </div>
</template>