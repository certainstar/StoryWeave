<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue"
import { X } from "lucide-vue-next"
import AppIcon from "../../components/ui/AppIcon.vue"
import SwSelect from "../../components/ui/SwSelect.vue"
import { savedTime, snapshotReference } from "../../domain/formatTime"
import type { SnapshotChapter, SnapshotComparison } from "../../domain/snapshot"
import { ApiError } from "../../repositories/errors"
import { useWorkspace } from "../../stores/workspace"

const props = defineProps<{ stamp: string }>()
const emit = defineEmits<{ close: [] }>()
const store = useWorkspace()
const projectId = store.project?.id
const modal = ref<HTMLDialogElement>()
const comparison = shallowRef<SnapshotComparison>()
const pair = shallowRef<SnapshotChapter>()
const selected = ref("")
const restoring = ref(false)
const error = ref("")
const sides = ["current", "target"] as const
const side = ref<typeof sides[number]>("target")
const labels = { current: "当前版本", target: "恢复后" }
const sections: Record<string, string> = {
  project: "项目信息", characters: "人物", relations: "关系", events: "事件", arcs: "故事线",
  chapters: "章节", scenes: "场景", notes: "笔记", layout: "关系图布局", vocab: "词表",
  settings: "工作台设置", world: "世界设定", thread: "伏笔", map: "地图", asset: "地图底图",
}
const differences = computed(() => Object.entries(comparison.value?.changes ?? {}).flatMap(([kind, change]) => {
  const text = [["新增", change.added.length], ["修改", change.modified.length], ["移除", change.removed.length]]
    .filter(([, count]) => count).map(([label, count]) => `${label} ${count}`).join("、")
  return text ? [`${sections[kind] ?? kind}：${text}`] : []
}))
const chapters = computed(() => {
  const data = comparison.value
  if (!data) return []
  const changes = data.changes.chapters
  const status = new Map<string, string>()
  changes?.added.forEach(id => status.set(id, "新增"))
  changes?.removed.forEach(id => status.set(id, "移除"))
  changes?.modified.forEach(id => status.set(id, "修改"))
  const items = new Map(data.target.chapters.map(ch => [ch.id, ch]))
  for (const chapter of data.current.chapters) if (!items.has(chapter.id)) items.set(chapter.id, chapter)
  return Array.from(items.values(), ({ id, title }) => ({
    value: id, label: title || "未命名章节", detail: status.get(id),
  }))
})
const columns = computed(() => {
  const data = comparison.value
  if (!data) return []
  return sides.map(key => {
    const version = data[key]
    const index = version.chapters.findIndex(ch => ch.id === selected.value)
    return {
      key, version, words: version.chapters.reduce((total, chapter) => total + chapter.words, 0),
      title: index < 0 ? "" : `第 ${index + 1} 章　${version.chapters[index].title || "未命名章节"}`,
    }
  })
})

let request = 0
function release(data?: SnapshotComparison) {
  if (data) void store.closeBackupPreview(data)?.catch(() => {})
}
async function refresh() {
  const seq = ++request
  error.value = ""
  const old = comparison.value
  comparison.value = undefined
  pair.value = undefined
  try {
    if (old) await store.closeBackupPreview(old)
    if (seq !== request) return
    const data = await store.previewBackup(props.stamp)
    if (seq !== request || data.projectId !== projectId) return release(data)
    comparison.value = data
    selected.value = (chapters.value.find(ch => ch.detail) ?? chapters.value[0])?.value ?? ""
    await readChapter()
  } catch (e) {
    if (seq === request) {
      error.value = e instanceof ApiError && e.code === "BACKUP_ERROR"
        ? "快照不存在或未通过完整性检查。当前项目未被替换，请选择其他快照。"
        : e instanceof Error ? e.message : "无法读取快照，请重试。"
    }
  }
}
async function readChapter() {
  const data = comparison.value
  if (!data || !selected.value) return
  const seq = ++request
  pair.value = undefined
  try {
    const text = await store.previewChapter(data, selected.value)
    if (seq === request) pair.value = text
  } catch (e) {
    if (seq === request) error.value = e instanceof Error ? e.message : "章节读取失败，请刷新对比。"
  }
}
function chooseChapter(id: string) {
  if (id === selected.value) return
  selected.value = id
  void readChapter()
}
async function restore() {
  if (restoring.value || !comparison.value || error.value) return
  restoring.value = true
  try {
    if (await store.restoreBackup(props.stamp, comparison.value)) emit("close")
    else error.value = "未完成恢复，请确认当前改动已保存。"
  } catch (e) {
    error.value = e instanceof Error ? e.message : "无法恢复快照，请刷新后重试。"
  } finally {
    restoring.value = false
  }
}
watch(() => store.project?.id, id => { if (id !== projectId) emit("close") })
onMounted(() => {
  modal.value?.showModal()
  void refresh()
})
onBeforeUnmount(() => {
  request++
  release(comparison.value)
  modal.value?.close()
})
</script>

