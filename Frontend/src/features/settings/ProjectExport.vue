<script setup lang="ts">
import { ref } from "vue"
import { ApiError } from "../../repositories"
import { call } from "../../repositories/invoke"
import { useFeedback } from "../../stores/feedback"
import { useWorkspace } from "../../stores/workspace"
import ManuscriptExport from "../export/ManuscriptExport.vue"

const desktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
const store = useWorkspace()
const feedback = useFeedback()
const busy = ref(false)
const error = ref("")

async function exportProject() {
  const projectId = store.project?.id
  if (!projectId || busy.value) return
  busy.value = true
  error.value = ""
  try {
    const saved = Boolean(await store.flushPending())
    if (!saved) {
      error.value = "未能保存全部改动，已停止导出。请先保存后重试。"
      return
    }
    if (store.project?.id !== projectId) return
    const exported = await call<boolean>("project_export", { projectId })
    if (exported) feedback.pushToast("JSON 项目包已导出", "success")
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : "未能导出项目包，请重试。"
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <article v-if="store.project && store.enabled('chapters')" class="card settings-panel project-export">
    <div class="settings-panel-head">
      <h2>书稿</h2>
      <ManuscriptExport :current-id="store.selection?.kind === 'chapter' ? store.selection.id : undefined" />
    </div>
    <p class="lede">导出整书或选章为 TXT、Markdown 或 Word 文档，不含摘要、批注和设定。</p>
  </article>
  <article v-if="store.project" class="card settings-panel project-export">
    <div class="settings-panel-head">
      <h2>完整项目包</h2>
      <button v-if="desktop" class="btn primary" type="button" :disabled="busy" @click="exportProject">
        {{ busy ? "正在导出…" : "导出 JSON 项目包" }}
      </button>
    </div>
    <p class="lede">包含正文、设定、关联和已隐藏板块的数据，不含本机路径与偏好。可在首页导入为新项目。</p>
    <p v-if="!desktop" class="lede">请在桌面版导出 JSON 项目包。</p>
    <p v-if="error" class="lede export-error" role="alert">{{ error }}</p>
  </article>
</template>

<style scoped>
.project-export { margin-top: 16px; }
.settings-panel-head { flex-wrap: wrap; }
.export-error { color: var(--seal); }
</style>
