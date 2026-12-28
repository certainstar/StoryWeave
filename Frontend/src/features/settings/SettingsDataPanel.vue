<script setup lang="ts">
import { computed } from "vue"
import { Copy, Database } from "lucide-vue-next"
import { useFeedback } from "../../stores/feedback"

const props = defineProps<{ path: string }>()
const feedback = useFeedback()

const parts = computed(() => {
  const raw = props.path
  const slash = Math.max(raw.lastIndexOf("/"), raw.lastIndexOf("\\"))
  return {
    dir: raw.startsWith("memory://") ? "浏览器本地存储" : raw.slice(0, slash + 1),
    file: raw.slice(slash + 1),
  }
})

async function copyPath() {
  if (!props.path) return
  try {
    await navigator.clipboard.writeText(props.path)
    feedback.pushToast("路径已复制", "success", 1800)
  } catch {
    feedback.pushToast("无法复制到剪贴板", "error")
  }
}
</script>

<template>
  <article class="card settings-panel data-path-card">
    <div class="settings-panel-head">
      <h2>数据位置</h2>
      <button
        v-if="path"
        class="btn data-path-copy"
        type="button"
        title="复制完整路径"
        aria-label="复制完整路径"
        @click="copyPath"
      >
        <Copy :size="16" :stroke-width="1.75" aria-hidden="true" />
        复制路径
      </button>
    </div>
    <p v-if="!path" class="empty">项目还没有打开。</p>
    <div v-else class="data-path-body">
      <span class="data-path-icon" aria-hidden="true">
        <Database :size="21" :stroke-width="1.65" />
      </span>
      <div class="data-path-details">
        <span class="data-path-file" dir="ltr">{{ parts.file }}</span>
        <span v-if="parts.dir" class="data-path-dir" dir="ltr">{{ parts.dir }}</span>
      </div>
    </div>
  </article>
</template>