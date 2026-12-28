<script setup lang="ts">
import { computed } from "vue"
import { ArrowUpRight } from "lucide-vue-next"
import { KIND_VIEW } from "../../domain/studio"
import { useWorkspace } from "../../stores/workspace"
import { useInspector } from "../shell/inspectorContext"
import { backlinks, type Backlink, type ReferenceKind } from "./backlinks"

const props = defineProps<{ kind: ReferenceKind; id: string }>()
const store = useWorkspace()
const inspector = useInspector()
const groups = computed(() => backlinks(store, props.kind, props.id))

function open(item: Backlink) {
  inspector.close()
  void store.openStudio(item.kind, item.id, item.featureId)
}
</script>

<template>
  <section v-for="group in groups" :key="group.title" :class="{ 'on-page': kind === 'world' }">
    <p class="field-label">{{ group.title }} · {{ group.items.length }}</p>
    <ul v-if="store.enabled(KIND_VIEW[group.items[0].kind])" class="links">
      <li v-for="item in group.items" :key="`${item.id}:${item.featureId ?? ''}`">
        <button class="linkish" type="button" @click="open(item)">
          {{ item.label }} <ArrowUpRight :size="14" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <button v-else class="linkish" type="button" @click="store.showModules()">前往设置启用相关板块</button>
  </section>
</template>

<style scoped>
.on-page { border-top: 1px solid var(--line); }
.on-page .field-label { color: var(--ink); font-size: 14px; }
.linkish { display: inline-flex; align-items: center; gap: 5px; overflow-wrap: anywhere; max-width: 100%; }
.linkish:hover, svg { color: var(--seal); }
svg { flex: none; }
</style>
