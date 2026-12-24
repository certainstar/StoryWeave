<script setup lang="ts">
import { computed, ref, useTemplateRef } from "vue"
import { estimateGridColumns, handleGridArrowKey } from "../../domain/gridKeyboard"
import { reorderIds } from "../../domain/reorder"
import { useWorkspace } from "../../stores/workspace"
import { useInspector } from "../shell/inspectorContext"
import PageHead from "../shell/PageHead.vue"
import ChapterEditor from "./ChapterEditor.vue"
import ChapterListCard from "./ChapterListCard.vue"
import SceneChain from "./SceneChain.vue"

const store = useWorkspace()
const inspector = useInspector()
const grid = useTemplateRef("grid")
const editorFullscreen = ref(false)
const dragChapterId = ref("")
const sorted = computed(() => [...store.chapters].sort((a, b) => a.sortOrder - b.sortOrder))
const editing = computed(() => {
  const target = store.selection
  const id = target?.kind === "scene"
    ? store.scenes.find((scene) => scene.id === target.id)?.chapterId
    : target?.kind === "chapter" ? target.id : undefined
  return store.chapters.find((chapter) => chapter.id === id)
})

function keepEditorFocus(event: MouseEvent) {
  // macOS 的 Control + 单击也会打开上下文菜单。
  if (event.button === 2 || event.ctrlKey) event.preventDefault()
}

function onGridKey(event: KeyboardEvent) {
  const el = grid.value
  if (!el) return
  const cols = estimateGridColumns(el, 220, 10)
  handleGridArrowKey(event, sorted.value.map((chapter) => chapter.id), editing.value?.id, cols, (id) => {
    store.select({ kind: "chapter", id })
    el.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: "nearest" })
  })
}

function onChapterDrop(targetId: string) {
  if (!dragChapterId.value || dragChapterId.value === targetId) return
  const ids = sorted.value.map((chapter) => chapter.id)
  const from = ids.indexOf(dragChapterId.value)
  const to = ids.indexOf(targetId)
  dragChapterId.value = ""
  void store.applyChapterOrder(reorderIds(ids, from, to))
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
  <div class="toolbar">
    <button class="btn primary" type="button" @click="store.createChapter()">新建章节</button>
  </div>
  <p v-if="!sorted.length" class="empty">还没有章节。</p>
  <div v-else ref="grid" class="chapter-grid" tabindex="0" aria-label="章节列表" @keydown="onGridKey">
    <ChapterListCard
      v-for="chapter in sorted"
      :key="chapter.id"
      :data-id="chapter.id"
      :chapter="chapter"
      :selected="editing?.id === chapter.id"
      :dragging="dragChapterId === chapter.id"
      aria-keyshortcuts="Shift+F10"
      @mousedown="keepEditorFocus"
      @contextmenu.prevent.stop="inspector.inspect({ kind: 'chapter', id: chapter.id })"
      @select="store.select({ kind: 'chapter', id: chapter.id })"
      @drag-start="dragChapterId = chapter.id"
      @drag-end="dragChapterId = ''"
      @drop="onChapterDrop(chapter.id)"
    />
  </div>
  <template v-if="editing && store.project">
    <SceneChain :chapter-id="editing.id" />
    <div class="manuscript" :class="{ 'editor-fullscreen': editorFullscreen }">
      <ChapterEditor
        :key="`editor:${store.project.id}:${editing.id}`"
        :chapter-id="editing.id"
        :chapter-title="editing.title"
        :chapter-number="editing.sortOrder"
        :content="editing.content"
        :fullscreen="editorFullscreen"
        @input="onInput"
        @toggle-fullscreen="editorFullscreen = !editorFullscreen"
        @exit-fullscreen="editorFullscreen = false"
      />
    </div>
  </template>
  <p v-else-if="sorted.length" class="empty">选择一章后可以编辑正文。</p>
</template>