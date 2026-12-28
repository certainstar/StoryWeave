<script setup lang="ts">
import { ref, shallowRef } from "vue"
import { invoke, isTauri } from "@tauri-apps/api/core"
import type { ViewId } from "../../domain/types"
import { ApiError } from "../../repositories"
import { useWorkspace } from "../../stores/workspace"
import WorkspaceMenu from "../shell/WorkspaceMenu.vue"
import type { MenuItem, Point } from "../shell/floatingMenu"
import ProjectCreateForm from "./ProjectCreateForm.vue"
import ProjectImport from "./ProjectImport.vue"
import RecentProjectRow from "./RecentProjectRow.vue"

const store = useWorkspace()
const name = ref("")
const description = ref("")
const error = ref("")
const busy = ref(false)
const desktop = isTauri()
const menu = shallowRef<{ anchor: Point; items: MenuItem[] }>()

async function run(action: () => Promise<unknown>) {
  if (busy.value) return
  error.value = ""
  busy.value = true
  try {
    await action()
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : typeof caught === "string" ? caught : "操作未完成，请重试。"
  } finally {
    busy.value = false
  }
}

function create(views: ViewId[]) {
  return run(() => store.createProject(name.value, description.value, views))
}

function sample() {
  return run(() => store.seedSample())
}

function newWindow(id?: string) {
  return run(() => invoke("new_window", { id }))
}

function context(event: MouseEvent) {
  if (!(event.target instanceof Element) || event.target.closest("textarea,input,[contenteditable]") ||
    !window.getSelection()?.isCollapsed) return
  event.preventDefault()
  const id = event.target.closest<HTMLElement>("[data-project]")?.dataset.project
  const items: MenuItem[] = []
  if (id) items.push({ label: "打开项目", run: () => run(() => store.openProject(id)) })
  if (desktop) items.push({ label: id ? "在新窗口打开" : "新建窗口", run: () => newWindow(id) })
  if (!id) items.push({ label: "新建项目", run: () => document.querySelector<HTMLInputElement>(".home-form input")?.focus() })
  menu.value = { anchor: { x: event.clientX, y: event.clientY }, items }
}
</script>

<template>
  <div class="home" @contextmenu="context">
    <div class="home-card">
      <div class="home-brand">
        <img class="mark" src="/icon.png" width="56" height="56" alt="">
        <div>
          <h1>墨织</h1>
          <p class="lede home-tagline">轻量级本地小说工作台：人物、关系、时间线与章节写作。</p>
        </div>
      </div>
      <div class="home-panel">
        <ProjectCreateForm v-model:name="name" v-model:description="description" :busy="busy" :error="error" @submit="create" @sample="sample" />
      </div>
      <div v-if="store.recovery.needed" class="banner">
        上次异常退出，可恢复《{{ store.recent.find(p => p.id === store.recovery.projectId)?.name }}》的快照。
        <button class="btn" type="button" @click="run(store.restoreRecovery)">恢复</button>
        <button class="btn" type="button" @click="run(store.dismissRecovery)">保持现状</button>
      </div>
      <section class="recent home-panel">
        <div class="recent-heading">
          <h2>最近项目</h2>
          <ProjectImport :disabled="busy" />
          <button v-if="desktop" class="btn" type="button" :disabled="busy" @click="newWindow()">新建窗口</button>
        </div>
        <p v-if="!store.recentDisplay.length" class="empty">还没有项目。</p>
        <RecentProjectRow
          v-for="item in store.recentDisplay"
          :key="item.id"
          :data-project="item.id"
          :item="item"
          :duplicate="store.recent.some(p => p.id !== item.id && p.name === item.name)"
          @open="run(() => store.openProject(item.id))"
          @open-window="newWindow(item.id)"
          @remove="run(() => store.deleteProject(item.id))"
        />
      </section>
    </div>
  </div>
  <WorkspaceMenu v-if="menu" :anchor="menu.anchor" :items="menu.items" label="项目操作" @close="menu = undefined" />
</template>

<style scoped>
.recent-heading { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.recent-heading h2 { margin: 0 auto 0 0; }
.banner { margin: 0 0 16px; }
</style>