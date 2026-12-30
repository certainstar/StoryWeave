<script setup lang="ts">
import { computed, ref, useId, useTemplateRef } from "vue"
import { Check } from "lucide-vue-next"
import AppIcon from "./AppIcon.vue"
import { useChoiceMenu } from "./useChoiceMenu"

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
    // 原生模态对话框之外的内容会被屏蔽，菜单须挂载到对话框内部。
    menuTarget?: HTMLElement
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

const { revealActive } = useChoiceMenu(root, menu, open, activeIndex)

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

function onKey(event: KeyboardEvent) {
  if (props.disabled || event.isComposing || event.keyCode === 229) return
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
      <span class="sw-select-value" :title="selected?.label" :class="{ 'is-placeholder': !selected }">{{ selected?.label ?? placeholder }}</span>
      <small v-if="selected?.detail">{{ selected.detail }}</small>
      <AppIcon name="chevron-down" :size="16" class="sw-select-chevron" />
    </button>
    <Teleport :to="menuTarget ?? 'body'">
      <ul v-if="open" :id="listId" ref="menu" class="sw-select-menu is-compact"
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