<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from "vue"
import { Check } from "lucide-vue-next"
import AppIcon from "./AppIcon.vue"
import { useChoiceMenu } from "./useChoiceMenu"

const props = withDefaults(
  defineProps<{
    modelValue: string
    options: readonly string[]
    id?: string
    disabled?: boolean
    placeholder?: string
    ariaLabel?: string
    maxlength?: number
  }>(),
  { placeholder: "选择或输入", disabled: false, maxlength: 24 },
)

const emit = defineEmits<{ "update:modelValue": [value: string] }>()

const open = ref(false)
const root = useTemplateRef("root")
const input = useTemplateRef("input")
const menu = useTemplateRef("menu")
const listId = `vocab-${useId()}`
const draft = ref(props.modelValue)
const activeIndex = ref(-1)
const { revealActive } = useChoiceMenu(root, menu, open, activeIndex)

const filtered = computed(() => {
  const q = draft.value.trim().toLowerCase()
  if (!q || draft.value === props.modelValue) return props.options
  return props.options.filter((item) => item.toLowerCase().includes(q))
})

watch(
  () => props.modelValue,
  (value) => {
    draft.value = value
  },
)

function showMenu() {
  if (props.disabled) return
  open.value = true
  activeIndex.value = filtered.value.indexOf(draft.value)
  revealActive()
}

function toggleMenu() {
  if (open.value) open.value = false
  else {
    input.value?.focus({ preventScroll: true })
    showMenu()
  }
}

function pick(value: string) {
  draft.value = value
  if (value !== props.modelValue) emit("update:modelValue", value)
  open.value = false
}

function commitDraft() {
  pick(draft.value.trim() || props.modelValue)
}

function onInput(event: Event) {
  draft.value = (event.target as HTMLInputElement).value
  open.value = true
  activeIndex.value = -1
  if (menu.value) menu.value.scrollTop = 0
}

function onKey(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === "Escape" && (open.value || draft.value !== props.modelValue)) {
    event.preventDefault()
    event.stopPropagation()
    open.value = false
    draft.value = props.modelValue
    return
  }
  if (!open.value && ["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) {
    event.preventDefault()
    showMenu()
    return
  }
  if (!open.value) return
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault()
    const last = filtered.value.length - 1
    activeIndex.value = event.key === "ArrowDown" ? Math.min(last, activeIndex.value + 1)
      : activeIndex.value < 0 ? last : Math.max(0, activeIndex.value - 1)
    revealActive()
  }
  if (event.key === "Enter") {
    event.preventDefault()
    const item = filtered.value[activeIndex.value]
    if (item) pick(item)
    else commitDraft()
  }
}
</script>

<template>
  <div ref="root" class="sw-combobox" :class="{ 'is-open': open, 'is-disabled': disabled }">
    <div class="sw-combobox-field">
      <input
        ref="input"
        :id="id"
        class="sw-combobox-input"
        type="text"
        :value="draft"
        :disabled="disabled"
        :maxlength="maxlength"
        :placeholder="placeholder"
        :aria-label="ariaLabel"
        autocomplete="off"
        role="combobox"
        :aria-expanded="open"
        :aria-controls="open ? listId : undefined"
        :aria-activedescendant="open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined"
        aria-autocomplete="list"
        @input="onInput"
        @focus="showMenu"
        @blur="commitDraft"
        @keydown="onKey"
      >
      <button type="button" tabindex="-1" class="sw-combobox-toggle" :disabled="disabled" aria-label="展开列表" @mousedown.prevent @click="toggleMenu">
        <AppIcon name="chevron-down" :size="16" />
      </button>
    </div>
    <Teleport to="body">
      <ul v-if="open" ref="menu" :id="listId" class="sw-select-menu is-compact" role="listbox"
        :aria-label="ariaLabel" @mousedown.prevent>
        <li v-for="(option, index) in filtered" :key="option" :id="`${listId}-${index}`"
          role="option" class="sw-select-option"
          :class="{ 'is-on': option === modelValue, 'is-active': index === activeIndex }"
          :aria-selected="option === modelValue" @click="pick(option)" @mousemove="activeIndex = index">
          <span class="sw-select-value" :title="option">{{ option }}</span>
          <Check v-if="option === modelValue" :size="15" aria-hidden="true" />
        </li>
        <li v-if="!filtered.length" role="option" aria-disabled="true" class="sw-combobox-empty">
          {{ draft.trim() ? `回车使用「${draft.trim()}」` : "输入自定义词条" }}
        </li>
      </ul>
    </Teleport>
  </div>
</template>