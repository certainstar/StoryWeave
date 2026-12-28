<script setup lang="ts">
import { computed, ref, watch } from "vue"
import SwCombobox from "../../components/ui/SwCombobox.vue"
import type { WorldEntry } from "../../domain/studio"
import { useWorkspace } from "../../stores/workspace"
import { categories, chapterOptions, worldCatalog, worldCategories } from "./studioCatalog"
import StudioBook from "./StudioBook.vue"
import StudioBacklinks from "./StudioBacklinks.vue"
import WorldLinks from "./WorldLinks.vue"

const store = useWorkspace()
const query = ref("")
const filter = ref("")
const options = computed(() => worldCategories(store.worlds))
const filters = computed(() => [
  { value: "", label: "全部分类" },
  ...options.value.map(label => ({ value: label, label })),
])
const groups = computed(() => worldCatalog(store.worlds, query.value, filter.value))
const characters = computed(() => store.characters.map(person => ({ value: person.id, label: person.name })))
const chapters = computed(() => chapterOptions(store.chapters))

watch(options, values => {
  if (filter.value && !values.includes(filter.value)) filter.value = ""
})

function create(): WorldEntry {
  return { id: "", title: "", category: filter.value || categories[0], body: "", characterIds: [], chapterIds: [] }
}
</script>

<template>
  <StudioBook v-model:query="query" v-model:filter="filter" kind="world" :entries="store.worlds"
    :create="create" :groups="groups" :filters="filters" :meta="`${store.worlds.length} 条设定`"
    search-label="搜索标题、分类或正文" delete-message="人物、章节和地图标记将保留，设定正文无法恢复。"
    v-slot="{ entry, save }">
    <div :key="entry.id">
      <div class="category">
        <label for="world-category">分类</label>
        <SwCombobox id="world-category" :model-value="entry.category" :options="options"
          placeholder="选择或输入分类" @update:model-value="entry.category = $event; save()" />
      </div>
      <textarea v-model="entry.body" rows="8" aria-label="设定正文" placeholder="写下这条设定的来历、细节与影响…"
        @input="save"></textarea>
      <WorldLinks kind="character" :options="characters" :ids="entry.characterIds"
        @change="entry.characterIds = $event; save()" />
      <WorldLinks kind="chapter" :options="chapters" :ids="entry.chapterIds"
        @change="entry.chapterIds = $event; save()" />
      <StudioBacklinks kind="world" :id="entry.id" />
    </div>
  </StudioBook>
</template>

<style scoped>
.category { display: grid; grid-template-columns: auto minmax(0, 15em); align-items: center; gap: 12px; }
.category label { color: var(--muted); }
.category :deep(.sw-combobox-input) { padding-block: 6px; }
textarea {
  display: block; resize: vertical; width: 100%; min-height: 10em; margin: 16px 0; border: 0;
  padding: 0 3px; font: 17px/2 var(--serif); letter-spacing: .025em;
  background: repeating-linear-gradient(transparent 0 calc(2em - 1px), color-mix(in srgb, var(--line) 65%, transparent) calc(2em - 1px) 2em);
}
textarea::placeholder { color: var(--muted); }
</style>
