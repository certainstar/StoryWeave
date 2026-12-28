<script setup lang="ts">
import { useWorkspace } from "../../stores/workspace"

const store = useWorkspace()
</script>

<template>
  <div class="status save-status" :data-phase="store.savePhase" :data-slow="store.slowSave || undefined">
    <template v-if="store.savePhase === 'error'">
      <button
        v-if="store.canRetrySave"
        class="save-status__retry"
        type="button"
        aria-describedby="save-error"
        @click="store.flushPending()"
      >保存失败 · 重试</button>
      <span v-else tabindex="0" aria-describedby="save-error">操作失败</span>
      <span id="save-error" class="save-status__detail" role="tooltip">{{ store.statusLabel }}</span>
    </template>
    <template v-else>
      <span class="save-status__dot" aria-hidden="true"></span>
      <span :title="store.statusLabel">
        上次保存 <span class="save-status__time">{{ store.savedAt || "--:--:--" }}</span>
      </span>
    </template>
    <span class="save-status__announcement" role="status">{{ store.savePhase === 'error' ? store.statusLabel : store.slowSave ? '正在保存' : '' }}</span>
  </div>
</template>
