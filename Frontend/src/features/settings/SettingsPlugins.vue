<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue"
import { ArrowRight, BookOpen, ChevronDown, Download, PackagePlus, Puzzle, Trash2 } from "lucide-vue-next"
import type { PluginExampleId } from "../../plugins/examples"
import { desktopPlugins, enablePlugin, importPlugin, importPluginExample, listPlugins, removePlugin } from "../../plugins/host"
import { scopeLabel, type PluginCommand, type PluginInfo } from "../../plugins/manifest"
import { useFeedback } from "../../stores/feedback"
import SettingsPluginGuide from "./SettingsPluginGuide.vue"

const feedback = useFeedback()
const desktop = desktopPlugins()
const picker = ref<HTMLInputElement>()
const importButton = ref<HTMLButtonElement>()
const guideButton = ref<HTMLButtonElement>()
const guideOpen = ref(false)
const rows = ref<PluginInfo[]>([])
const ready = ref(false)
const busy = ref(false)
const error = ref("")
const groups = computed(() => [
  { id: "official", title: "官方插件", rows: rows.value.filter(p => p.official) },
  { id: "local", title: "本地插件", rows: rows.value.filter(p => !p.official) },
])
const officialSummaries: Record<string, string> = {
  "storyweave.manuscript-tidy": "整理行尾空白和多余空行。",
  "storyweave.chinese-punctuation": "检查需要改为全角的中文标点。",
  "storyweave.word-frequency": "统计指定词的出现次数。",
}
const summaryText = (row: PluginInfo) => row.official
  ? officialSummaries[row.manifest.id] ?? row.manifest.description
  : row.manifest.description
const scopeText = (command: PluginCommand) => command.scopes.map(scope => scopeLabel[scope]).join(" / ")

