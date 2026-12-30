<script setup lang="ts">
import { ArrowLeft, BookOpen, Download, X } from "lucide-vue-next"
import { nextTick, onMounted, ref, shallowRef } from "vue"
import guide from "../../../../Docs/Plugins.md?raw"
import { renderMarkdown } from "../../domain/markdown"
import { pluginExamples, type PluginExampleId } from "../../plugins/examples"

defineProps<{ desktop: boolean; busy: boolean; installed: string[]; error: string }>()
const emit = defineEmits<{ back: []; install: [id: PluginExampleId] }>()
const files = new Map<string, { title: string; source: string }>()
for (const example of pluginExamples) {
  for (const file of example.files) files.set(file.path, { title: `${example.name} · ${file.name}`, source: file.source })
}
const reading = ref<HTMLElement>()
const dialog = ref<HTMLDialogElement>()
const sample = shallowRef<{ title: string; source: string }>()
let sampleLink: HTMLAnchorElement | undefined

// 只渲染仓库随包提供的指南；示例链接打开随包源码，避免跳出应用。
const documentTemplate = document.createElement("template")
documentTemplate.innerHTML = renderMarkdown(guide)
documentTemplate.content.querySelectorAll("a[href]").forEach(link => {
  const path = link.getAttribute("href") ?? ""
  if (files.has(path)) {
    link.setAttribute("href", "#plugin-guide-example")
    link.setAttribute("data-example", path)
  } else {
    link.removeAttribute("href")
  }
})
documentTemplate.content.querySelector("h1")?.remove()
const html = documentTemplate.innerHTML

onMounted(() => {
  const heading = reading.value?.querySelector("h1")
  heading?.focus({ preventScroll: true })
  reading.value?.scrollIntoView({ block: "start" })
})

async function openExample(event: MouseEvent) {
  const target = event.target
  const anchor = target instanceof Element ? target.closest<HTMLAnchorElement>("a[data-example]") : null
  if (!anchor) return
  event.preventDefault()
  const file = files.get(anchor.dataset.example ?? "")
  if (!file) return
  sampleLink = anchor
  sample.value = file
  await nextTick()
  dialog.value?.showModal()
}

function closeExample() {
  dialog.value?.close()
  sample.value = undefined
  sampleLink?.focus()
  sampleLink = undefined
}
</script>

<template>
  <article ref="reading" class="plugin-guide" aria-labelledby="plugin-guide-title">
    <header class="guide-bar">
      <button class="btn" type="button" @click="emit('back')">
        <ArrowLeft :size="16" aria-hidden="true" /> 返回插件
      </button>
      <span><BookOpen :size="16" aria-hidden="true" /> 离线文档</span>
    </header>
    <section class="guide-intro" aria-labelledby="plugin-guide-title">
      <h1 id="plugin-guide-title" tabindex="-1">插件开发指南</h1>
      <p>先装一个示例试试。导入后，回到插件列表启用，再到章节编辑器的「插件工具」运行。</p>
      <p v-if="error" class="guide-error" role="alert">{{ error }}</p>
      <ul class="examples">
        <li v-for="example in pluginExamples" :key="example.id">
          <div class="example-info">
            <h2>{{ example.name }}</h2>
            <p>{{ example.description }}</p>
            <div class="example-files">
              <span>{{ example.format }}</span>
              <a v-for="file in example.files" :key="file.path" href="#plugin-guide-example"
                :data-example="file.path" :aria-label="`查看${example.name}的 ${file.name}`" @click="openExample">{{ file.name }}</a>
            </div>
          </div>
          <button v-if="desktop || example.format === 'JSON'" type="button" class="btn"
            :aria-label="installed.includes(example.id) ? `${example.name}已导入` : `导入${example.name}示例`"
            :aria-disabled="busy || installed.includes(example.id)"
            @click="!busy && !installed.includes(example.id) && emit('install', example.id)">
            <Download v-if="!installed.includes(example.id)" :size="15" aria-hidden="true" />
            <span aria-live="polite">{{ installed.includes(example.id) ? "已导入" : "导入示例" }}</span>
          </button>
          <span v-else class="example-note">仅桌面版可导入</span>
        </li>
      </ul>
    </section>
    <div class="guide-prose" @click="openExample" v-html="html"></div>
  </article>
  <Teleport to="body">
    <dialog id="plugin-guide-example" ref="dialog" class="example-dialog" aria-labelledby="example-title"
      @cancel.prevent="closeExample" @keydown.stop>
      <header>
        <h2 id="example-title">{{ sample?.title }}</h2>
        <button class="btn" type="button" aria-label="关闭示例" autofocus @click="closeExample">
          <X :size="17" aria-hidden="true" />
        </button>
      </header>
      <pre tabindex="0" aria-label="示例源码"><code>{{ sample?.source }}</code></pre>
    </dialog>
  </Teleport>