<template>
  <dialog ref="modal" class="comparison" aria-labelledby="compare-heading"
    @cancel.prevent="!restoring && emit('close')" @keydown.stop>
    <header>
      <h2 id="compare-heading">恢复快照</h2>
      <button class="dismiss" aria-label="关闭" :disabled="restoring" @click="emit('close')"><X :size="19" /></button>
    </header>
    <div v-if="error" class="notice" role="alert">
      <p>{{ error }}</p>
      <button class="btn" @click="refresh">刷新对比</button>
    </div>
    <p v-else-if="!comparison" class="notice" role="status">正在核对两个版本…</p>
    <template v-else>
      <div class="switcher">
        <button v-for="key in sides" :key="key" :aria-pressed="side === key" @click="side = key">{{ labels[key] }}</button>
      </div>
      <div class="scroll">
        <div class="spread">
          <section v-for="{ key, version, words } in columns" :key="key" :class="{ hidden: side !== key }">
            <h3>{{ labels[key] }}<span>{{ version.chapters.length }} 章 · {{ words.toLocaleString() }} 字</span></h3>
            <strong v-if="comparison.current.name !== comparison.target.name">{{ version.name }}</strong>
            <p>上次保存　{{ savedTime(version.savedAt) }}</p>
            <template v-if="key === 'current'">
              <p v-if="comparison.latestAt">最近快照　{{ snapshotReference(comparison.latestAt) }}</p>
              <small v-if="!comparison.latestAt">暂无参考快照</small>
              <small v-else-if="comparison.matchesLatest === null">无法核对最近快照</small>
              <small v-else>{{ comparison.matchesLatest ? "内容与最近快照一致" : "内容与最近快照不同" }}</small>
            </template>
            <p v-else>来源快照　{{ snapshotReference(comparison.snapshotAt) }}</p>
          </section>
        </div>
        <div class="changes">
          <strong>恢复后变化</strong>
          <span v-for="text in differences" :key="text">{{ text }}</span>
          <span v-if="!differences.length">两个版本内容一致</span>
        </div>
        <template v-if="chapters.length">
          <div class="chapter">
            <label for="snapshot-chapter">正文对照</label>
            <SwSelect id="snapshot-chapter" class="chapter-picker" compact
              :model-value="selected" :options="chapters" :disabled="restoring" :menu-target="modal"
              aria-label="选择预览章节" @update:model-value="chooseChapter">
              <template #icon><AppIcon name="book-open" :size="16" /></template>
            </SwSelect>
          </div>
          <div v-if="pair" class="spread prose">
            <section v-for="{ key, title } in columns" :key="key" :class="{ hidden: side !== key }">
              <strong>{{ title }}</strong>
              <p v-if="pair[key]">{{ pair[key] }}</p>
              <small v-else>{{ pair[key] === null ? "此版本没有这一章" : "本章暂无正文" }}</small>
            </section>
          </div>
          <p v-else class="notice" role="status">正在读取正文…</p>
        </template>
        <p v-else class="notice">两个版本均无章节。</p>
      </div>
    </template>
    <footer>
      <small>将自动保留恢复前版本，计入最近 10 份快照。</small>
      <button class="btn" :disabled="restoring" @click="emit('close')">取消</button>
      <button class="btn primary" :disabled="restoring || !!error || !comparison || (!!selected && !pair)" @click="restore">
        {{ restoring ? "正在恢复…" : "确认恢复" }}
      </button>
    </footer>
  </dialog>
</template>

<style scoped>
.comparison {
  width: min(960px, 94vw); max-height: min(88dvh, 860px); padding: 0; margin: auto;
  background: var(--sheet); color: var(--ink); border: 1px solid var(--line); border-radius: 18px;
  box-shadow: 0 24px 72px #16151233; font-size: 14px; font-variant-numeric: tabular-nums;
}
.comparison[open] { display: flex; flex-direction: column; overflow: hidden; }
.comparison::backdrop { background: #12161566; backdrop-filter: blur(4px); }
header, footer, h3, .changes, .chapter { display: flex; align-items: center; gap: 10px; }
header, footer { flex: none; padding: 16px 26px; }
header, h3 { justify-content: space-between; }
header { border-bottom: 1px solid var(--line); }
.comparison :is(h2, p) { margin: 0; }
h2, h3 { font-family: var(--serif); }
h2 { font-size: 22px; }
h3 { font-size: 18px; flex-wrap: wrap; margin: 0 0 8px; }
h3 span, small, .changes span { font: 400 13px/1.65 system-ui; color: var(--muted); }
.dismiss, .switcher button { border: none; background: transparent; padding: 8px; color: var(--ink); border-radius: 9px; cursor: pointer; }
.dismiss { display: grid; place-items: center; }
.dismiss:hover, .switcher [aria-pressed=true] { background: var(--wash); color: var(--seal); }
.scroll { overflow: auto; overscroll-behavior: contain; }
.spread { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
section { padding: 20px 26px; overflow-wrap: anywhere; line-height: 1.9; }
section + section { border-left: 1px solid var(--line); background: color-mix(in srgb, var(--seal) 4%, transparent); }
section + section h3 { color: var(--seal); }
.changes { padding: 12px 26px; flex-wrap: wrap; gap: 4px 18px; border-block: 1px solid var(--line); }
.chapter { padding: 16px 26px; }
.chapter label { font-weight: 600; white-space: nowrap; }
.chapter-picker { width: min(100%, 330px); }
.prose { font: 16px/2 var(--serif); min-height: 160px; }
.prose p { white-space: pre-wrap; padding-top: 10px; }
.prose small { display: block; }
.notice { text-align: center; padding: 42px 20px; color: var(--muted); }
.notice button { margin-top: 12px; }
footer { justify-content: flex-end; border-top: 1px solid var(--line); }
footer small { margin-right: auto; }
.switcher { display: none; }
@media (max-width: 800px) {
  .switcher { display: grid; grid-template-columns: 1fr 1fr; padding: 8px 16px; }
  .spread { display: block; }
  .hidden { display: none; }
  section + section { border: none; }
  header, footer, section, .changes, .chapter { padding: 12px 16px; }
  footer { flex-wrap: wrap; gap: 6px; }
  footer small { width: 100%; }
}
</style>
