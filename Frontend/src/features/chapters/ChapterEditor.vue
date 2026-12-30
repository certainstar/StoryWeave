<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { ChevronDown, ChevronLeft, ChevronRight, ListPlus, Pin, Puzzle, Search, SlidersHorizontal } from "lucide-vue-next"
import AppIcon from "../../components/ui/AppIcon.vue"
import { ageLabel, storyAge } from "../../domain/storyDate"
import { useWorkspace } from "../../stores/workspace"
import { useInspector } from "../shell/inspectorContext"
import EditorPicker from "./EditorPicker.vue"
import { neighboringChapters, type ChapterLink } from "./chapterNavigation"
import { insertOptions, insertText } from "./editorToolbar"
import EditorRevision from "./EditorRevision.vue"
import EditorPlugins from "./EditorPlugins.vue"
import EditorSettings from "./EditorSettings.vue"
import { useEditorPreferences } from "./editorPreferences"
import { useChapterEditor, type RevisionMode } from "./useChapterEditor"
import type { AgeBasis } from "./writingAssist"

const props = defineProps<{
  chapterId: string
  chapterTitle: string
  chapterNumber: number
  chapters: ChapterLink[]
  switching: boolean
  content: string
  fullscreen?: boolean
}>()
const emit = defineEmits<{ input: [string]; exitFullscreen: []; toggleFullscreen: []; navigate: [id: string] }>()

const store = useWorkspace()
const inspector = useInspector()
const prefs = useEditorPreferences()
const shell = ref<HTMLElement>()
const popover = ref<HTMLElement>()
const panel = ref<"insert" | "settings" | "revise" | "directory">()
const pluginsOpen = ref(false)
const adjacent = computed(() => neighboringChapters(props.chapters, props.chapterId))
const revision = ref<InstanceType<typeof EditorRevision>>()
const mode = ref<RevisionMode>("find")
const modes = { find: "查找", replace: "替换", repeat: "查重词" } as const
const groups = [
  { id: "insert", label: "插入", icon: ListPlus },
  { id: "revise", label: "改稿", icon: Search },
  { id: "settings", label: "写作设置", icon: SlidersHorizontal },
] as const
const pinnedId = ref("")
const sceneId = ref("")
const scenes = computed(() => store.scenes
  .filter(scene => scene.chapterId === props.chapterId)
  .sort((a, b) => a.sortOrder - b.sortOrder))
const charactersEnabled = computed(() => store.enabled("characters"))
const characters = computed(() => charactersEnabled.value ? store.characters : [])
const options = computed(() => insertOptions(characters.value, scenes.value))
const basis = computed<AgeBasis>(() => {
  const scene = scenes.value.find(item => item.id === sceneId.value)
  if (scene) return { label: `场景「${scene.title}」`, date: scene.storyDate }
  return { label: "章节日期", date: store.chapters.find(item => item.id === props.chapterId)?.storyDate }
})
const people = computed(() => characters.value.map(person => ({
  id: person.id, name: person.name, aliases: [...person.aliases], role: person.role, status: person.status,
  personality: person.personality, goal: person.goal, background: person.background, birthDate: person.birthDate,
})))
const pinned = computed(() => people.value.find(person => person.id === pinnedId.value))
const { host, view, total, selected, closeAssist, documentRevision } = useChapterEditor({
  projectId: store.project!.id,
  chapterId: props.chapterId,
  content: () => props.content,
  layout: () => [props.fullscreen, panel.value === "revise", mode.value, pinned.value?.id],
  people, basis, prefs, revise, inspect,
  input: text => emit("input", text),
  pin: id => { pinnedId.value = id },
})

watch(scenes, list => {
  if (!list.some(scene => scene.id === sceneId.value)) sceneId.value = ""
})
watch(() => charactersEnabled.value && prefs.assist, enabled => {
  if (!enabled) pinnedId.value = ""
})

function inspect(id: string) {
  if (charactersEnabled.value) inspector.inspect({ kind: "character", id })
}

function revise(next: RevisionMode) {
  closeAssist()
  mode.value = next
  panel.value = "revise"
  void nextTick(() => revision.value?.focus())
}

function closePanel() {
  panel.value = undefined
  view.value?.focus()
}

function openPlugins() {
  if (!view.value || props.switching || view.value.compositionStarted || view.value.state.readOnly) return
  closeAssist()
  panel.value = undefined
  pluginsOpen.value = true
}

function closePlugins() {
  pluginsOpen.value = false
  void nextTick(() => view.value?.focus())
}

function navigate(id?: string) {
  if (!id || props.switching || view.value?.compositionStarted) return
  closeAssist()
  closePanel()
  if (id !== props.chapterId) emit("navigate", id)
}

function insert(text: string) {
  if (view.value && insertText(view.value, text)) closePanel()
}

defineExpose({ focus: () => view.value?.focus() })

function togglePanel(next: NonNullable<typeof panel.value>) {
  if (panel.value === next) closePanel()
  else if (next === "revise") revise("find")
  else {
    closeAssist()
    panel.value = next
  }
}

watch(popover, (el, _, cleanup) => {
  if (!el) return
  // 工具浮层不占稿纸高度。若工作区只露出工具栏，则只滚动到足够显示选项的位置。
  if (el.getBoundingClientRect().bottom > window.innerHeight) el.scrollIntoView({ block: "nearest" })
  function dismiss(event: Event) {
    const target = event.target
    if (!(target instanceof Element) || el?.contains(target) || target.closest(".editor-toolbar")) return
    // 下拉选项挂在 body，仍属于当前设置面板。
    const menu = target.closest('[role="listbox"]')
    if (menu && el?.querySelector('[role="combobox"]')?.getAttribute("aria-controls") === menu.id) return
    panel.value = undefined
  }
  document.addEventListener("pointerdown", dismiss, true)
  document.addEventListener("focusin", dismiss)
  cleanup(() => {
    document.removeEventListener("pointerdown", dismiss, true)
    document.removeEventListener("focusin", dismiss)
  })
}, { flush: "post" })

