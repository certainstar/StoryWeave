<script setup lang="ts" generic="T extends { id: string; title: string }">
import { computed, nextTick, reactive, ref, shallowRef, useTemplateRef, watch } from "vue"
import { ChevronLeft, Plus, Search, Trash2 } from "lucide-vue-next"
import SwSelect from "../../components/ui/SwSelect.vue"
import { useFeedback } from "../../stores/feedback"
import { useWorkspace } from "../../stores/workspace"
import PageHead from "../shell/PageHead.vue"
import { type CatalogGroup, commitTitle } from "./studioCatalog"

const props = defineProps<{
  kind: "world" | "thread"
  entries: T[]
  create: () => T
  groups: CatalogGroup[]
  filters: { value: string; label: string }[]
  meta: string
  searchLabel: string
  deleteMessage: string
}>()
defineSlots<{ default(props: { entry: T; save: (event?: Event) => void }): unknown }>()
const query = defineModel<string>("query", { required: true })
const filter = defineModel<string>("filter", { required: true })
const store = useWorkspace()
const feedback = useFeedback()
const view = computed(() => props.kind === "world" ? "world" : "foreshadowing")
const noun = computed(() => props.kind === "world" ? "设定" : "伏笔")
const titleInput = useTemplateRef("titleInput")
const detail = useTemplateRef("detail")
const directory = useTemplateRef("directory")
const reading = ref(false)
const deleting = ref(false)
const selectedId = ref<string | null>(null)
const draft = shallowRef<T>()
const current = computed(() => selectedId.value === "" ? draft.value :
  props.entries.find(item => item.id === selectedId.value) ?? props.entries[0])

function resetFilters() {
  query.value = ""
  filter.value = ""
}

function choose(id: string) {
  if (!id && !draft.value) draft.value = reactive(props.create()) as T
  selectedId.value = id
  reading.value = true
  void nextTick(() => {
    detail.value?.scrollTo(0, 0)
    if (!id) titleInput.value?.focus()
    else detail.value?.focus({ preventScroll: true })
  })
}

function revealSelection() {
  directory.value?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ block: "nearest" })
}

function back() {
  reading.value = false
  void nextTick(() => {
    revealSelection()
    const active = directory.value?.querySelector<HTMLElement>('[aria-current="true"]')
    ;(active ?? directory.value?.querySelector("input"))?.focus()
  })
}

watch([() => store.project?.id, () => store.studioTarget], ([project, target], [previous]) => {
  if (project !== previous) {
    selectedId.value = null
    draft.value = undefined
    reading.value = false
    resetFilters()
  }
  if (target?.kind !== props.kind) return
  resetFilters()
  choose(target.id)
  void nextTick(revealSelection)
}, { immediate: true })

function save(event?: Event) {
  if (event && "isComposing" in event && event.isComposing) return
  if (current.value?.id) store.scheduleStudio(props.kind, current.value.id)
}

// 标题空白时只编辑本地草稿。首次提交中文后沿用同一对象和输入框，保留光标及其他字段。
const title = ref("")
watch(current, item => { title.value = item?.title ?? "" }, { immediate: true, flush: "sync" })
const editTitle = computed({
  get: () => title.value,
  set(value: string) {
    title.value = value
    const item = current.value
    if (!item || !store.project || !commitTitle(props.entries, item, value)) return
    if (item === draft.value) {
      selectedId.value = item.id
      draft.value = undefined
      resetFilters()
      void nextTick(revealSelection)
    }
    save()
  },
})