</template>

<style scoped>
.plugin-guide {
  max-width: 860px; color: var(--ink); background: var(--sheet); border: 1px solid var(--line);
  border-radius: calc(var(--radius) + 4px); overflow-wrap: anywhere;
}
.guide-bar, .example-dialog header {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  border-bottom: 1px solid var(--line); padding: 10px clamp(14px, 3vw, 26px);
}
.guide-bar .btn, .guide-bar span, .example-dialog .btn { display: inline-flex; align-items: center; gap: 6px; }
.guide-bar span { color: var(--muted); font-size: 13px; }
.guide-intro, .guide-prose { padding-inline: clamp(14px, 4vw, 36px); }
.guide-intro { padding-top: 20px; }
.guide-intro h1, .guide-prose :deep(h2), .example-dialog h2 { font-family: var(--serif); }
.guide-intro h1 { margin: 0 0 8px; font-size: clamp(24px, 4vw, 32px); line-height: 1.25; }
.guide-intro > p { margin: 0 0 14px; color: var(--muted); font-size: 14px; line-height: 1.65; }
.guide-intro > .guide-error { color: var(--seal); }
.examples { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: 12px; }
.examples li {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 14px;
  padding: 13px 15px;
}
.examples li + li { border-top: 1px solid var(--line); }
.example-info h2 { font-size: 15px; margin: 0; }
.example-info p { margin: 4px 0 7px; color: var(--muted); font-size: 13px; }
.example-files { display: flex; gap: 4px 12px; flex-wrap: wrap; align-items: baseline; font-size: 12px; }
.example-files span, .example-note { color: var(--muted); font-size: 12px; }
.examples .btn { display: inline-flex; gap: 6px; align-items: center; white-space: nowrap; }
.examples .btn[aria-disabled="true"] { color: var(--muted); cursor: default; }
.guide-prose { max-width: 76ch; padding-bottom: 25px; line-height: 1.7; font-size: 14px; }
.guide-prose :deep(h2) { border-top: 1px solid var(--line); margin: 22px 0 8px; padding-top: 12px; font-size: 19px; line-height: 1.35; }
.guide-prose :deep(p), .guide-prose :deep(ol), .guide-prose :deep(ul) { margin: 0 0 9px; }
.guide-prose :deep(ol), .guide-prose :deep(ul) { padding-inline-start: 1.6em; }
.guide-prose :deep(li + li) { margin-top: 4px; }
.example-files a, .guide-prose :deep(a[href]) { color: var(--ink); text-decoration: underline; text-decoration-color: var(--seal); text-underline-offset: 3px; }
.guide-prose :deep(code) {
  padding: 1px 3px; border-radius: 4px; background: var(--wash); color: var(--ink); font-size: 0.94em;
}
.guide-prose :deep(pre) { overflow: auto; padding: 9px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--wash); }
.guide-prose :deep(pre code) { padding: 0; background: none; }
.example-dialog {
  width: min(680px, 94vw); max-height: 86dvh; padding: 0; color: var(--ink); background: var(--sheet);
  border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow);
}
.example-dialog::backdrop { background: #14131180; }
.example-dialog[open] { display: flex; flex-direction: column; }
.example-dialog header { flex: none; flex-wrap: nowrap; padding-inline: 16px; }
.example-dialog h2 { margin: 0; font-size: 18px; overflow-wrap: anywhere; }
.example-dialog pre {
  margin: 0; padding: 14px 16px; overflow: auto; line-height: 1.55; user-select: text;
  background: color-mix(in srgb, var(--wash) 35%, var(--sheet));
}
</style>
