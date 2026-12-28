<script setup lang="ts">
import { ArrowUpRight } from "lucide-vue-next"
import { VIEWS } from "../../domain/types"
import AppIcon from "../../components/ui/AppIcon.vue"
import type { OverviewShortcut } from "./overviewHelpers"

defineProps<{ items: OverviewShortcut[] }>()

const emit = defineEmits<{ run: [index: number] }>()
</script>

<template>
  <div class="overview-links">
    <button
      v-for="(item, index) in items"
      :key="item.label"
      class="overview-link"
      type="button"
      @click="emit('run', index)"
    >
      <AppIcon :name="VIEWS.find(view => view.id === item.view)!.icon" :size="18" />
      <strong>{{ item.label }}</strong>
      <span class="shortcut-value">{{ item.count }}</span>
      <span class="hint">{{ item.hint }}</span>
      <ArrowUpRight :size="15" />
    </button>
  </div>
</template>