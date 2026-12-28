<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue"
import AppIcon from "../../components/ui/AppIcon.vue"
import type { ViewIconId } from "../../domain/types"
import { viewForKind } from "../../domain/studio"
import { useWorkspace } from "../../stores/workspace"
import { groupSearchHits } from "./searchHelpers"

const store = useWorkspace()
const query = ref("")
const root = ref<HTMLElement | null>(null)
let searchTimer = 0

const kindIcon: Record<string, ViewIconId> = {
  character: "users",
  event: "calendar-clock",
  arc: "layers",
  chapter: "book-open",
  note: "sticky-note",
  relation: "git-branch",
  world: "globe",
  thread: "route",
  map: "map",
}

const groups = computed(() => groupSearchHits(store.searchHits))
const total = computed(() => store.searchHits.length)
const open = computed(() => store.searchOpen && (query.value.trim().length > 0 || total.value > 0))

function onSearch() {
  store.searchOpen = true
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => {
    void store.search(query.value)
  }, 280)
}

function close() {
  window.clearTimeout(searchTimer)
  void store.search("")
  store.searchOpen = false
  query.value = ""
}

function openHit(kind: string, id: string) {
  const view = viewForKind(kind)
  if (!view) return
  close()
  if (kind === "world" || kind === "map" || kind === "thread") void store.openStudio(kind, id)
  else if (kind === "character" || kind === "event" || kind === "arc" || kind === "chapter" || kind === "note" || kind === "relation") {
    void store.select({ kind, id }, view)
  }
}

function onDocumentClick(event: MouseEvent) {
  if (!store.searchOpen || !root.value) return
  if (!root.value.contains(event.target as Node)) close()
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && store.searchOpen) {
    event.preventDefault()
    close()
  }
}

onMounted(() => {
  document.addEventListener("click", onDocumentClick)
  document.addEventListener("keydown", onKeydown)
})

onUnmounted(() => {
  document.removeEventListener("click", onDocumentClick)
  document.removeEventListener("keydown", onKeydown)
  window.clearTimeout(searchTimer)
})
</script>

<template>
  <div ref="root" class="search-wrap" data-tour="search">
    <div class="search-field">
      <AppIcon class="search-icon" name="search" :size="16" />
      <input
        v-model="query"
        class="search"
        type="search"
        placeholder="搜索当前项目"
        aria-label="搜索当前项目已启用的板块"
        aria-controls="search-results"
        :aria-expanded="open"
        autocomplete="off"
        @input="onSearch"
        @focus="onSearch"
      >
      <button
        v-if="query"
        class="search-clear"
        type="button"
        aria-label="清空搜索"
        @click="query = ''; onSearch()"
      >
        <AppIcon name="close" :size="14" />
      </button>
    </div>
    <Transition name="search-drop">
      <div v-if="open" id="search-results" class="search-results" role="listbox" :aria-label="`共 ${total} 条结果`">
        <p v-if="!total" class="search-empty">
          笺上无字与此相应，不妨换个意象再寻。
        </p>
        <section v-for="group in groups" :key="group.kind" class="search-group">
          <h3 class="search-group-label">
            <AppIcon v-if="kindIcon[group.kind]" :name="kindIcon[group.kind]" :size="14" />
            {{ group.label }} · {{ group.hits.length }}
          </h3>
          <button
            v-for="hit in group.hits"
            :key="`${hit.kind}:${hit.id}`"
            type="button"
            role="option"
            @click="openHit(hit.kind, hit.id)"
          >
            <span class="search-hit-title">{{ hit.title }}</span>
          </button>
        </section>
      </div>
    </Transition>
  </div>
</template>