<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watchSyncEffect } from "vue"
import { invoke, isTauri } from "@tauri-apps/api/core"
import { listen, type UnlistenFn } from "@tauri-apps/api/event"
import { getCurrentWindow } from "@tauri-apps/api/window"
import FeedbackHost from "./components/ui/FeedbackHost.vue"
import { useFeedback } from "./stores/feedback"
import { useWorkspace } from "./stores/workspace"

const store = useWorkspace()
const bootError = ref("")
const feedback = useFeedback()
const ready = ref(false)
const unlisten: UnlistenFn[] = []
const closing = ref(false)
const changing = ref(0)

// Rust 交接项目连接后旧页面不能继续接收输入；确认保存失败时恢复原页面。
store.$onAction(({ name, after, onError }) => {
  if (!["loadProject", "openProject", "closeProject", "restoreRecovery", "restoreBackup"].includes(name)) return
  changing.value++
  const done = () => { changing.value-- }
  after(done)
  onError(done)
})
watchSyncEffect(() => {
  document.getElementById("app")!.inert = closing.value || changing.value > 0
})

function report(error: unknown) {
  feedback.pushToast(error instanceof Error ? error.message : String(error), "error")
}

async function desktopStart() {
  unlisten.push(await getCurrentWindow().onCloseRequested(async event => {
    event.preventDefault()
    if (closing.value) return
    closing.value = true
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    try {
      if (await store.prepareClose()) await invoke("finish_close")
      else if (store.notice) report(store.notice)
    } catch (error) {
      report(error)
    } finally {
      closing.value = false
    }
  }))
  unlisten.push(await listen("projects-changed", () => void store.refreshRecent().catch(report)))
  unlisten.push(await listen<string>("window-error", event => report(event.payload)))
  await store.refreshRecent()
  const id = await invoke<string | null>("window_start")
  if (id) {
    try {
      if (!await store.openProject(id)) await invoke("finish_close")
    } catch (error) {
      report(error)
    }
  }
}

onBeforeUnmount(() => unlisten.forEach(stop => stop()))

onMounted(async () => {
  try {
    // 初始化工作台，加载项目和数据
    await store.boot()
    if (isTauri()) await desktopStart()
    ready.value = true
  } catch (error) {
    // 如果初始化失败，显示错误信息
    bootError.value = error instanceof Error ? error.message : "应用初始化失败，请稍后重试。"
  }
})
</script>

<template>
  <p class="narrow-note">墨织提示: 窗口宽度达到 960 像素以上使用效果更佳～</p>
  <p v-if="bootError" class="boot-error">{{ bootError }}</p>
  <RouterView v-if="ready" />
  <FeedbackHost />
</template>
