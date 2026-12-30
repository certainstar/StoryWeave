<script setup lang="ts">
import { computed, ref } from "vue"
import AppIcon from "../../components/ui/AppIcon.vue"
import { formatSnapshotDisplay, savedTime, snapshotReference } from "../../domain/formatTime"
import { useWorkspace } from "../../stores/workspace"
import { useFeedback } from "../../stores/feedback"
import SnapshotPreview from "./SnapshotPreview.vue"

const store = useWorkspace()
const feedback = useFeedback()
const selected = ref("")
const busy = ref(false)
const last = computed(() => store.lastRestore)

const rows = computed(() =>
  store.snapshots.map((snapshot) => ({
    ...snapshot,
    display: formatSnapshotDisplay(snapshot.snapshotAt),
  })),
)

async function create() {
  if (busy.value) return
  busy.value = true
  try {
    if (await store.makeBackup()) feedback.pushToast("已创建快照。", "success")
  } catch (error) {
    feedback.pushToast(error instanceof Error ? error.message : "快照创建失败。", "error")
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <article class="card settings-panel settings-snapshot-card">
    <div class="settings-panel-head">
      <h2>快照</h2>
      <button class="btn primary" type="button" :disabled="busy" @click="create">{{ busy ? "正在保存…" : "做一份快照" }}</button>
    </div>
    <p class="lede">保留最近 10 份快照，未变化的内容共享存储。</p>
    <section v-if="last" class="receipt" role="status">
      <strong>已恢复快照</strong> · {{ savedTime(last.restoredAt) }}
      <div class="versions">
        <div>恢复前 · 上次保存 {{ savedTime(last.beforeSavedAt) }}
          <small>{{ snapshotReference(last.beforeSnapshotAt) }}</small>
        </div>
        <div>恢复后 · 上次保存 {{ savedTime(last.targetSavedAt) }}
          <small>{{ snapshotReference(last.snapshotAt) }}</small>
        </div>
      </div>
      <button v-if="rows.some(row => row.snapshotAt === last?.beforeSnapshotAt)" class="btn" :disabled="busy"
        @click="selected = last.beforeSnapshotAt">预览恢复前版本</button>
      <small v-else>恢复前版本已不在最近 10 份快照中。</small>
    </section>
    <p v-if="!rows.length" class="empty">还没有快照。</p>
    <ul v-else class="snapshot-list snapshot-list-rich">
      <li v-for="snapshot in rows" :key="snapshot.snapshotAt" class="snapshot-row-rich">
        <div class="snapshot-icon" aria-hidden="true">
          <AppIcon name="layers" :size="18" />
        </div>
        <p class="snapshot-meta">
          <time class="snapshot-at" :datetime="snapshot.display.datetime">{{ snapshot.display.primary }}</time>
          <span class="snapshot-relative">{{ snapshot.display.secondary }}</span>
        </p>
        <button class="btn snapshot-restore-btn" type="button" :disabled="busy" @click="selected = snapshot.snapshotAt">预览与恢复</button>
      </li>
    </ul>
  </article>
  <SnapshotPreview v-if="selected" :stamp="selected" @close="selected = ''" />
</template>

<style scoped>
.receipt {
  margin: 16px 0; padding: 16px 18px; border-radius: 12px; background: var(--wash);
  font-size: 14px; font-variant-numeric: tabular-nums; line-height: 1.7;
}
.receipt strong { color: var(--seal); }
.receipt small { display: block; color: var(--muted); font-size: 13px; }
.versions { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 270px), 1fr)); gap: 10px; margin: 12px 0; }
.snapshot-restore-btn { white-space: nowrap; }
</style>