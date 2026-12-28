<script setup lang="ts">
import { onMounted, onUnmounted, ref, shallowRef, watch } from "vue"
import { useRouter } from "vue-router"
import { invoke, isTauri } from "@tauri-apps/api/core"
import { listen, type UnlistenFn } from "@tauri-apps/api/event"
import AppIcon from "../../components/ui/AppIcon.vue"
import ProjectModules from "../../components/ui/ProjectModules.vue"
import { VIEWS, type ThemeId, type ViewId } from "../../domain/types"
import { useFeedback } from "../../stores/feedback"
import { slotText } from "../../plugins/host"
import { useWorkspace } from "../../stores/workspace"
import ProjectExport from "./ProjectExport.vue"
import SettingsDataPanel from "./SettingsDataPanel.vue"
import SettingsPageShell from "./SettingsPageShell.vue"
import SettingsShortcutsPanel from "./SettingsShortcutsPanel.vue"
import SettingsSnapshotPanel from "./SettingsSnapshotPanel.vue"
import SettingsThemePicker from "./SettingsThemePicker.vue"

const store = useWorkspace()
const router = useRouter()
const feedback = useFeedback()
const slots = slotText("settings")
const recentVisible = ref<boolean>()
let stop: UnlistenFn | undefined
async function syncRecent(visible?: boolean) {
  try {
    recentVisible.value = await invoke<boolean>("system_recents", { visible })
  } catch {
    feedback.pushToast("无法更新系统最近项目设置。", "error")
  }
}
onMounted(async () => {
  if (!isTauri() || /Linux/.test(navigator.userAgent)) return
  stop = await listen("projects-changed", () => void syncRecent())
  await syncRecent()
})
onUnmounted(() => stop?.())

const sections = [
  { id: "theme" as const, label: "主题", keywords: "宣纸 夜墨 山海 龙凤 四君子 外观", icon: "palette" as const },
  {
    id: "modules" as const,
    label: "项目板块",
    keywords: `侧栏 导航 工作台 启用 隐藏 重新播放新手引导 ${VIEWS.map(view => view.label).join(" ")}`,
    icon: "layout-dashboard" as const,
  },
  { id: "draft" as const, label: "离开页面", keywords: "自动保存 草稿 切换", icon: "book-open" as const },
  { id: "data" as const, label: "项目数据", keywords: "文件 目录 sqlite 导出 最近项目 隐私", icon: "folder-open" as const },
  { id: "snapshots" as const, label: "快照", keywords: "备份 恢复", icon: "layers" as const },
  { id: "shortcuts" as const, label: "快捷键", keywords: "键盘 1 2 3", icon: "search" as const },
  { id: "plugins" as const, label: "插件", keywords: "扩展", icon: "layers" as const },
  { id: "model" as const, label: "模型", keywords: "AI 辅助", icon: "settings" as const },
  { id: "danger" as const, label: "危险操作", keywords: "删除 项目", icon: "close" as const },
]

const pendingViews = shallowRef<ViewId[]>()
const moduleStatus = ref("")
watch(() => store.project?.id, () => {
  pendingViews.value = undefined
  moduleStatus.value = ""
})

async function updateModules(views: ViewId[]) {
  // 保存由工作区串行处理；连续勾选时只反馈最后一次选择。
  pendingViews.value = views
  moduleStatus.value = "正在保存…"
  const saved = await store.setViews(views).catch(() => false)
  if (pendingViews.value !== views) return
  pendingViews.value = undefined
  moduleStatus.value = saved ? "已保存" : "未能保存，已恢复上次设置。请重试。"
}

function replayTour() {
  if (store.project) {
    void router.push({ name: "overview", params: { id: store.project.id }, query: { tour: "1" } })
  }
}

async function confirmDeleteProject() {
  if (!store.project) return
  const ok = await feedback.askConfirm({
    title: "删除项目",
    message: "删除项目会移除本机上的项目文件和快照，此操作无法撤销。",
    confirmLabel: "删除",
    cancelLabel: "保留",
    danger: true,
  })
  if (!ok || !store.project) return
  await store.deleteProject(store.project.id)
}
</script>

