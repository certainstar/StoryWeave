<script setup lang="ts">
import type { ProjectSummary } from "../../domain/types"
import { isTauri } from "@tauri-apps/api/core"

defineProps<{ item: ProjectSummary; duplicate?: boolean }>()

const emit = defineEmits<{ open: []; openWindow: []; remove: [] }>()
</script>

<template>
  <div class="recent-row">
    <button class="row-main" type="button" :title="item.name" @click="emit('open')">
      <span class="recent-name">{{ item.name }}{{ duplicate ? ` · ${item.id.slice(-6)}` : "" }}</span>
      <span class="ws-meta recent-meta">{{ item.description || "没有简介" }}</span>
    </button>
    <button v-if="isTauri()" class="btn" type="button" @click="emit('openWindow')">在新窗口打开</button>
    <button class="btn danger" type="button" @click.stop="emit('remove')">删除</button>
  </div>
</template>