function toggleFullscreen() {
  closeAssist()
  if (panel.value !== "revise") panel.value = undefined
  emit("toggleFullscreen")
  view.value?.focus()
}

function onDocKey(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing ||
    event.keyCode === 229 || view.value?.compositionStarted || event.repeat) return
  const inInspector = event.target instanceof Element && event.target.closest(".inspector")
  const inCard = event.target instanceof Element && event.target.closest(".cm-person-info")
  if (!inInspector && !inCard && event.target !== document.body && !shell.value?.contains(event.target as Node)) return
  if (shell.value?.closest(".is-inspector-open")) {
    inspector.close()
    view.value?.focus()
  } else if (!closeAssist()) {
    if (panel.value) closePanel()
    else if (props.fullscreen) emit("exitFullscreen")
    else return
  }
  event.preventDefault()
  event.stopPropagation()
}
onMounted(() => document.addEventListener("keydown", onDocKey))
onBeforeUnmount(() => document.removeEventListener("keydown", onDocKey))
</script>

<template>
  <div ref="shell" class="editor-shell" :class="{ 'is-fullscreen': fullscreen }"
    :style="{ '--prose-size': `${prefs.fontSize}px`, '--prose-width': `${prefs.columns}em`, '--prose-leading': prefs.lineHeight }">
    <div class="editor-toolbar" role="group" aria-label="正文工具">
      <div class="chapter-navigation">
        <button type="button" class="editor-command" aria-label="上一章" :disabled="switching || !adjacent.previous"
          @click="navigate(adjacent.previous)"><ChevronLeft :size="16" /></button>
        <button class="manuscript-title" type="button" :aria-expanded="panel === 'directory'" :disabled="switching"
          :aria-label="`章节目录，第 ${chapterNumber} 章 ${chapterTitle}`" @click="togglePanel('directory')">
          <span class="chapter-index">第 {{ chapterNumber }} 章</span>
          <strong :title="chapterTitle">{{ chapterTitle }}</strong>
          <ChevronDown :size="14" />
        </button>
        <button type="button" class="editor-command" aria-label="下一章" :disabled="switching || !adjacent.next"
          @click="navigate(adjacent.next)"><ChevronRight :size="16" /></button>
      </div>
      <span class="editor-meta"><span v-if="selected">选中 {{ selected }}</span>{{ total }} 字</span>
      <button v-for="group in groups" :key="group.id" type="button" class="editor-command"
        :aria-expanded="panel === group.id" :aria-label="group.label" @click="togglePanel(group.id)">
        <component :is="group.icon" :size="16" :stroke-width="1.8" /><span>{{ group.label }}</span>
      </button>
      <button type="button" class="editor-command" :disabled="switching" aria-label="插件工具" aria-haspopup="dialog"
        @click="openPlugins"><Puzzle :size="16" :stroke-width="1.8" /><span>插件工具</span></button>
      <button class="editor-command fullscreen-toggle" type="button" :aria-pressed="fullscreen"
        :aria-keyshortcuts="fullscreen ? 'Escape' : undefined"
        :aria-label="fullscreen ? '退出全屏' : '全屏编写'" @click="toggleFullscreen">
        <AppIcon :name="fullscreen ? 'minimize' : 'maximize'" :size="18" />
      </button>
    </div>
    <div v-if="view && panel === 'revise'" class="editor-panel">
        <div class="revision-modes">
          <button v-for="(label, key) in modes" :key="key" type="button" class="editor-command"
            :aria-pressed="mode === key" @click="revise(key)">{{ label }}</button>
        </div>
        <EditorRevision ref="revision" :key="mode" :view="view" :mode="mode" @close="closePanel" />
    </div>
    <div v-else-if="view && panel" :key="panel" ref="popover" class="editor-popover" :class="`is-${panel}`"
      role="group" :aria-label="panel === 'settings' ? '写作设置面板' : panel === 'directory' ? '切换章节' : '快速插入'">
      <EditorSettings v-if="panel === 'settings'" v-model:scene-id="sceneId" :prefs="prefs" :scenes="scenes"
        :characters-enabled="charactersEnabled" @close="closePanel" />
      <EditorPicker v-else-if="panel === 'directory'" :chapters="chapters" :current-id="chapterId" @pick="navigate" @close="closePanel" />
      <EditorPicker v-else :options="options" :scenes-only="!charactersEnabled" @pick="insert" @close="closePanel" />
    </div>
    <div v-if="pinned" class="editor-pinned" @mousedown.prevent>
      <Pin :size="15" />
      <strong>{{ pinned.name }}</strong>
      <span>{{ ageLabel(storyAge(pinned.birthDate, basis.date)) }} · {{ basis.label }} {{ basis.date || "未填" }}</span>
      <button class="editor-command" type="button" @click="inspect(pinned.id)">查看档案</button>
      <button class="editor-command" type="button" aria-label="取消固定" @click="pinnedId = ''">
        <AppIcon name="close" :size="16" />
      </button>
      <p v-if="pinned.background || pinned.personality || pinned.goal">
        {{ pinned.background || pinned.personality || pinned.goal }}
      </p>
    </div>
    <!-- 在 CodeMirror 默认的 Esc 取消选区前处理浮层和全屏，保留作者选区。 -->
    <div ref="host" class="editor" @keydown.capture="onDocKey"></div>
    <EditorPlugins v-if="pluginsOpen && view" :view="view" :chapter-id="chapterId"
      :revision="documentRevision" :switching="switching" @close="closePlugins" />
  </div>
</template>