<template>
  <SettingsPageShell :sections="sections">
    <template #default="{ active }">
      <div v-show="active === 'theme'" class="settings-panel-wrap">
        <SettingsThemePicker :current="store.theme" @pick="(id) => store.setTheme(id as ThemeId)" />
      </div>
      <section v-show="active === 'modules'" class="settings-panel-wrap module-settings">
        <div class="module-heading">
          <h2 class="settings-section-title">项目板块</h2>
          <button type="button" class="btn" :disabled="!store.project || !!pendingViews" @click="replayTour">
            <AppIcon name="help" :size="16" />
            重新播放新手引导
          </button>
        </div>
        <div class="module-caption settings-section-lede">
          <span>仅对当前项目生效。关闭板块只隐藏入口，内容和关联都会保留。</span>
          <span role="status">{{ moduleStatus || "自动保存" }}</span>
        </div>
        <ProjectModules
          :model-value="pendingViews ?? store.enabledViews"
          :disabled="!store.project"
          @update:model-value="updateModules"
        />
      </section>
      <article v-show="active === 'draft'" class="card settings-panel settings-panel-wrap">
        <h2>离开页面</h2>
        <p>切换功能栏时，若还有未落盘的改动：</p>
        <div class="toolbar">
          <label class="filter">
            <input v-model="store.leaveDraft" type="radio" value="autosave" @change="store.setLeaveDraft('autosave')">
            自动保存
          </label>
          <label class="filter">
            <input v-model="store.leaveDraft" type="radio" value="prompt" @change="store.setLeaveDraft('prompt')">
            询问我
          </label>
          <label class="filter">
            <input v-model="store.leaveDraft" type="radio" value="ignore" @change="store.setLeaveDraft('ignore')">
            忽略
          </label>
        </div>
      </article>
      <div v-show="active === 'data'" class="settings-panel-wrap">
        <SettingsDataPanel v-if="store.project?.path" :path="store.project.path" />
        <ProjectExport />
        <label v-if="recentVisible !== undefined" class="card settings-panel filter">
          <input type="checkbox" :checked="recentVisible" @change="syncRecent(!recentVisible)">
          在系统快捷菜单的最近项目中显示书名
        </label>
      </div>
      <div v-show="active === 'snapshots'" class="settings-panel-wrap">
        <SettingsSnapshotPanel
          :snapshots="store.snapshots"
          @backup="store.makeBackup()"
          @restore="(at) => store.restoreBackup(at)"
        />
      </div>
      <div v-show="active === 'shortcuts'" class="settings-panel-wrap">
        <SettingsShortcutsPanel />
      </div>
      <article v-show="active === 'plugins'" class="card settings-panel settings-panel-wrap">
        <h2>插件</h2>
        <p v-for="plugin in store.plugins" :key="plugin.id">{{ plugin.name }}</p>
        <p v-for="text in slots" :key="text">{{ text }}</p>
      </article>
      <article v-show="active === 'model'" class="card settings-panel settings-panel-wrap">
        <h2>模型</h2>
        <p>模型辅助不在当前版本里。这里没有可调用的模型，也不会发送正文。</p>
      </article>
      <article v-show="active === 'danger' && store.project" class="card settings-panel settings-panel-wrap">
        <h2>危险操作</h2>
        <p>删除项目会移除本机上的项目文件和快照。</p>
        <button class="btn danger" type="button" @click="confirmDeleteProject">删除当前项目</button>
      </article>
    </template>
  </SettingsPageShell>
</template>

<style scoped>
.module-settings { max-width: 800px; }
.module-heading, .module-caption {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px 12px;
  flex-wrap: wrap;
}
.module-heading { margin-bottom: 8px; }
.module-heading h2 { margin: 0; }
.module-heading .btn { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; }
.module-caption [role="status"] { min-width: 5em; color: var(--seal); }
</style>