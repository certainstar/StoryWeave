<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from "vue"
import { useRoute, useRouter } from "vue-router"
import { useWorkspace } from "../../../stores/workspace"
import { viewport } from "../floatingMenu"
import { guideLayout, guideSteps, hasSeenGuide, markGuideSeen, withoutTour, type GuideTarget } from "./guide"

const store = useWorkspace()
const route = useRoute()
const router = useRouter()
const dialog = useTemplateRef("dialog")
const card = useTemplateRef("card")
const next = useTemplateRef("next")
const steps = shallowRef<ReturnType<typeof guideSteps>>([])
const index = ref(0)
const step = computed(() => steps.value[index.value])
const layout = shallowRef<ReturnType<typeof guideLayout>>()
const projectId = computed(() => store.project?.id === route.params.id ? store.project?.id : undefined)
const replay = computed(() => route.name === "overview" && route.query.tour === "1")

function anchor(target: GuideTarget) {
  const el = document.querySelector<HTMLElement>(`[data-tour="${target}"]`)
  if (!el || el.matches(":disabled, [aria-disabled=true]") || el.closest("[inert], [aria-hidden=true]")) return
  if (el.getClientRects().length && getComputedStyle(el).visibility === "visible") return el
}

function collectSteps() {
  return guideSteps(store.enabled("chapters"), target => !!anchor(target))
}

function close() {
  dialog.value?.close()
  steps.value = []
  index.value = 0
  layout.value = undefined
}

watch([projectId, replay], ([id, manual], [previous], onCleanup) => {
  if (id !== previous) close()
  if (!id || (!manual && hasSeenGuide())) return
  // 等工作台完成挂载和自动聚焦。已开始输入或另有弹窗时不抢焦点。
  const frame = requestAnimationFrame(() => {
    if (manual) {
      void router.replace({ path: route.path, query: withoutTour(route.query), hash: route.hash })
    }
    const focused = document.activeElement
    if (focused instanceof HTMLElement && (focused.isContentEditable || focused.matches("input, textarea, select, [role=textbox]"))) return
    if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return
    steps.value = collectSteps()
  })
  onCleanup(() => cancelAnimationFrame(frame))
}, { immediate: true, flush: "post" })

// 原生模态层隔离背景点击与焦点，镂空处同样不能触发真实新建、导航或导出。
watch(() => !!step.value, (open, _, onCleanup) => {
  const modal = dialog.value
  const panel = card.value
  if (!open || !modal || !panel) return
  modal.showModal()
  markGuideSeen()
  const { scrollX, scrollY, visualViewport } = window
  let frame = 0
  let current: HTMLElement | undefined
  function position() {
    frame = 0
    if (!card.value || !step.value) return
    const available = collectSteps()
    if (!available.length) return close()
    const retained = available.findIndex(item => item.id === step.value.id)
    index.value = retained < 0 ? Math.min(index.value, available.length - 1) : retained
    steps.value = available
    const el = anchor(step.value.target)
    if (!el) return
    if (el !== current) {
      current = el
      el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" })
    }
    layout.value = guideLayout(el.getBoundingClientRect(), viewport(), card.value.offsetHeight)
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(position)
  }
  position()
  const observer = new ResizeObserver(schedule)
  observer.observe(panel)
  document.querySelectorAll("[data-tour]").forEach(el => observer.observe(el))
  const stop = watch([index, () => store.enabled("chapters")], schedule, { flush: "post" })
  window.addEventListener("resize", schedule)
  window.addEventListener("scroll", schedule, true)
  visualViewport?.addEventListener("resize", schedule)
  visualViewport?.addEventListener("scroll", schedule)
  onCleanup(() => {
    stop()
    cancelAnimationFrame(frame)
    observer.disconnect()
    window.removeEventListener("resize", schedule)
    window.removeEventListener("scroll", schedule, true)
    visualViewport?.removeEventListener("resize", schedule)
    visualViewport?.removeEventListener("scroll", schedule)
    window.scrollTo({ left: scrollX, top: scrollY, behavior: "instant" })
  })
}, { flush: "post" })

function move(delta: number) {
  if (index.value + delta >= steps.value.length) return close()
  index.value = Math.max(0, index.value + delta)
  if (index.value === 0) next.value?.focus({ preventScroll: true })
}

function onKey(event: KeyboardEvent) {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === "Tab") {
    const buttons = [...dialog.value!.querySelectorAll<HTMLButtonElement>("button:enabled")]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    buttons[(at + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus()
  } else if (event.key === "Escape") close()
  else if (event.key === "ArrowLeft") move(-1)
  else if (event.key === "ArrowRight") move(1)
  else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    card.value?.querySelector(".guide-content")?.scrollBy(0, event.key === "ArrowUp" ? -48 : 48)
  }
  else return
  event.preventDefault()
}

