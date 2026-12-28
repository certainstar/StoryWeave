<script setup lang="ts">
import { GripVertical } from "lucide-vue-next"
import type { Chapter } from "../../domain/types"

defineProps<{
  chapter: Chapter
  compact: boolean
  selected: boolean
  dragging: boolean
}>()

const emit = defineEmits<{
  select: []
  dragStart: []
  dragEnd: []
  drop: []
}>()
</script>

<template>
  <button
    type="button"
    :data-id="chapter.id"
    draggable="true"
    :class="[compact ? 'chapter-row' : 'chapter-card', { 'is-dragging': dragging }]"
    :aria-current="selected"
    @click="!$event.ctrlKey && emit('select')"
    @dragstart="emit('dragStart')"
    @dragend="emit('dragEnd')"
    @dragover.prevent
    @drop.prevent="emit('drop')"
  >
    <span v-if="compact" class="chapter-grip" title="拖动排序，或按 Alt + ↑ / ↓ 移动" aria-hidden="true">
      <GripVertical :size="15" />
    </span>
    <span class="chapter-index">第 {{ chapter.sortOrder }} 章</span>
    <strong :title="chapter.title">{{ chapter.title }}</strong>
    <template v-if="compact">
      <span class="chapter-summary" :title="chapter.summary">{{ chapter.summary }}</span>
      <span class="chapter-status" :title="chapter.status">{{ chapter.status }}</span>
    </template>
    <span v-else class="lede">{{ chapter.status }} · {{ chapter.summary || "没有摘要" }}</span>
  </button>
</template>