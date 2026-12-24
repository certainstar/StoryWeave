<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue"
import { useRoute, useRouter } from "vue-router"
import AppIcon from "../../components/ui/AppIcon.vue"
import UiTooltip from "../../components/ui/UiTooltip.vue"
import { VIEWS, type ViewId } from "../../domain/types"
import RelationCreateModal from "../graph/RelationCreateModal.vue"
import SettingsLayout from "../settings/SettingsLayout.vue"
import { useWorkspace, type Selection } from "../../stores/workspace"
import InspectorPanel from "./InspectorPanel.vue"
import { provideInspector } from "./inspectorContext"
import QuickCreateDock from "./QuickCreateDock.vue"
import SaveStatus from "./SaveStatus.vue"
import TopSearch from "./TopSearch.vue"
import { handleViewShortcut, viewShortcutLabel } from "./viewShortcuts"
import WorkspaceMenu from "./WorkspaceMenu.vue"
import { provideWorkspaceMenu } from "./workspaceContextMenu"

const store = useWorkspace()
const route = useRoute()
const router = useRouter()
const navExpanded = ref(window.innerWidth > 900)
const inspectorOpen = ref(false)
const detailTarget = ref<Selection>(null)
const panelTarget = computed(() => detailTarget.value ?? store.selection)
const { menu, close: closeMenu, background, suppressNavigation, handleMenuKey } = provideWorkspaceMenu(inspect)

const nav = VIEWS
const current = computed(() => String(route.name ?? ""))
const isSettings = computed(() => current.value === "settings")

const shellClass = computed(() => ({
  "is-nav-collapsed": !navExpanded.value,
  "is-nav-expanded": navExpanded.value,
  "is-inspector-open": inspectorOpen.value,
}))

function onResize() {
  navExpanded.value = window.innerWidth > 900
}

async function ensureProject(id: string) {
  if (store.project?.id === id) return
  try {
    if (!await store.loadProject(id)) await router.replace({ name: "home" })
  } catch {
    await router.replace({ name: "home" })
  }
}

function onGlobalKey(event: KeyboardEvent) {
  if (isSettings.value || event.defaultPrevented || handleMenuKey(event)) return
  handleViewShortcut(event, (view) => store.select(null, view))
}

function closeInspector() {
  inspectorOpen.value = false
  detailTarget.value = null
}

function openInspector() {
  inspectorOpen.value = true
}

// 只查看详情时不调用 store.select：它会触发离开草稿策略并切换编辑器。
function inspect(target: NonNullable<Selection>) {
  closeMenu()
  store.confirm = null
  detailTarget.value = target
  openInspector()
}

function toggleInspector() {
  if (inspectorOpen.value) closeInspector()
  else openInspector()
}

provideInspector({
  open: openInspector,
  close: closeInspector,
  toggle: toggleInspector,
  inspect,
})

function onWorkspacePointerDown(event: PointerEvent) {
  if (!inspectorOpen.value || event.button !== 0 || event.ctrlKey) return
  const target = event.target as HTMLElement
  if (target.closest(".inspector")) return
  if (target.closest(".topbar")) return
  if (target.closest(".modal-backdrop")) return
  if (target.closest(".create-dock")) return
  closeInspector()
}

onMounted(() => {
  onResize()
  window.addEventListener("resize", onResize)
  document.addEventListener("keydown", onGlobalKey)
  document.addEventListener("contextmenu", suppressNavigation)
  const id = String(route.params.id ?? "")
  if (id) void ensureProject(id)
})

onUnmounted(() => {
  window.removeEventListener("resize", onResize)
  document.removeEventListener("keydown", onGlobalKey)
  document.removeEventListener("contextmenu", suppressNavigation)
})

watch([() => route.fullPath, () => store.selection, () => store.project?.id], () => {
  detailTarget.value = null
  closeMenu()
})

watch(
  () => route.params.id,
  (id) => {
    if (typeof id === "string") void ensureProject(id)
  },
)

