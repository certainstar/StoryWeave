<script setup lang="ts">
import { ref, useId, watch } from "vue"
import { isStoryDate } from "../../../domain/storyDate"

const props = defineProps<{ label: string; modelValue?: string | null }>()
const emit = defineEmits<{ "update:modelValue": [value: string | null]; change: [] }>()
const id = useId()
const draft = ref(props.modelValue ?? "")
const invalid = ref(false)

watch(() => props.modelValue, value => {
  draft.value = value ?? ""
  invalid.value = false
})

// 编辑完整日期途中也会经过合法的四位年份，不把中间值写入自动保存队列。
function commit() {
  draft.value = draft.value.trim()
  invalid.value = !!draft.value && !isStoryDate(draft.value)
  if (invalid.value || draft.value === (props.modelValue ?? "")) return
  emit("update:modelValue", draft.value || null)
  emit("change")
}
</script>

<template>
  <label class="field-label" :for="id">{{ label }}（可选）</label>
  <input
    :id="id" v-model="draft" type="text" placeholder="YYYY 或 YYYY-MM-DD"
    :aria-invalid="invalid" :aria-describedby="invalid ? `${id}-error` : undefined"
    @input="invalid = false" @change="commit" @keydown.enter="!$event.isComposing && ($event.target as HTMLInputElement).blur()"
  >
  <small v-if="invalid" :id="`${id}-error`" role="alert">
    日期未保存。请填写有效年份或完整日期，如 1990 或 1990-05-12。
  </small>
</template>

<style scoped>
small { color: var(--seal); }
</style>
