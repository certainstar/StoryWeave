<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue"
import { useRoute, useRouter } from "vue-router"
import AppIcon from "../../components/ui/AppIcon.vue"
import { useWorkspace } from "../../stores/workspace"

export type SettingsSectionId =
  | "theme"
  | "modules"
  | "draft"
  | "data"
  | "snapshots"
  | "shortcuts"
  | "plugins"
  | "model"
  | "danger"

type Section = {
  id: SettingsSectionId
  label: string
  keywords: string
  icon: "palette" | "settings" | "folder-open" | "copy" | "search" | "layers" | "book-open" | "close" | "layout-dashboard"
}

const props = defineProps<{ sections: Section[] }>()

const route = useRoute()
const router = useRouter()
const store = useWorkspace()
const query = ref("")
const active = computed(() => props.sections.find(item => item.id === route.query.section)?.id ?? "theme")
const stage = useTemplateRef("stage")
watch(active, () => {
  if (stage.value) stage.value.scrollTop = 0
}, { flush: "post" })

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return props.sections
  return props.sections.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.keywords.toLowerCase().includes(q) ||
      item.id.includes(q),
  )
})

function back() {
  void router.push({ name: "overview", params: { id: store.project?.id } })
}

function pick(id: SettingsSectionId) {
  void router.replace({ query: { ...route.query, section: id } })
}
</script>

<template>
  <div class="settings-layout">
    <aside class="settings-rail" aria-label="设置分类">
      <div class="settings-rail-heading">
        <h1 class="settings-rail-title">
          <span class="settings-rail-emblem"><AppIcon name="settings" :size="19" /></span>
          设置
        </h1>
        <button class="settings-back-btn" type="button" @click="back">
          <AppIcon name="chevron-left" :size="16" />
          返回工作台
        </button>
      </div>
      <label class="settings-search-wrap">
        <AppIcon name="search" :size="17" class="settings-search-icon" />
        <input
          id="settings-search"
          v-model="query"
          class="settings-search"
          type="search"
          aria-label="搜索设置"
          placeholder="搜索设置…"
          autocomplete="off"
        >
      </label>
      <nav class="settings-rail-list">
        <button
          v-for="item in filtered"
          :key="item.id"
          type="button"
          class="settings-rail-item"
          :class="{ 'is-on': active === item.id }"
          :aria-current="active === item.id ? 'page' : undefined"
          @click="pick(item.id)"
        >
          <AppIcon :name="item.icon" :size="17" :stroke-width="1.75" />
          <span>{{ item.label }}</span>
        </button>
        <p v-if="!filtered.length" class="empty settings-search-empty">没有匹配的设置项。</p>
      </nav>
    </aside>
    <div ref="stage" class="settings-stage">
      <slot :active="active" />
    </div>
  </div>
</template>