watch(
  () => store.inspectorRequest,
  () => {
    detailTarget.value = null
    openInspector()
  },
)
</script>

<template>
  <SettingsLayout v-if="isSettings">
    <RouterView />
  </SettingsLayout>
  <div v-else class="app">
    <div v-if="store.recovery.needed" class="banner">
      <span>上次异常退出，可恢复《{{ store.recent.find(p => p.id === store.recovery.projectId)?.name }}》在 {{ store.recovery.snapshotAt }} 的快照。</span>
      <button class="btn primary" type="button" @click="store.restoreRecovery()">恢复</button>
      <button class="btn" type="button" @click="store.dismissRecovery()">保持现状</button>
    </div>
    <header class="topbar">
      <div class="brand brand-minimal">
        <button class="btn nav-toggle" type="button" aria-label="展开导航" @click="navExpanded = !navExpanded">☰</button>
        <span v-if="store.project" class="topbar-project" :title="store.project.name">{{ store.project.name }}</span>
      </div>
      <TopSearch />
      <div class="top-actions">
        <SaveStatus />
        <UiTooltip :label="inspectorOpen ? '收起详情' : '展开详情'" placement="bottom">
          <button
            class="icon-btn topbar-action-btn"
            type="button"
            :aria-label="inspectorOpen ? '收起详情' : '展开详情'"
            :aria-pressed="inspectorOpen"
            @click="toggleInspector"
          >
            <AppIcon name="panel-right" :size="20" :stroke-width="1.75" />
          </button>
        </UiTooltip>
        <UiTooltip label="重选项目" placement="bottom">
          <button class="icon-btn topbar-action-btn" type="button" aria-label="重选项目" @click="router.push({ name: 'home' })">
            <AppIcon name="folder-open" :size="20" :stroke-width="1.75" />
          </button>
        </UiTooltip>
        <UiTooltip :label="`切换主题（${store.themeLabel}）`" placement="bottom">
          <button
            class="icon-btn topbar-action-btn"
            type="button"
            :aria-label="`切换主题，当前 ${store.themeLabel}`"
            @click="store.cycleTheme()"
          >
            <AppIcon name="palette" :size="20" :stroke-width="1.75" />
          </button>
        </UiTooltip>
        <UiTooltip label="设置" placement="bottom">
          <button
            class="icon-btn topbar-action-btn"
            type="button"
            aria-label="设置"
            @click="router.push({ name: 'settings', params: { id: store.project?.id } })"
          >
            <AppIcon name="settings" :size="20" :stroke-width="1.75" />
          </button>
        </UiTooltip>
      </div>
    </header>
    <div class="shell" :class="shellClass" @pointerdown.capture="onWorkspacePointerDown">
      <nav class="nav" aria-label="工作区">
        <button
          v-for="view in nav"
          :key="view.id"
          type="button"
          :title="`${view.label}（${viewShortcutLabel(view.index)}）`"
          :aria-keyshortcuts="viewShortcutLabel(view.index)"
          :aria-current="current === view.id ? 'page' : undefined"
          @click="store.select(null, view.id)"
        >
          <AppIcon :name="view.icon" :size="17" />
          <span class="nav-index">{{ view.index }}</span>
          <span class="nav-label">{{ view.label }}</span>
        </button>
      </nav>
      <main class="workspace" @contextmenu="background($event, current as ViewId)">
        <div class="workspace-scroll" @scroll="closeMenu">
          <RouterView />
        </div>
      </main>
      <aside class="inspector" aria-label="详情" :inert="!inspectorOpen" @pointerdown.stop>
        <div :key="`${panelTarget?.kind}:${panelTarget?.id}`" class="inspector-scroll">
          <InspectorPanel :target="panelTarget" />
        </div>
      </aside>
    </div>
    <QuickCreateDock v-if="store.project" />
    <WorkspaceMenu v-if="menu" :anchor="menu.anchor" :items="menu.items" label="快捷操作" @close="closeMenu" />
  </div>
  <RelationCreateModal />
</template>