<script setup lang="ts">
import { computed, ref } from "vue"
import type { StoryThread } from "../../domain/studio"
import { useWorkspace } from "../../stores/workspace"
import StudioBook from "../world/StudioBook.vue"
import { chapterOptions } from "../world/studioCatalog"
import { chapterIndex, resolved, threadCatalog, threadFilters } from "./threadCatalog"
import ThreadSteps from "./ThreadSteps.vue"

const store = useWorkspace()
const query = ref("")
const filter = ref("")
const chapters = computed(() => chapterOptions(store.chapters))
const index = computed(() => chapterIndex(chapters.value))
const groups = computed(() => threadCatalog(store.threads, index.value, query.value, filter.value))
const openCount = computed(() => store.threads.filter(thread => !resolved(thread, index.value)).length)

function create(): StoryThread {
  return { id: "", title: "", notes: "", steps: [] }
}
</script>

<template>
  <StudioBook v-model:query="query" v-model:filter="filter" kind="thread" :entries="store.threads"
    :create="create" :groups="groups" :filters="threadFilters" :meta="`${store.threads.length} 条伏笔 · ${openCount} 条未回收`"
    search-label="搜索伏笔、章节或备注" delete-message="埋设、推进和回收记录将一并删除，章节正文不受影响。"
    v-slot="{ entry, save }">
    <textarea v-model="entry.notes" rows="3" class="sw-textarea" aria-label="伏笔说明"
      placeholder="线索是什么？准备在何处揭晓？" @input="save"></textarea>
    <ThreadSteps :key="entry.id" :thread="entry" :chapters="chapters" :index="index" @change="save" />
  </StudioBook>
</template>

<style scoped>
textarea { font: 16px/1.85 var(--serif); padding: 12px 16px; }
textarea::placeholder { color: var(--muted); }
</style>