async function remove(item: T) {
  const project = store.project
  const confirmed = await feedback.askConfirm({
    title: `删除${noun.value}「${item.title}」？`, message: props.deleteMessage,
    confirmLabel: "确认删除", danger: true,
  })
  if (!confirmed || project !== store.project || item !== current.value) return
  deleting.value = true
  try {
    if (await store.deleteStudio(props.kind, item.id) && project === store.project && selectedId.value !== "") {
      if (selectedId.value === item.id) selectedId.value = null
      back()
    }
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <div class="studio-book">
    <PageHead :view="view" :meta="meta" />
    <div class="spread" :class="{ reading }" :inert="deleting">
      <aside ref="directory" class="directory" :aria-label="`${noun}目录`">
        <div class="tools">
          <label class="workbench-search">
            <Search :size="16" aria-hidden="true" />
            <input v-model="query" type="search" :aria-label="searchLabel" :placeholder="searchLabel">
          </label>
          <div class="actions">
            <SwSelect v-model="filter" :options="filters" :aria-label="`筛选${noun}`" compact />
            <button class="btn primary" type="button" @click="choose('')">
              <Plus :size="15" aria-hidden="true" />{{ draft ? "继续草稿" : `新建${noun}` }}
            </button>
          </div>
        </div>
        <div class="listing">
          <section v-for="group in groups" :key="group.label">
            <h2>{{ group.label }} <small>{{ group.rows.length }}</small></h2>
            <button v-for="row in group.rows" :key="row.id" type="button" class="row"
              :aria-current="current?.id === row.id ? 'true' : undefined" @click="choose(row.id)">
              <strong>{{ row.title }}</strong>
              <span>{{ row.caption }}</span>
            </button>
          </section>
          <p v-if="!groups.length && entries.length" class="empty">
            没有匹配的{{ noun }}。<button type="button" class="linkish" @click="resetFilters">清除筛选</button>
          </p>
          <p v-else-if="!entries.length" class="empty">还没有{{ noun }}。填写标题后自动保存。</p>
        </div>
      </aside>
      <article ref="detail" class="detail" tabindex="-1" :aria-label="`${noun}详情`">
        <button class="back linkish" type="button" @click="back"><ChevronLeft :size="16" />返回目录</button>
        <template v-if="current">
          <div class="headline">
            <input ref="titleInput" v-model="editTitle" type="text" required :aria-label="`${noun}标题`"
              :placeholder="`${noun}标题`" @blur="title = current.title">
            <button v-if="current.id" type="button" class="icon-btn" :aria-label="`删除${noun}`" @click="remove(current)">
              <Trash2 :size="17" aria-hidden="true" />
            </button>
            <button v-else type="button" class="btn" @click="selectedId = null; draft = undefined; back()">取消新建</button>
          </div>
          <p v-if="!current.id" class="draft-hint">草稿仅在本页保留，填写标题后自动保存。</p>
          <slot :entry="current" :save="save" />
        </template>
        <div v-else class="start">
          <p>{{ kind === "world" ? "从一个地点、一方势力或一条规则开始。" : "记录线索，沿章节追踪它的去向。" }}</p>
          <button class="btn primary" type="button" @click="choose('')">新建{{ noun }}</button>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.studio-book { container: book / inline-size; display: flex; flex-direction: column; height: 100%; min-height: 380px; }
.spread {
  flex: 1; min-height: 0; display: grid; grid-template-columns: clamp(266px, 29%, 356px) minmax(0, 1fr);
  background: var(--sheet); border: 1px solid var(--line); border-radius: calc(var(--radius) + 4px);
  overflow: hidden; box-shadow: var(--shadow);
}
.directory {
  display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--line);
  background: color-mix(in srgb, var(--wash) 40%, var(--sheet));
}
.tools { display: grid; gap: 10px; padding: 16px; border-bottom: 1px solid var(--line); }
.actions, .btn, .headline, h2 { display: flex; align-items: center; gap: 8px; }
.btn { white-space: nowrap; padding: 6px 12px; gap: 4px; }
.listing, .detail { min-height: 0; overflow: auto; scrollbar-width: thin; }
.listing { padding: 0 10px 18px; }
.empty { padding: 16px 8px; }
h2 { margin: 19px 12px 7px; color: var(--muted); font-size: 13px; font-weight: 500; overflow-wrap: anywhere; }
h2 small { margin-left: auto; font-variant-numeric: tabular-nums; font-size: inherit; }
.row { display: grid; gap: 2px; width: 100%; border: 0; border-radius: 9px; background: transparent; padding: 10px 12px; text-align: left; }
.row:hover { background: var(--sheet); }
.row[aria-current] { background: color-mix(in srgb, var(--seal) 9%, var(--sheet)); box-shadow: inset 3px 0 var(--seal); }
.row strong, .row span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row strong { font: 600 17px/1.6 var(--serif); }
.row span, .draft-hint { color: var(--muted); font-size: 13px; }
.detail { padding: clamp(18px, 3cqi, 48px); padding-bottom: 56px; }
.detail:focus-visible { outline-offset: -3px; }
.headline { margin-bottom: 16px; border-bottom: 1px solid var(--rule); padding-bottom: 12px; }
.headline input { background: transparent; flex: 1; min-width: 0; padding: 2px; border: 0; font: 600 clamp(21px, 2.5cqi, 32px)/1.45 var(--serif); }
input::placeholder { color: var(--muted); }
.icon-btn { display: grid; padding: 8px; color: var(--muted); border-color: transparent; }
.icon-btn:hover { color: var(--seal); border-color: var(--line); }
.start { display: grid; height: 100%; align-content: center; justify-items: center; font: 17px/1.7 var(--serif); }
.start .btn { font: 14px var(--sans); padding: 10px 18px; }
.back { display: none; }
@container book (max-width: 710px) {
  .spread { grid-template-columns: minmax(0, 1fr); }
  .directory { border-right: 0; }
  .reading .directory, .spread:not(.reading) .detail { display: none; }
  .back { display: flex; align-items: center; margin-bottom: 12px; color: var(--muted); }
  .studio-book :deep(.ws-head) { gap: 8px; flex-wrap: wrap; }
}
</style>