function pixels(box: Record<string, number>) {
  return Object.fromEntries(Object.entries(box).map(([key, value]) => [key, `${value}px`]))
}

onBeforeUnmount(close)
</script>

<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="guide"
      aria-labelledby="guide-title"
      aria-describedby="guide-text"
      @cancel.prevent="close"
      @keydown.stop="onKey"
      @click.stop
      @contextmenu.prevent.stop
    >
      <template v-if="step">
        <div class="guide-spot" :style="layout?.side && pixels(layout.spot)" aria-hidden="true" @pointerdown.prevent />
        <section
          ref="card"
          class="guide-card"
          :data-side="layout?.side"
          :style="layout && { ...pixels(layout.card), '--arrow': `${layout.arrow}px` }"
        >
          <header>
            <span>工作台引导</span>
            <span class="guide-progress" aria-hidden="true">
              <i v-for="(item, i) in steps" :key="item.id" :class="{ passed: i <= index }" />
            </span>
            <span>{{ index + 1 }} / {{ steps.length }}</span>
          </header>
          <div aria-live="polite" aria-atomic="true" class="guide-message">
            <div :key="step.id" class="guide-content">
              <h2 id="guide-title">{{ step.title }}</h2>
              <p id="guide-text">{{ step.text }}</p>
            </div>
          </div>
          <footer>
            <button type="button" class="skip" @click="close">跳过</button>
            <button type="button" class="btn" :disabled="index === 0" @click="move(-1)">上一步</button>
            <button ref="next" type="button" class="btn primary" autofocus @click="move(1)">
              {{ index === steps.length - 1 ? "完成" : "下一步" }}
            </button>
          </footer>
        </section>
      </template>
    </dialog>
  </Teleport>
</template>

<style scoped lang="scss">
.guide {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  padding: 0;
  margin: 0;
  border: 0;
  color: var(--ink);
  background: transparent;
  overflow: hidden;
  overscroll-behavior: contain;
  &::backdrop { background: transparent; }
}

.guide-spot {
  position: absolute;
  height: 0;
  width: 0;
  border-radius: 12px;
  outline: 2px solid color-mix(in srgb, var(--seal) 62%, white);
  box-shadow: 0 0 0 150vmax rgb(13 12 10 / 58%);
}

.guide-card {
  position: absolute;
  display: flex;
  flex-direction: column;
  width: min(344px, 96vw);
  max-height: 96vh;
  padding: clamp(12px, 3vw, 20px);
  gap: 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--sheet);
  box-shadow: var(--shadow), 0 12px 42px rgb(0 0 0 / 22%);
  container-type: inline-size;

  &[data-side]::before {
    content: "";
    position: absolute;
    width: 14px;
    height: 14px;
    background: var(--sheet);
    border: solid var(--line);
    border-width: 1px 0 0 1px;
  }
  &[data-side="right"]::before { left: -8px; top: calc(var(--arrow) - 7px); rotate: -45deg; }
  &[data-side="left"]::before { right: -8px; top: calc(var(--arrow) - 7px); rotate: 135deg; }
  &[data-side="bottom"]::before { top: -8px; left: calc(var(--arrow) - 7px); rotate: 45deg; }
  &[data-side="top"]::before { bottom: -8px; left: calc(var(--arrow) - 7px); rotate: 225deg; }
}

header, footer, .guide-progress {
  display: flex;
  align-items: center;
  gap: 10px;
}

header {
  font-size: 12px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  letter-spacing: .05em;
}

.guide-progress {
  flex: 1;
  gap: 4px;
  i { height: 2px; flex: 1; background: var(--line); }
  .passed { background: var(--seal); }
}

.guide-message {
  min-height: 0;
  display: flex;
}

.guide-content {
  overflow: auto;
  overscroll-behavior: contain;
  h2 { margin: 0 0 6px; font: 600 21px/1.4 var(--serif); letter-spacing: .04em; }
  p { margin: 0; line-height: 1.75; color: color-mix(in srgb, var(--ink) 80%, var(--muted)); }
}

footer {
  flex-wrap: wrap;
  gap: 8px;
  button { min-height: 36px; white-space: nowrap; }
  button:disabled { opacity: .45; cursor: default; border-color: var(--line); }
  .skip {
    margin-right: auto;
    padding: 0 4px;
    color: var(--muted);
    background: transparent;
    border: 0;
    &:hover { color: var(--ink); }
  }
  .primary:hover { background: color-mix(in srgb, var(--ink) 80%, var(--seal)); }
}

@container (max-width: 225px) {
  footer { gap: 4px; }
  footer .btn { padding-inline: 7px; }
}

@media (prefers-reduced-motion: no-preference) {
  .guide[open], .guide-content { animation: paper-fade 140ms ease-out; }
}

@media (max-height: 400px) {
  .guide-card { padding: 10px 14px; gap: 8px; }
  .guide-content h2 { font-size: 18px; margin: 0; }
}
</style>
