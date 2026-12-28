<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from "vue"
import { ArrowUpRight, CircleCheck, Plus, Trash2 } from "lucide-vue-next"
import SwSelect from "../../components/ui/SwSelect.vue"
import type { StoryThread } from "../../domain/studio"
import { useFeedback } from "../../stores/feedback"
import { useWorkspace } from "../../stores/workspace"
import { type chapterIndex, orderedSteps, resolved, stageOptions, stages, type Step } from "./threadCatalog"

const props = defineProps<{
  thread: StoryThread
  chapters: { value: string; label: string }[]
  index: ReturnType<typeof chapterIndex>
}>()
const emit = defineEmits<{ change: [event?: Event] }>()
const store = useWorkspace()
const feedback = useFeedback()
const chapterId = ref("")
const notes = useTemplateRef("notes")
const steps = computed(() => orderedSteps(props.thread.steps, props.index))
const done = computed(() => resolved(props.thread, props.index))
const enabled = computed(() => store.enabled("chapters"))

async function add(stage: Step["stage"]) {
  if (!props.index.has(chapterId.value)) return
  const id = crypto.randomUUID()
  props.thread.steps.push({ id, chapterId: chapterId.value, stage, note: "" })
  chapterId.value = ""
  emit("change")
  await nextTick()
  const field = notes.value?.find(node => node.dataset.step === id)
  field?.scrollIntoView({ block: "nearest" })
  field?.focus({ preventScroll: true })
}

function setStage(step: Step, stage: string) {
  if (stage !== "plant" && stage !== "develop" && stage !== "resolve") return
  step.stage = stage
  emit("change")
}

async function remove(step: Step) {
  const confirmed = await feedback.askConfirm({
    title: `删除这条${stages[step.stage]}记录？`,
    message: "这条记录和备注将被移除，章节正文不受影响。",
    confirmLabel: "确认删除", danger: true,
  })
  if (!confirmed || !props.thread.steps.includes(step)) return
  props.thread.steps = props.thread.steps.filter(item => item.id !== step.id)
  emit("change")
}
</script>

<template>
  <section class="thread-steps">
    <header>
      <h2>章节轨迹</h2>
      <span v-if="done" class="done"><CircleCheck :size="15" aria-hidden="true" />已回收</span>
      <span v-else>{{ steps.length ? "未回收" : "尚未埋设" }}</span>
    </header>
    <button v-if="!enabled" type="button" class="linkish" @click="store.showModules()">前往设置启用章节</button>
    <p v-else-if="!chapters.length" class="empty">
      还没有章节。<button type="button" class="linkish" @click="store.select(null, 'chapters')">前往章节</button>
    </p>
    <div v-else class="add-step">
      <SwSelect v-model="chapterId" :options="chapters" aria-label="新增记录的章节" placeholder="选择章节" compact />
      <div class="buttons">
        <button v-for="(label, stage) in stages" :key="stage" class="btn" type="button"
          :aria-label="`添加${label}记录`" :disabled="!index.has(chapterId)" @click="add(stage)">
          <Plus :size="14" aria-hidden="true" />{{ label }}
        </button>
      </div>
    </div>
    <ol>
      <li v-for="step in steps" :key="step.id" :class="step.stage">
        <div class="step-row">
          <SwSelect :model-value="step.stage" :options="stageOptions" compact aria-label="伏笔阶段"
            @update:model-value="setStage(step, $event)" />
          <SwSelect :model-value="step.chapterId" :options="chapters" compact aria-label="关联章节"
            placeholder="章节已删除" :disabled="!enabled || !chapters.length"
            @update:model-value="step.chapterId = $event; emit('change')" />
          <button type="button" class="icon-btn" :disabled="!enabled || !index.has(step.chapterId)"
            title="跳转到原章" :aria-label="`跳转到${index.get(step.chapterId)?.label ?? '原章'}`"
            @click="store.select({ kind: 'chapter', id: step.chapterId }, 'chapters')">
            <ArrowUpRight :size="17" aria-hidden="true" />
          </button>
          <button type="button" class="icon-btn" :aria-label="`删除${stages[step.stage]}记录`" @click="remove(step)">
            <Trash2 :size="16" aria-hidden="true" />
          </button>
        </div>
        <textarea ref="notes" v-model="step.note" :data-step="step.id" rows="2"
          :aria-label="`${stages[step.stage]}备注`" :placeholder="`补充${stages[step.stage]}细节…`" @input="emit('change', $event)"></textarea>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.thread-steps { container: trajectory / inline-size; }
header, header span, .buttons, .btn, .icon-btn { display: flex; align-items: center; gap: 5px; }
header { justify-content: space-between; margin: 24px 0 12px; }
h2 { font: 600 19px/1.5 var(--serif); margin: 0; }
header span { color: var(--muted); font-size: 13px; }
header .done { color: var(--seal); }
.add-step { display: grid; align-items: center; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; }
.btn { padding: 5px 10px; gap: 3px; }
.btn:disabled, .icon-btn:disabled { opacity: .55; cursor: not-allowed; }
.btn:hover:enabled, .icon-btn:hover:enabled { border-color: var(--line); color: var(--seal); background: var(--wash); }
ol { list-style: none; padding: 0; margin: 24px 0 0; }
li { position: relative; margin-left: 6px; padding: 0 0 18px 22px; }
li:not(:last-child)::before {
  content: ""; position: absolute; left: 0; top: 17px; height: 100%; width: 1px; background: var(--rule);
}
li::after {
  content: ""; position: absolute; top: 12px; left: -5px; width: 8px; height: 8px; border: 1.5px solid var(--seal);
  background: var(--sheet); border-radius: 50%;
}
li.develop::after { background: color-mix(in srgb, var(--seal) 35%, var(--sheet)); }
li.resolve::after { background: var(--seal); }
.step-row { display: grid; grid-template-columns: 85px minmax(0, 1fr) auto auto; align-items: center; gap: 6px; }
.icon-btn { padding: 7px; border-color: transparent; color: var(--muted); }
textarea { resize: vertical; width: 100%; margin-top: 8px; padding: 4px; background: transparent; border: 0; line-height: 1.75; }
textarea::placeholder { color: var(--muted); }
@container trajectory (max-width: 415px) {
  .add-step { grid-template-columns: minmax(0, 1fr); }
  .buttons { flex-wrap: wrap; }
  .step-row { grid-template-columns: minmax(0, 1fr) auto auto; }
  .step-row :deep(.sw-select-root:nth-child(2)) { grid-row: 2; grid-column: 1 / -1; }
}
</style>
