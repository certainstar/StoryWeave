<script setup lang="ts">
import type { EditorView } from "@codemirror/view"
import { Puzzle, X } from "lucide-vue-next"
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue"
import SwSelect from "../../components/ui/SwSelect.vue"
import { desktopPlugins, findCommand, listPlugins, runPlugin } from "../../plugins/host"
import { scopeLabel, type PluginInfo, type PluginRequest, type PluginResult, type PluginScope } from "../../plugins/manifest"
import { useWorkspace } from "../../stores/workspace"
import { capturePluginText, pluginTransaction } from "./pluginEdit"

const props = defineProps<{ view: EditorView; chapterId: string; revision: number; switching: boolean }>()
const emit = defineEmits<{ close: [] }>()
const store = useWorkspace()
const projectId = store.project?.id
const chapterId = props.chapterId
const initialRevision = props.revision
const { from, to } = props.view.state.selection.main
const dialog = ref<HTMLDialogElement>()
const rows = shallowRef<PluginInfo[]>([])
const selected = ref("")
const scope = ref<PluginScope>()
const value = ref("")
const pending = ref(true)
const error = ref("")
const whitespace = ref(false)
const preview = shallowRef<{
  request: PluginRequest
  captured: ReturnType<typeof capturePluginText>
  result: PluginResult
}>()
let alive = true

const options = computed(() => rows.value.filter(p => p.enabled).flatMap(plugin => plugin.manifest.commands.map(command => ({
  value: `${plugin.manifest.id}:${command.id}`, label: command.title, detail: plugin.manifest.name,
  disabled: plugin.manifest.kind === "javascript" && !desktopPlugins(), plugin, command,
}))))
const choice = computed(() => options.value.find(item => item.value === selected.value))
const stale = computed(() => props.revision !== initialRevision || props.switching ||
  store.project?.id !== projectId || props.chapterId !== chapterId)
const canRun = computed(() => !pending.value && !stale.value && !!scope.value && !!choice.value &&
  (!choice.value.command.prompt || !!value.value.trim()))
const replacement = computed(() => {
  const result = preview.value?.result
  return result?.kind === "replace" && result.text !== preview.value?.captured.text
})

watch(choice, item => {
  const scopes = item?.command.scopes ?? []
  scope.value = scopes.includes("selection") && from !== to ? "selection" : scopes.includes("chapter") ? "chapter" : undefined
  value.value = ""
})
watch([choice, scope, value], () => { preview.value = undefined; error.value = "" })

function assertTarget() {
  if (!alive || !projectId || stale.value || props.view.compositionStarted || props.view.state.readOnly)
    throw new Error("章节或正文已变化，请关闭面板重新运行。")
}
function previewText(text: string) {
  return whitespace.value ? text.replaceAll(" ", "·").replaceAll("\t", "→\t").replaceAll("\n", "↵\n") : text
}

async function load() {
  pending.value = true
  try { rows.value = await listPlugins() }
  catch (e) { error.value = e instanceof Error ? e.message : "无法加载插件。" }
  finally { pending.value = false }
}

async function run() {
  const item = choice.value
  if (!canRun.value || !item || !scope.value || !projectId) return
  error.value = ""
  pending.value = true
  preview.value = undefined
  try {
    assertTarget()
    const captured = capturePluginText(props.view.state, props.revision, scope.value, { from, to }, value.value)
    const request = {
      projectId, chapterId, id: item.plugin.manifest.id, revision: item.plugin.revision,
      commandId: item.command.id, scope: scope.value, text: captured.text,
      value: item.command.prompt ? value.value : "",
    }
    const result = await runPlugin(request)
    assertTarget()
    preview.value = { request, captured, result }
  } catch (e) {
    if (alive) error.value = e instanceof Error ? e.message : "插件运行失败。"
  } finally { pending.value = false }
}

async function apply() {
  const data = preview.value
  if (!data || !replacement.value || pending.value) return
  pending.value = true
  error.value = ""
  try {
    const current = await listPlugins()
    assertTarget()
    findCommand(current, data.request)
    props.view.dispatch(pluginTransaction(props.view.state, data.captured, props.revision, data.result.text))
    emit("close")
  } catch (e) {
    if (alive) {
      preview.value = undefined
      error.value = e instanceof Error ? e.message : "未应用插件结果。"
    }
  } finally { pending.value = false }
}

