<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from "vue"
import { isTauri } from "@tauri-apps/api/core"
import { ApiError } from "../../repositories/errors"
import { useFeedback } from "../../stores/feedback"
import { useWorkspace } from "../../stores/workspace"
import { exportManuscript, formats, orderedChapters, type Format } from "./manuscript"
import { saveManuscript } from "./saveManuscript"

const props = defineProps<{ currentId?: string }>()
const store = useWorkspace()
const feedback = useFeedback()
const id = useId()
const trigger = useTemplateRef("trigger")
const dialog = useTemplateRef("dialog")
const opened = ref(false)
const busy = ref(false)
const error = ref("")
const format = ref<Format>("txt")
const scope = ref<"all" | "current" | "custom">("all")
const checked = ref(new Set<string>())
const chapters = computed(() => orderedChapters(store.chapters))
const current = computed(() => chapters.value.find(chapter => chapter.id === props.currentId))
const selected = computed(() => {
  if (scope.value === "current") return current.value ? [current.value] : []
  if (scope.value === "custom") return chapters.value.filter(chapter => checked.value.has(chapter.id))
  return chapters.value
})
const emptyCount = computed(() => selected.value.filter(chapter => chapter.empty).length)

async function open() {
  error.value = ""
  scope.value = "all"
  checked.value = new Set()
  opened.value = true
  await nextTick()
  dialog.value?.showModal()
}

function close() {
  dialog.value?.close()
  opened.value = false
  trigger.value?.focus({ preventScroll: true })
}

watch(() => store.project, () => {
  if (opened.value) close()
})

async function submit() {
  if (busy.value || !selected.value.length) return
  busy.value = true
  error.value = ""
  try {
    const ids = new Set(selected.value.map(chapter => chapter.id))
    const saved = await exportManuscript(store, format.value, ids, file => {
      if (!dialog.value?.open) return Promise.resolve(false)
      return saveManuscript(file)
    })
    if (saved && dialog.value?.open) {
      close()
      feedback.pushToast(isTauri() ? "书稿已导出" : "已发起书稿下载", "success")
    }
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : "书稿导出失败，请重试。"
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <button ref="trigger" data-tour="export" class="btn" type="button" aria-haspopup="dialog" @click="open">
    导出书稿
  </button>
  <Teleport to="body">
    <dialog
      v-if="opened"
      ref="dialog"
      class="modal-card export-dialog"
      :aria-labelledby="`${id}-title`"
      :aria-describedby="`${id}-description`"
      @keydown.stop
      @cancel.prevent="!busy && close()"
    >
      <h2 :id="`${id}-title`">导出书稿 · {{ store.project?.name }}</h2>
      <p :id="`${id}-description`">仅导出书名、章节标题和正文，保留原章号。</p>
      <form @submit.prevent="submit">
        <fieldset :disabled="busy">
          <legend>文件格式</legend>
          <div class="options">
            <label v-for="(item, key) in formats" :key="key" class="filter">
              <input v-model="format" type="radio" name="format" :value="key">
              {{ item.label }}<span v-if="key === 'docx'" class="extension">(.docx)</span>
            </label>
          </div>
        </fieldset>
        <fieldset :disabled="busy || !chapters.length">
          <legend>导出范围</legend>
          <div class="options">
            <label class="filter"><input v-model="scope" name="scope" type="radio" value="all">整书</label>
            <label v-if="current" class="filter">
              <input v-model="scope" name="scope" type="radio" value="current">当前章
            </label>
            <label class="filter"><input v-model="scope" name="scope" type="radio" value="custom">多选章节</label>
          </div>
        </fieldset>
        <p v-if="!chapters.length">还没有章节，请先新建章节。</p>
        <template v-else>
          <div class="summary">
            <span aria-live="polite">
              已选 {{ selected.length }} / {{ chapters.length }} 章
              <span v-if="emptyCount">，含 {{ emptyCount }} 个空章</span>
            </span>
            <label v-if="scope === 'custom'" class="check">
              <input
                type="checkbox"
                :disabled="busy"
                :checked="selected.length === chapters.length"
                :indeterminate="selected.length > 0 && selected.length < chapters.length"
                @change="checked = selected.length === chapters.length ? new Set() : new Set(chapters.map(c => c.id))"
              >
              全选
            </label>
          </div>
          <ol :key="scope" aria-label="章节顺序" :tabindex="scope === 'custom' ? undefined : 0">
            <li v-for="chapter in scope === 'custom' ? chapters : selected" :key="chapter.id">
              <label>
                <input v-if="scope === 'custom'" v-model="checked" type="checkbox" :disabled="busy" :value="chapter.id">
                <span>{{ chapter.heading }}</span>
                <span v-if="chapter.empty" class="empty-label">空章</span>
              </label>
            </li>
          </ol>
        </template>
        <p v-if="error" class="export-error" role="alert">{{ error }}</p>
        <div class="actions">
          <button type="button" class="btn" :disabled="busy" @click="close">取消</button>
          <button type="submit" class="btn primary" :disabled="!selected.length" :aria-disabled="busy">
            {{ busy ? "正在导出…" : `导出 ${format.toUpperCase()}` }}
          </button>
        </div>
      </form>
    </dialog>
  </Teleport>
</template>

<style scoped>
.export-dialog {
  color: var(--ink);
  width: min(540px, calc(100vw - 24px));
  max-height: calc(100dvh - 32px);
  padding: clamp(14px, 4vw, 24px);
  overflow: auto;
  overflow-wrap: anywhere;
  font-size: 14px;
}
.export-dialog::backdrop {
  background: color-mix(in srgb, var(--ink) 36%, transparent);
  backdrop-filter: blur(4px);
}
p, ol, fieldset { margin: 0; padding: 0; }
p, .empty-label { color: var(--muted); }
fieldset { min-width: 0; border: 0; margin-top: 16px; }
legend { padding: 0; margin-bottom: 6px; font-weight: 600; }
.options, .actions, .summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.options label, .check, li label { min-height: 34px; }
label:has(input:enabled), input:enabled { cursor: pointer; }
input[type="radio"] { margin: 0; accent-color: var(--seal); }
.filter:has(input[type="radio"]:focus-visible) {
  outline: 2px solid var(--seal);
  outline-offset: 2px;
}
.filter input[type="radio"]:focus-visible { outline: none; }
input:indeterminate::after { content: ""; width: 8px; height: 2px; background: var(--seal); }
.filter:has(:checked), label:has(input:enabled):hover {
  background: color-mix(in srgb, var(--seal) 7%, var(--sheet));
  border-color: color-mix(in srgb, var(--seal) 55%, var(--line));
}
.summary, fieldset + p { margin-top: 16px; }
.summary { justify-content: space-between; min-height: 34px; font-variant-numeric: tabular-nums; }
ol {
  list-style: none;
  max-height: clamp(90px, min(29vh, 100dvh - 390px), 320px);
  overflow: auto;
  overscroll-behavior: contain;
  border-block: 1px solid var(--line);
  padding: 4px 0;
}
li label {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 6px 8px;
  border-radius: 6px;
}
.empty-label { flex: none; margin-left: auto; font-size: 13px; }
.actions {
  position: sticky;
  bottom: 0;
  padding-top: 16px;
  background: var(--sheet);
  justify-content: flex-end;
}
.export-error { margin-top: 12px; color: var(--seal); }
:disabled, [aria-disabled="true"] { opacity: .6; cursor: not-allowed; }
@media (max-width: 420px) {
  .extension { display: none; }
  .options { gap: 5px; }
  .filter { gap: 4px; padding-inline: 7px; }
}
</style>
