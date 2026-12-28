<script setup lang="ts">
import { Plus } from "lucide-vue-next"
import { computed, nextTick, ref, useTemplateRef, watch } from "vue"
import { estimateGridColumns } from "../../domain/gridKeyboard"
import { reorderIds } from "../../domain/reorder"
import { useFeedback } from "../../stores/feedback"
import { useWorkspace } from "../../stores/workspace"
import ManuscriptExport from "../export/ManuscriptExport.vue"
import { useInspector } from "../shell/inspectorContext"
import PageHead from "../shell/PageHead.vue"
import ChapterEditor from "./ChapterEditor.vue"
import ChapterListCard from "./ChapterListCard.vue"
import ListLayoutSwitch from "./ListLayoutSwitch.vue"
import { navigateList, useCompactList } from "./projectList"
import SceneChain from "./SceneChain.vue"

const store = useWorkspace()
const feedback = useFeedback()
const inspector = useInspector()
const grid = useTemplateRef("grid")
const editor = useTemplateRef("editor")
const compact = useCompactList("chapters", () => store.project?.id)
const switching = ref(false)
const editorFullscreen = ref(false)
const dragChapterId = ref("")
const dropTarget = ref("")
const ordering = ref(false)
const sorted = computed(() => [...store.chapters].sort((a, b) => a.sortOrder - b.sortOrder))
const ids = computed(() => sorted.value.map(chapter => chapter.id))
const editing = computed(() => {
  const target = store.selection
  const id = target?.kind === "scene"
    ? store.scenes.find((scene) => scene.id === target.id)?.chapterId
    : target?.kind === "chapter" ? target.id : undefined
  return store.chapters.find((chapter) => chapter.id === id)
})

// 在全屏内翻章时只滚动目录本身，不改变稿纸在工作区内的位置。
watch([grid, compact, () => editing.value?.id, ids], () => {
  const list = grid.value
  const row = list?.querySelector<HTMLElement>('[aria-current="true"]')
  if (!compact.value || !list || !row) return
  if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
  else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
    list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
  }
}, { flush: "post" })

function keepEditorFocus(event: MouseEvent) {
  // macOS 的 Control + 单击也会打开上下文菜单。
  if (event.button === 2 || event.ctrlKey) event.preventDefault()
}

async function switchChapter(id: string, focusEditor = false) {
  if (switching.value || !sorted.value.some(item => item.id === id)) return
  switching.value = true
  try {
    await store.select({ kind: "chapter", id })
    await nextTick()
    if (focusEditor && editing.value?.id === id) editor.value?.focus()
  } finally {
    switching.value = false
  }
}

function onGridKey(event: KeyboardEvent) {
  const el = grid.value
  if (!el) return
  if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
    event.preventDefault()
    const from = ids.value.indexOf((event.target as HTMLElement).dataset.id ?? "")
    void moveChapter(from, from + (event.key === "ArrowUp" ? -1 : 1), true)
    return
  }
  if (!switching.value) navigateList(event, ids.value, compact.value ? 1 : estimateGridColumns(el), switchChapter)
}

async function moveChapter(from: number, to: number, keyboard = false) {
  const next = reorderIds(ids.value, from, to)
  if (ordering.value || next === ids.value) return
  const owner = store.project
  ordering.value = true
  try {
    await store.applyChapterOrder(next)
    if (keyboard && owner === store.project) {
      await nextTick()
      const row = grid.value?.querySelector<HTMLElement>(`[data-id="${CSS.escape(next[to])}"]`)
      row?.focus({ preventScroll: true })
      row?.scrollIntoView({ block: "nearest" })
    }
  } catch (error) {
    if (owner === store.project) feedback.pushToast(error instanceof Error ? error.message : "未能调整章节顺序，请重试。", "error")
  } finally {
    ordering.value = false
  }
}

function endDrag() {
  dragChapterId.value = ""
  dropTarget.value = ""
}

function onChapterDrop(targetId: string) {
  const from = ids.value.indexOf(dragChapterId.value)
  endDrag()
  void moveChapter(from, ids.value.indexOf(targetId))
}

// 监听器绑定编辑器实例对应的章节，侧栏目标变化不参与正文保存。
const onInput = computed(() => {
  const chapter = editing.value
  return (value: string) => {
    if (!chapter || chapter !== editing.value || chapter.content === value) return
    chapter.content = value
    store.scheduleChapter(chapter.id)
  }
})
</script>

<template>
  <PageHead view="chapters" :meta="`${store.chapters.length} 章`" />
  <div class="toolbar chapter-tools">
    <button class="btn primary" type="button" @click="store.createChapter()"><Plus :size="16" />新建章节</button>
    <ManuscriptExport :current-id="editing?.id" />
    <ListLayoutSwitch v-model="compact" label="章节展示方式" compact-label="目录" />
  </div>
  <p v-if="!sorted.length" class="empty">还没有章节。</p>
  <div v-else ref="grid" :class="compact ? 'chapter-catalog' : 'chapter-grid'"
    role="group" :aria-label="compact ? '章节目录' : '章节列表'" @keydown="onGridKey">
    <ChapterListCard
      v-for="chapter in sorted"
      :key="chapter.id"
      :chapter="chapter"
      :compact="compact"
      :tabindex="(editing?.id ?? ids[0]) === chapter.id ? 0 : -1"
      :selected="editing?.id === chapter.id"
      :dragging="dragChapterId === chapter.id"
      :class="{ 'is-drop-target': dragChapterId && dragChapterId !== chapter.id && dropTarget === chapter.id }"
      aria-keyshortcuts="Shift+F10 Alt+ArrowUp Alt+ArrowDown"
      @mousedown="keepEditorFocus"
      @contextmenu.prevent.stop="inspector.inspect({ kind: 'chapter', id: chapter.id })"
      @select="switchChapter(chapter.id, true)"
      @drag-start="dragChapterId = chapter.id"
      @dragenter="dropTarget = chapter.id"
      @drag-end="endDrag"
      @drop="onChapterDrop(chapter.id)"
    />
  </div>
  <template v-if="editing && store.project">
    <SceneChain :chapter-id="editing.id" />
    <div class="manuscript" :class="{ 'editor-fullscreen': editorFullscreen }">
      <ChapterEditor
        ref="editor"
        :key="`editor:${store.project.id}:${editing.id}`"
        :chapters="sorted"
        :switching="switching"
        :chapter-id="editing.id"
        :chapter-title="editing.title"
        :chapter-number="editing.sortOrder"
        :content="editing.content"
        :fullscreen="editorFullscreen"
        @input="onInput"
        @navigate="switchChapter($event, true)"
        @toggle-fullscreen="editorFullscreen = !editorFullscreen"
        @exit-fullscreen="editorFullscreen = false"
      />
    </div>
  </template>
  <p v-else-if="sorted.length" class="empty">选择一章后可以编辑正文。</p>
</template>