onMounted(() => {
  dialog.value?.showModal()
  void load()
})
onBeforeUnmount(() => {
  alive = false
  dialog.value?.close()
})
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="plugin-dialog" aria-labelledby="plugin-dialog-title"
      @cancel.prevent="emit('close')" @keydown.stop>
      <header>
        <Puzzle :size="21" aria-hidden="true" />
        <h2 id="plugin-dialog-title">插件工具</h2>
        <button class="btn close" type="button" aria-label="关闭" @click="emit('close')"><X :size="17" /></button>
      </header>
      <div class="body">
        <p v-if="!options.length && !pending && !error" class="hint">没有已启用的插件。可在「设置 → 插件」中管理。</p>
        <template v-if="options.length">
          <label for="plugin-command">选择命令</label>
          <SwSelect id="plugin-command" v-model="selected" :options="options" :menu-target="dialog"
            :disabled="pending" aria-label="选择插件命令" placeholder="选择要运行的命令" />
        </template>
        <template v-if="choice">
          <fieldset :disabled="pending || stale">
            <legend>授权读取范围</legend>
            <label v-for="kind in choice.command.scopes" :key="kind" class="scope">
              <input v-model="scope" type="radio" :value="kind" :disabled="kind === 'selection' && from === to">
              {{ scopeLabel[kind] }}
            </label>
          </fieldset>
          <p v-if="from === to && choice.command.scopes.includes('selection')" class="hint">没有选区；可选择当前章，或返回编辑器先选中文字。</p>
          <label v-if="choice.command.prompt" class="parameter">
            {{ choice.command.prompt }}
            <input v-model="value" class="sw-input" type="text" maxlength="1024" :disabled="pending || stale" autocomplete="off">
          </label>
          <p class="hint">仅处理你授权的范围。预览不会写入正文。</p>
        </template>
        <p v-if="stale" class="problem" role="alert">正文或章节已变化，请关闭面板重新运行。</p>
        <p v-if="error" class="problem" role="alert">{{ error }}</p>
        <p v-if="pending" class="hint" role="status">{{ choice ? "正在处理…" : "正在加载插件…" }}</p>
        <template v-if="preview && !stale">
          <section v-if="preview.result.kind === 'report'" class="report" aria-labelledby="plugin-report-title">
            <h3 id="plugin-report-title">检查报告</h3><pre>{{ preview.result.text || "（空报告）" }}</pre>
          </section>
          <div v-else-if="replacement" class="result">
            <label class="show-spaces"><input v-model="whitespace" type="checkbox">显示空白字符</label>
            <div class="comparison">
              <section><h3>原文</h3><pre tabindex="0">{{ previewText(preview.captured.text) }}</pre></section>
              <section><h3>插件建议</h3><pre tabindex="0">{{ previewText(preview.result.text) || "（将删除所选范围内的正文）" }}</pre></section>
            </div>
          </div>
          <p v-else class="hint" role="status">未发现需要修改的内容。</p>
        </template>
      </div>
      <footer>
        <button type="button" class="btn" @click="emit('close')">关闭</button>
        <button type="button" class="btn" :class="{ primary: !replacement }" :disabled="!canRun" @click="run">运行并预览</button>
        <button v-if="replacement" type="button" class="btn primary" :disabled="pending || stale" @click="apply">应用到正文</button>
      </footer>
    </dialog>
  </Teleport>
</template>

<style scoped>
.plugin-dialog {
  width: min(770px, 94vw); max-height: 88dvh; padding: 0; margin: auto;
  background: var(--sheet); color: var(--ink); border: 1px solid var(--line); border-radius: 16px;
  box-shadow: var(--shadow);
}
.plugin-dialog[open] { display: flex; flex-direction: column; overflow: hidden; }
.plugin-dialog::backdrop { background: #12161566; backdrop-filter: blur(4px); }
header, footer { flex: none; display: flex; align-items: center; gap: 8px; padding: 12px 18px; }
header { border-bottom: 1px solid var(--line); color: var(--seal); }
footer { border-top: 1px solid var(--line); justify-content: flex-end; flex-wrap: wrap; }
h2, h3 { margin: 0; font-family: var(--serif); color: var(--ink); }
h2 { font-size: 21px; }
h3 { font-size: 15px; }
.close { display: grid; place-items: center; margin-inline-start: auto; }
.body { overflow: auto; overscroll-behavior: contain; padding: 16px 18px; display: grid; gap: 9px; font-size: 14px; }
.body > .sw-select-root { max-width: 430px; }
fieldset { margin: 5px 0 0; border: 0; padding: 0; min-width: 0; }
legend { padding: 0; font-weight: 600; }
.scope, .show-spaces { display: inline-flex; align-items: center; gap: 5px; margin: 6px 12px 0 0; }
.scope:has(:disabled) { color: var(--muted); }
.parameter { display: grid; gap: 5px; max-width: 430px; }
.hint, .problem { margin: 0; color: var(--muted); font-size: 13px; }
.problem { color: var(--seal); }
.comparison { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1px; background: var(--line); }
.comparison section, .report { background: var(--wash); padding: 10px 12px; }
.comparison section + section { background: color-mix(in srgb, var(--seal) 6%, var(--sheet)); }
.show-spaces { margin-bottom: 8px; }
pre { margin: 6px 0 0; max-height: 24dvh; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: 15px/1.65 var(--serif); }
@media (max-width: 560px) { .comparison { grid-template-columns: minmax(0, 1fr); } }
</style>
