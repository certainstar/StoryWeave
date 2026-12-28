<script setup lang="ts">
import { computed } from "vue"
import { isTauri } from "@tauri-apps/api/core"
import { VIEWS } from "../../domain/types"
import { useWorkspace } from "../../stores/workspace"
import { viewShortcutLabel } from "../shell/viewShortcuts"

const store = useWorkspace()
const mac = /Mac/.test(navigator.platform)
const chapterRows = [
  { keys: mac ? "⌘F" : "Ctrl+F", action: "查找本章" },
  { keys: mac ? "⌘⇧F" : "Ctrl+Shift+F", action: "替换本章文字" },
  { keys: "Enter / Shift+Enter", action: "查找下一处 / 上一处" },
  { keys: mac ? "⌘Z" : "Ctrl+Z", action: "撤销编辑或整批替换" },
]
const chapters = computed(() => store.enabled("chapters"))
const rows = computed(() => [
  ...(isTauri() ? [{ keys: mac ? "⌘⇧N" : "Ctrl+Shift+N", action: "新建窗口" }] : []),
  ...VIEWS.flatMap(view => {
    const keys = viewShortcutLabel(view.index)
    return keys && store.enabled(view.id) ? [{ keys, action: view.label }] : []
  }),
  { keys: "顶栏齿轮", action: "设置" },
  { keys: "Shift+F10", action: "选中卡片的右键操作" },
  ...(chapters.value ? chapterRows : []),
  { keys: "Esc", action: chapters.value ? "先关闭浮层，再退出全屏写作" : "关闭浮层" },
])
</script>

<template>
  <article class="card settings-panel settings-shortcuts-card">
    <h2>快捷键</h2>
    <p class="lede">在输入框外切换页面。<template v-if="chapters">查找和替换快捷键在章节正文中使用。</template></p>
    <div class="shortcut-grid">
      <div v-for="row in rows" :key="`${row.keys}-${row.action}`" class="shortcut-chip">
        <kbd>{{ row.keys }}</kbd>
        <span>{{ row.action }}</span>
      </div>
    </div>
  </article>
</template>