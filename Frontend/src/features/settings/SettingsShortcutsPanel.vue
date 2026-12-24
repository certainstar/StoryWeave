<script setup lang="ts">
import { isTauri } from "@tauri-apps/api/core"
import { VIEWS } from "../../domain/types"
import { viewShortcutLabel } from "../shell/viewShortcuts"

const mac = /Mac/.test(navigator.platform)
const rows = [
  ...(isTauri() ? [{ keys: mac ? "⌘⇧N" : "Ctrl+Shift+N", action: "新建窗口" }] : []),
  ...VIEWS.map((view) => ({
    keys: viewShortcutLabel(view.index),
    action: view.label,
  })),
  { keys: "顶栏齿轮", action: "设置" },
  { keys: "Shift+F10", action: "选中卡片的右键操作" },
  { keys: mac ? "⌘F" : "Ctrl+F", action: "查找本章" },
  { keys: mac ? "⌘⇧F" : "Ctrl+Shift+F", action: "替换本章文字" },
  { keys: "Enter / Shift+Enter", action: "查找下一处 / 上一处" },
  { keys: mac ? "⌘Z" : "Ctrl+Z", action: "撤销编辑或整批替换" },
  { keys: "Esc", action: "先关闭浮层，再退出全屏写作" },
]
</script>

<template>
  <article class="card settings-panel settings-shortcuts-card">
    <h2>快捷键</h2>
    <p class="lede">在输入框外切换页面；查找和替换快捷键在章节正文中使用。</p>
    <div class="shortcut-grid">
      <div v-for="row in rows" :key="`${row.keys}-${row.action}`" class="shortcut-chip">
        <kbd>{{ row.keys }}</kbd>
        <span>{{ row.action }}</span>
      </div>
    </div>
  </article>
</template>