async function update(action: () => Promise<PluginInfo[] | null>, toast?: string) {
  if (busy.value) return
  busy.value = true
  error.value = ""
  try {
    const list = await action()
    if (list) {
      rows.value = list
      ready.value = true
      if (toast) feedback.pushToast(toast, "success")
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : "插件操作失败，请重试。"
  } finally { busy.value = false }
}

function choose() {
  if (desktop) void update(() => importPlugin(), "插件已导入，可在此启用。")
  else picker.value?.click()
}

function registerImportButton(el: unknown) {
  importButton.value = el instanceof HTMLButtonElement ? el : undefined
}

function readFile(event: Event) {
  const field = event.target as HTMLInputElement
  const file = field.files?.[0]
  field.value = ""
  if (file) void update(() => importPlugin(file), "插件已导入，可在此启用。")
}

function installExample(id: PluginExampleId) {
  void update(() => importPluginExample(id), "示例已准备好。返回插件列表即可启用。")
}

async function uninstall(row: PluginInfo) {
  const ok = await feedback.askConfirm({
    title: "卸载插件",
    message: `移除「${row.manifest.name}」？已经应用到正文的修改不会被撤销。`,
    confirmLabel: "卸载", danger: true,
  })
  if (!ok) return
  await update(() => removePlugin(row.manifest.id), "插件已卸载。")
  if (!rows.value.some(plugin => plugin.manifest.id === row.manifest.id)) importButton.value?.focus()
}

async function closeGuide() {
  // 保留列表实例，让已展开的条目和载入状态都能随返回恢复。
  guideOpen.value = false
  await nextTick()
  guideButton.value?.focus()
}

onMounted(() => update(listPlugins))
</script>

<template>
  <article v-show="!guideOpen" class="plugins-settings">
    <header class="plugins-heading">
      <div class="heading">
        <span class="emblem"><Puzzle :size="21" aria-hidden="true" /></span>
        <div><h2>插件</h2><p>从章节编辑器的「插件工具」手动运行。</p></div>
      </div>
    </header>
    <p v-if="error" class="problem" role="alert">
      {{ error }} <button class="btn" :disabled="busy" @click="update(listPlugins)">刷新</button>
    </p>
    <p v-else-if="!ready" role="status">正在加载插件…</p>
    <input v-if="!desktop" ref="picker" hidden type="file" accept=".json,application/json" @change="readFile">
    <section v-for="group in groups" v-show="ready || group.id === 'local'" :key="group.id" class="plugin-group"
      :aria-labelledby="`plugin-group-${group.id}`">
      <header class="group-heading">
        <div>
          <h3 :id="`plugin-group-${group.id}`">{{ group.title }} <small>{{ group.rows.length }}</small></h3>
          <p v-if="group.id === 'local'" class="group-hint">
            选择插件目录里的 <code>manifest.json</code>。{{ desktop ? "" : " 浏览器版仅支持 JSON 模块。" }}
          </p>
        </div>
        <button v-if="group.id === 'local'" :ref="registerImportButton"
          class="btn primary" type="button" :disabled="busy" @click="choose">
          <Download :size="16" aria-hidden="true" /> 导入插件
        </button>
      </header>
      <ul v-if="group.rows.length" class="plugin-list">
        <li v-for="row in group.rows" :key="row.manifest.id">
          <details class="plugin-entry">
            <summary>
              <span class="row-copy">
                <strong>{{ row.manifest.name }}</strong>
                <span v-if="summaryText(row)" class="row-description">{{ summaryText(row) }}</span>
              </span>
              <span class="plugin-state" :class="{ 'is-enabled': row.enabled }">{{ row.enabled ? "已启用" : "已停用" }}</span>
              <ChevronDown class="disclosure" :size="18" aria-hidden="true" />
            </summary>
            <div class="entry-details">
              <p v-if="row.manifest.description" class="full-description">{{ row.manifest.description }}</p>
              <dl class="metadata">
                <div><dt>版本</dt><dd>{{ row.manifest.version }}</dd></div>
                <div><dt>类型</dt><dd>{{ row.manifest.kind === "javascript" ? "JSON + JavaScript" : "JSON 模块" }}</dd></div>
              </dl>
              <div class="commands">
                <h4>命令与授权范围</h4>
                <dl>
                  <div v-for="command in row.manifest.commands" :key="command.id">
                    <dt>{{ command.title }}</dt><dd>{{ scopeText(command) }}</dd>
                  </div>
                </dl>
              </div>
              <div class="actions">
                <button type="button" class="btn" :disabled="busy"
                  :aria-label="`${row.enabled ? '停用' : '启用'}${row.manifest.name}`"
                  @click="update(() => enablePlugin(row.manifest.id, !row.enabled))">
                  {{ row.enabled ? "停用" : "启用" }}
                </button>
                <button v-if="!row.official" type="button" class="btn remove" :disabled="busy"
                  :aria-label="`卸载${row.manifest.name}`" @click="uninstall(row)">
                  <Trash2 :size="15" aria-hidden="true" /> 卸载
                </button>
              </div>
            </div>
          </details>
        </li>
      </ul>
      <div v-else-if="ready && group.id === 'local'" class="empty-local">
        <span class="emblem"><PackagePlus :size="18" aria-hidden="true" /></span>
        <p>尚未安装本地插件。</p>
      </div>
    </section>
    <button ref="guideButton" type="button" class="guide-link" aria-labelledby="plugin-guide-link-label"
      aria-describedby="plugin-guide-link-description" @click="guideOpen = true">
      <span class="emblem"><BookOpen :size="19" aria-hidden="true" /></span>
      <span>
        <strong id="plugin-guide-link-label">插件开发文档</strong>
        <span id="plugin-guide-link-description">直接导入示例，或照着示例写自己的插件。</span>
      </span>
      <ArrowRight :size="18" aria-hidden="true" />
    </button>
  </article>
  <SettingsPluginGuide v-if="guideOpen" :desktop="desktop" :busy="busy" :error="error"
    :installed="rows.filter(row => !row.official).map(row => row.manifest.id)"
    @back="closeGuide" @install="installExample" />
</template>

<style scoped>
.plugins-settings { max-width: 860px; color: var(--ink); overflow-wrap: anywhere; }
.plugins-heading, .heading, .group-heading, .actions, button { display: flex; align-items: center; }
.plugins-heading { padding-block: 4px; }
.heading, .group-heading { gap: 12px; }
.group-heading { justify-content: space-between; flex-wrap: wrap; margin-bottom: 10px; }
.heading h2, .heading p, h3, h4 { margin: 0; }
.heading h2 { font: 600 26px/1.2 var(--serif); }
.heading p, .group-hint, dd, small { color: var(--muted); font-size: 13px; }
.heading p, .group-hint { margin: 5px 0 0; }
.emblem {
  width: 40px; height: 40px; border-radius: 12px; flex: none; display: grid; place-items: center;
  background: color-mix(in srgb, var(--seal) 12%, var(--sheet)); color: var(--seal);
}
.plugin-group { margin-block: 24px; }
h3 { font: 600 18px/1.3 var(--serif); }
h3 small { margin-inline-start: 6px; font-family: var(--sans); font-weight: 400; font-variant-numeric: tabular-nums; }
.group-heading .btn, .actions .btn { gap: 6px; white-space: nowrap; }
.plugin-list {
  list-style: none; margin: 0; padding: 0; border: 1px solid var(--line);
  border-radius: var(--radius); background: var(--sheet);
}
.plugin-list li + li { border-top: 1px solid var(--line); }
.plugin-entry > summary {
  display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center;
  gap: 12px; padding: 12px 14px; cursor: pointer; list-style: none; border-radius: inherit;
}
.plugin-entry > summary::-webkit-details-marker { display: none; }
.plugin-entry > summary:hover, .plugin-entry[open] > summary { background: color-mix(in srgb, var(--wash) 55%, var(--sheet)); }
.plugin-entry > summary:focus-visible { outline: 2px solid var(--seal); outline-offset: -2px; }
.plugin-list li:first-child .plugin-entry { border-radius: var(--radius) var(--radius) 0 0; }
.plugin-list li:last-child .plugin-entry { border-radius: 0 0 var(--radius) var(--radius); }
.plugin-list li:only-child .plugin-entry { border-radius: var(--radius); }
.row-copy { display: grid; min-width: 0; gap: 3px; }
.row-copy strong { font-size: 15px; }
.row-description { color: var(--muted); font-size: 13px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.plugin-state {
  display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
  border: 1px solid var(--line); border-radius: 999px; padding: 3px 8px;
  color: var(--muted); font-size: 12px;
}
.plugin-state::before { content: ""; width: 6px; height: 6px; border: 1px solid currentColor; border-radius: 50%; }
.plugin-state.is-enabled { color: var(--ink); background: color-mix(in srgb, var(--seal) 9%, var(--sheet)); }
.plugin-state.is-enabled::before { background: var(--seal); border-color: var(--seal); }
.disclosure { color: var(--muted); }
.plugin-entry[open] .disclosure { transform: rotate(180deg); }
.entry-details {
  display: grid; gap: 12px; padding: 13px 15px 15px; border-top: 1px solid var(--line);
  border-radius: inherit; background: color-mix(in srgb, var(--wash) 27%, var(--sheet)); font-size: 13px;
}
.full-description, .metadata, .commands dl, dd { margin: 0; }
.full-description { white-space: pre-wrap; }
.metadata, .commands dl div, .actions { display: flex; flex-wrap: wrap; gap: 6px 14px; }
.metadata div { display: flex; align-items: baseline; gap: 6px; }
.metadata dt, .commands h4 { font-weight: 600; }
.commands { border-top: 1px solid var(--line); padding-top: 10px; }
.commands dl { display: grid; gap: 4px; margin-top: 6px; }
.actions { gap: 6px; }
.remove { color: var(--muted); }
.empty-local {
  display: flex; align-items: center; gap: 10px; padding: 12px;
  border: 1px dashed var(--line); border-radius: var(--radius); font-size: 13px; color: var(--muted);
}
.empty-local .emblem { width: 34px; height: 34px; }
.empty-local p { margin: 0; }
.guide-link {
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px;
  width: 100%; padding: 12px; text-align: start; color: var(--ink); font: inherit; cursor: pointer;
  border: 1px solid var(--line); border-radius: var(--radius);
  background: color-mix(in srgb, var(--wash) 32%, var(--sheet));
}
.guide-link:hover { border-color: var(--seal); }
.guide-link:focus-visible { outline: 2px solid var(--seal); outline-offset: 2px; }
.guide-link strong { display: block; font-size: 15px; }
.guide-link strong + span { display: block; margin-top: 3px; color: var(--muted); font-size: 13px; }
.guide-link > svg { color: var(--seal); }
.problem { color: var(--seal); }
@media (max-width: 520px) {
  .plugin-entry > summary { gap: 7px; padding-inline: 10px; }
  .plugin-state { padding-inline: 6px; }
}
</style>
