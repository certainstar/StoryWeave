<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue"
import { useRoute, useRouter } from "vue-router"
import AppIcon from "../../components/ui/AppIcon.vue"
import UiTooltip from "../../components/ui/UiTooltip.vue"
import { formatSnapshotDisplay } from "../../domain/formatTime"
import type { ViewId } from "../../domain/types"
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
import WorkspaceGuide from "./guide/WorkspaceGuide.vue"

const store = useWorkspace()
const route = useRoute()
const router = useRouter()
const navExpanded = ref(window.innerWidth > 900)
const inspectorOpen = ref(false)
const workspace = useTemplateRef("workspace")
const inspector = useTemplateRef("inspector")
const detailTarget = ref<Selection>(null)
const panelTarget = computed(() => detailTarget.value ?? store.selection)
// 只在切换目标时重建表单。新人物首次落盘原地取得 ID，不能中断输入法或丢失焦点。
const panelKey = ref(0)
watch(panelTarget, (next, previous) => {
  if (next?.kind !== previous?.kind || next?.id !== previous?.id) panelKey.value++
})
const { menu, close: closeMenu, background, suppressNavigation, handleMenuKey } = provideWorkspaceMenu(inspect)

const current = computed(() => String(route.name ?? ""))
const isSettings = computed(() => current.value === "settings")
const ready = computed(() => !!store.project && store.project.id === route.params.id)
const visible = computed(() => store.navigation.some(view => view.id === current.value))

// 直接刷新深链时项目配置晚于路由到达，不要挂载被隐藏的编辑器。
watch([ready, current, visible], () => {
  if (ready.value && !isSettings.value && !visible.value) {
    void router.replace({ name: "overview", params: { id: route.params.id } })
  }
}, { immediate: true })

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
  handleViewShortcut(event, (view) => store.select(null, view), store.enabled)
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

watch(current, () => {
  if (["world", "maps", "foreshadowing"].includes(current.value)) closeInspector()
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
  workspace.value?.animate([{ opacity: .65 }, { opacity: 1 }], { duration: 160, easing: "ease-out" })
}, { flush: "post" })

// 等路由及场景折叠区渲染完再定位；列表刷新、恢复项目和自动保存不会走这里。
watch(() => store.createdTarget, async target => {
  if (!target) return
  await nextTick()
  if (target !== store.createdTarget) return
  const selector = `[data-id="${CSS.escape(target.id)}"]`
  const detail = inspectorOpen.value && target.kind === "scene" && inspector.value?.querySelector<HTMLElement>(selector)
  const item = detail || workspace.value?.querySelector<HTMLElement>(selector)
  store.createdTarget = null
  if (!item) return
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  if (target.kind !== "relation") {
    const parent = detail ? inspector.value : workspace.value
    const bounds = parent?.getBoundingClientRect()
    const rect = item.getBoundingClientRect()
    if (bounds && (rect.top < bounds.top || rect.bottom > bounds.bottom || rect.left < bounds.left || rect.right > bounds.right)) {
      item.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reduce ? "instant" : "smooth" })
    }
  }
  item.classList.add("just-created")
  window.setTimeout(() => item.classList.remove("just-created"), 1200)
}, { flush: "post" })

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
  <SettingsLayout v-if="isSettings && ready">
    <RouterView />
  </SettingsLayout>
  <div v-else-if="ready && visible" class="app">
    <div v-if="store.recovery.needed" class="banner">
      <span>上次异常退出，可恢复《{{ store.recent.find(p => p.id === store.recovery.projectId)?.name }}》在 {{ formatSnapshotDisplay(store.recovery.snapshotAt ?? "").primary }} 的快照。</span>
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
            data-tour="inspector"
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
            data-tour="settings"
            @click="router.push({ name: 'settings', params: { id: store.project?.id } })"
          >
            <AppIcon name="settings" :size="20" :stroke-width="1.75" />
          </button>
        </UiTooltip>
      </div>
    </header>
    <div class="shell" :class="shellClass" @pointerdown.capture="onWorkspacePointerDown">
      <nav class="nav" aria-label="工作区" data-tour="nav">
        <button
          v-for="view in store.navigation"
          :key="view.id"
          type="button"
          :data-tour="view.id"
          :aria-label="view.label"
          :title="viewShortcutLabel(view.index) ? `${view.label}（${viewShortcutLabel(view.index)}）` : view.label"
          :aria-keyshortcuts="viewShortcutLabel(view.index) || undefined"
          :aria-current="current === view.id ? 'page' : undefined"
          @click="store.select(null, view.id)"
        >
          <AppIcon :name="view.icon" :size="17" />
          <span class="nav-index">{{ view.folio }}</span>
          <span class="nav-label">{{ view.label }}</span>
        </button>
      </nav>
      <main class="workspace" @contextmenu="background($event, current as ViewId)">
        <div ref="workspace" class="workspace-scroll" @scroll="closeMenu">
          <RouterView :key="store.project?.id" />
        </div>
      </main>
      <aside ref="inspector" class="inspector" aria-label="详情" :inert="!inspectorOpen" @pointerdown.stop>
        <div :key="panelKey" class="inspector-scroll">
          <InspectorPanel :target="panelTarget" />
        </div>
      </aside>
    </div>
    <QuickCreateDock v-if="store.project" />
    <WorkspaceMenu v-if="menu" :anchor="menu.anchor" :items="menu.items" label="快捷操作" @close="closeMenu" />
    <WorkspaceGuide />
  </div>
  <RelationCreateModal />
</template>