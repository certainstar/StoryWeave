<script setup lang="ts">
import { nextTick, ref } from "vue"
import AppIcon from "../../components/ui/AppIcon.vue"
import ProjectModules from "../../components/ui/ProjectModules.vue"
import { DEFAULT_VIEWS } from "../../domain/studio"
import type { ViewId } from "../../domain/types"

const name = defineModel<string>("name", { default: "" })
const description = defineModel<string>("description", { default: "" })
const views = ref<ViewId[]>([...DEFAULT_VIEWS])
const draft = ref<ViewId[]>([])
const dialog = ref<HTMLDialogElement>()

defineProps<{
  busy: boolean
  error: string
}>()

const emit = defineEmits<{
  submit: [views: ViewId[]]
  sample: []
}>()

async function chooseModules() {
  draft.value = [...views.value]
  await nextTick()
  const panel = dialog.value
  if (!panel) return
  panel.showModal()
  const preset = panel.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ?? panel.querySelector("button")
  preset?.focus()
  preset?.scrollIntoView({ block: "nearest" })
}

function applyModules() {
  views.value = draft.value
  dialog.value?.close()
}
</script>

<template>
  <form class="home-form" @submit.prevent="emit('submit', [...views])">
    <div class="sw-field sw-field-span">
      <label class="sw-label" for="project-name">项目名称</label>
      <input id="project-name" v-model="name" class="sw-input" type="text" required autocomplete="off" placeholder="例如：北境剑录">
    </div>
    <div class="sw-field sw-field-span">
      <label class="sw-label" for="project-description">简介</label>
      <textarea
        id="project-description"
        v-model="description"
        class="sw-textarea home-form-desc"
        rows="4"
        placeholder="一两句话介绍这本书（可选）"
      />
    </div>
    <button type="button" class="module-trigger" :disabled="busy" aria-haspopup="dialog" @click="chooseModules">
      <AppIcon name="layers" :size="16" />
      项目板块
      <span>已选 {{ views.length }} 项</span>
      <AppIcon name="chevron-left" :size="16" class="chevron" />
    </button>
    <div class="toolbar home-form-actions">
      <button class="btn primary" type="submit" :disabled="busy">新建项目</button>
      <button class="btn" type="button" :disabled="busy" @click="emit('sample')">写入示例《北境剑录》</button>
    </div>
    <p v-if="error" class="lede home-form-error" role="alert">{{ error }}</p>
  </form>
  <dialog ref="dialog" class="module-dialog" aria-labelledby="module-title" @contextmenu.stop>
    <header>
      <h2 id="module-title">项目板块</h2>
      <p class="lede">选择预设或逐项勾选。建项后可在设置中随时调整。</p>
    </header>
    <div class="module-scroll">
      <ProjectModules v-model="draft" />
    </div>
    <footer>
      <span>已选 {{ draft.length }} 项</span>
      <button type="button" class="btn" @click="dialog?.close()">取消</button>
      <button type="button" class="btn primary" @click="applyModules">确认选择</button>
    </footer>
  </dialog>
</template>

<style scoped>
.module-trigger {
  display: flex;
  align-items: center;
  margin-top: 8px;
  gap: 8px;
  padding: 9px 10px;
  background: color-mix(in srgb, var(--wash) 50%, var(--sheet));
  border: 1px solid var(--line);
  border-radius: 10px;
}
.module-trigger:hover:enabled { border-color: var(--seal); }
.module-trigger span { margin-left: auto; font-size: 13px; }
.module-trigger .app-icon { color: var(--seal); }
.chevron { transform: rotate(180deg); }
.home-form-actions { margin-bottom: 0; }
.module-dialog {
  width: min(720px, 100% - 24px);
  max-width: none;
  max-height: calc(100dvh - 32px);
  padding: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  color: var(--ink);
  background: var(--sheet);
  box-shadow: var(--shadow);
  --gutter: clamp(14px, 3vw, 24px);
}
.module-dialog[open] {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
}
.module-dialog::backdrop {
  background: color-mix(in srgb, var(--ink) 36%, transparent);
  backdrop-filter: blur(4px);
}
header { padding: 16px var(--gutter) 12px; }
h2 { margin: 0; font-family: var(--serif); font-size: 20px; }
.module-scroll { overflow: auto; overscroll-behavior: contain; padding: 2px var(--gutter) 14px; }
footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px var(--gutter);
  border-top: 1px solid var(--line);
}
footer span { margin-right: auto; font-size: 13px; font-variant-numeric: tabular-nums; }
</style>