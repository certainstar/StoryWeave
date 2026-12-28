<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue"
import type { StoryArc } from "../../../domain/types"
import { addArcEvent } from "./inspectorForm"
import { useWorkspace } from "../../../stores/workspace"
import InspectorArcOrder from "./InspectorArcOrder.vue"
import InspectorArcPicker from "./InspectorArcPicker.vue"
import InspectorDelete from "./InspectorDelete.vue"
import InspectorSectionLabel from "./InspectorSectionLabel.vue"
import VocabField from "../../../components/ui/VocabField.vue"
import InspectorTextArea from "./InspectorTextArea.vue"
import InspectorTextField from "./InspectorTextField.vue"

const props = defineProps<{ arc: StoryArc }>()
const store = useWorkspace()
const busy = computed(() => store.arcEventsBusy.includes(props.arc.id))
const fieldset = ref<HTMLFieldSetElement>()

// 禁用表单会让搜索框或排序按钮失焦。保存结束后仅恢复仍在本线的控件。
let previousFocus: HTMLElement | null = null
watch(busy, async pending => {
  if (pending) {
    const active = document.activeElement
    previousFocus = active instanceof HTMLElement && fieldset.value?.contains(active) ? active : null
    return
  }
  await nextTick()
  if (document.activeElement === document.body && previousFocus && fieldset.value?.contains(previousFocus)) {
    previousFocus.focus({ preventScroll: true })
  }
  previousFocus = null
})

async function commit(ids: string[]) {
  if (busy.value || ids === props.arc.eventIds) return false
  return store.setArcEvents(props.arc.id, ids)
}

function add(id: string) {
  return commit(addArcEvent(props.arc.eventIds, id))
}
</script>

<template>
  <h2>{{ arc.title }}</h2>
  <InspectorTextField v-model="arc.title" label="标题" @input="store.scheduleArc(arc.id)" />
  <VocabField
    id="arc-kind"
    v-model="arc.kind"
    vocab-category="arcKinds"
    label="类型"
    variant="inspector"
    :options="store.vocab.arcKinds"
    @change="store.scheduleArc(arc.id)"
  />
  <InspectorTextArea v-model="arc.summary" label="简介" @input="store.scheduleArc(arc.id)" />
  <fieldset ref="fieldset" :key="arc.id" class="arc-events" :disabled="busy" :aria-busy="busy">
    <InspectorSectionLabel text="事件顺序" />
    <InspectorArcOrder :ids="arc.eventIds" :events="store.events" :busy="busy" @change="commit" />
    <InspectorSectionLabel text="待加入事件" />
    <InspectorArcPicker :ids="arc.eventIds" :events="store.events" :busy="busy" :add="add" />
    <InspectorDelete kind="arc" :id="arc.id" message="只删除这条故事线，事件本身保留。" />
  </fieldset>
</template>

<style scoped>
.arc-events { min-width: 0; margin: 0; padding: 0; border: 0; }
</style>