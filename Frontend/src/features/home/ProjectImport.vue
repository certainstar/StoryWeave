<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from "vue"
import type { ProjectSummary } from "../../domain/types"
import { ApiError } from "../../repositories"
import { call } from "../../repositories/invoke"
import { useFeedback } from "../../stores/feedback"
import { useWorkspace } from "../../stores/workspace"

defineProps<{ disabled?: boolean }>()

const labels = {
  characters: "人物",
  relations: "关系",
  events: "事件",
  arcs: "故事线",
  chapters: "章节",
  scenes: "场景",
  notes: "笔记",
  worlds: "世界设定",
  threads: "伏笔",
  maps: "地图",
  assets: "底图",
} as const
type Preview = { name: string; token: string } & Record<keyof typeof labels, number>

const desktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
const store = useWorkspace()
const feedback = useFeedback()
const dialog = ref<HTMLDialogElement>()
const preview = ref<Preview>()
const busy = ref(false)
const error = ref("")
let disposed = false

async function release(token: string) {
  try {
    await call("project_import_cancel", { token })
  } catch {
    // 关闭窗口或凭据过期后，旧预览无法再确认。下次选择时后端也会清理。
  }
}

async function choose() {
  if (busy.value || preview.value) return
  error.value = ""
  busy.value = true
  try {
    const result = await call<Preview | null>("project_import_preview")
    if (!result) return
    if (disposed) return void release(result.token)
    preview.value = result
    busy.value = false
    await nextTick()
    dialog.value?.showModal()
  } catch (caught) {
    if (preview.value) void release(preview.value.token)
    preview.value = undefined
    error.value = caught instanceof ApiError ? caught.message : "无法预览项目包，请重新选择文件。"
  } finally {
    busy.value = false
  }
}

function cancel() {
  if (busy.value || !preview.value) return
  void release(preview.value.token)
  preview.value = undefined
  dialog.value?.close()
}

async function confirm() {
  if (busy.value || !preview.value) return
  busy.value = true
  const { token } = preview.value
  let imported: ProjectSummary | undefined
  try {
    imported = await call<ProjectSummary>("project_import_confirm", { token })
    dialog.value?.close()
    await store.openProject(imported.id)
    feedback.pushToast("项目已导入", "success")
  } catch (caught) {
    error.value = imported
      ? "项目已导入，但未能打开。请从最近项目中打开。"
      : caught instanceof ApiError ? caught.message : "导入失败，请重新选择项目包。"
  } finally {
    dialog.value?.close()
    preview.value = undefined
    busy.value = false
  }
}

onBeforeUnmount(() => {
  disposed = true
  if (preview.value && !busy.value) void release(preview.value.token)
})
</script>

<template>
  <template v-if="desktop">
    <button class="btn" type="button" :disabled="disabled || busy" @click="choose">
      {{ busy && !preview ? "正在读取…" : "导入 JSON 项目包" }}
    </button>
    <p v-if="error" class="lede home-form-error" role="alert">{{ error }}</p>
    <Teleport to="body">
      <dialog
        ref="dialog"
        class="modal-card project-import"
        aria-labelledby="project-import-title"
        aria-describedby="project-import-description"
        @cancel.prevent="cancel"
      >
        <template v-if="preview">
          <h2 id="project-import-title">导入《{{ preview.name }}》</h2>
          <p id="project-import-description" class="lede">将创建独立项目，同名时自动改名，不会覆盖已有项目。</p>
          <dl>
            <div v-for="(label, key) in labels" :key="key">
              <dt>{{ label }}</dt>
              <dd>{{ preview[key] }}</dd>
            </div>
          </dl>
          <div class="toolbar">
            <button type="button" class="btn" :disabled="busy" autofocus @click="cancel">取消</button>
            <button type="button" class="btn primary" :disabled="busy" @click="confirm">
              {{ busy ? "正在导入…" : "导入为新项目" }}
            </button>
          </div>
        </template>
      </dialog>
    </Teleport>
  </template>
</template>

<style scoped>
.project-import {
  color: var(--ink);
  max-width: calc(100vw - 32px);
  overflow-wrap: anywhere;
}
.project-import::backdrop {
  background: color-mix(in srgb, var(--ink) 36%, transparent);
  backdrop-filter: blur(4px);
}
dl {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 0 20px;
  margin: 16px 0 20px;
}
dl div {
  display: flex;
  justify-content: space-between;
  border-bottom: 1px solid var(--line);
  padding: 8px 0;
}
dt { color: var(--muted); }
dd { margin: 0; font-variant-numeric: tabular-nums; }
.toolbar { justify-content: flex-end; flex-wrap: wrap; }
</style>
