<script setup lang="ts">
import { computed } from "vue"
import type { Character } from "../../domain/types"
import { useInspector } from "../shell/inspectorContext"

const props = defineProps<{
  character: Character
  compact: boolean
  selected: boolean
}>()

const aliases = computed(() => props.character.aliases.join("、"))
const emit = defineEmits<{ select: [] }>()
const inspector = useInspector()

function openDetail() {
  emit("select")
  inspector.open()
}
</script>

<template>
  <button
    class="surface-no-select"
    :class="compact ? 'roster-row' : 'char-card'"
    type="button"
    :aria-current="selected"
    @click="!$event.ctrlKey && emit('select')"
    @keydown.enter.prevent="openDetail"
    @dblclick.prevent="openDetail"
  >
    <template v-if="compact">
      <strong :title="character.name">{{ character.name }}</strong>
      <span class="roster-aliases" :title="aliases">{{ aliases || "—" }}</span>
      <span :title="character.role">{{ character.role || "—" }}</span>
      <span :title="character.status">{{ character.status || "—" }}</span>
      <span class="roster-goal" :title="character.goal">{{ character.goal || "—" }}</span>
    </template>
    <template v-else>
      <div>
        <strong>{{ character.name }}</strong>
        <p class="lede">{{ character.role || "未填写身份" }} · {{ character.status }}</p>
      </div>
      <span class="ws-meta">目标</span>
      <p class="ws-meta">{{ character.goal || "未填写" }}</p>
    </template>
  </button>
</template>