import { Compartment, EditorState, Prec, Transaction } from "@codemirror/state"
import { EditorView, keymap, placeholder } from "@codemirror/view"
import { minimalSetup } from "codemirror"
import { onBeforeUnmount, onMounted, onUnmounted, ref, shallowRef, watch, type Ref } from "vue"
import type { Profile } from "./characterNames"
import { documentBridge, selectionCount, wordCount } from "./editorDocument"
import { createEditorPosition } from "./editorPosition"
import type { EditorPreferences } from "./editorPreferences"
import { proseInput } from "./proseInput"
import { revisionExtension } from "./revision"
import { createWritingAssist, type AgeBasis } from "./writingAssist"

export type RevisionMode = "find" | "replace" | "repeat"

interface Options {
  projectId: string
  chapterId: string
  content: () => string
  layout: () => readonly unknown[]
  people: Ref<Profile[]>
  basis: Ref<AgeBasis>
  prefs: EditorPreferences
  input: (value: string) => void
  revise: (mode: RevisionMode) => void
  pin: (id: string) => void
  inspect: (id: string) => void
}

/** 每章独立的视图、历史与位置。排版和资料更新不重建 EditorState。 */
export function useChapterEditor(options: Options) {
  const host = ref<HTMLElement>()
  const view = shallowRef<EditorView>()
  const total = ref(0)
  const selected = ref(0)
  const documentRevision = ref(0)
  const { prefs, people, basis } = options
  const position = createEditorPosition(options.projectId, options.chapterId)
  const assist = createWritingAssist(options.pin, options.inspect)
  const prose = new Compartment()
  const bridge = documentBridge(options.content(), options.input)

  function refreshProfiles() {
    if (view.value) assist.update(view.value, people.value, basis.value, prefs.assist)
  }

  function preserve() {
    if (view.value) position.preserve(view.value)
  }

  function savePosition() {
    if (view.value) position.save(view.value)
  }

  const revise = (mode: RevisionMode) => (editor: EditorView) => {
    if (editor.compositionStarted) return false
    options.revise(mode)
    return true
  }
  onMounted(() => {
    const editor = new EditorView({
      parent: host.value!,
      state: EditorState.create({
        doc: options.content(),
        extensions: [
          Prec.highest(keymap.of([
            { key: "Mod-f", run: revise("find") },
            { key: "Mod-Shift-f", run: revise("replace") },
          ])),
          minimalSetup, EditorState.allowMultipleSelections.of(true), EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": "章节正文", spellcheck: "false" }),
          placeholder("写下这一章的第一句话…"), wordCount, revisionExtension,
          position.extension, prose.of(proseInput(prefs)), assist.extension,
          EditorView.updateListener.of(update => {
            if (update.docChanged) {
              documentRevision.value++
              total.value = update.state.field(wordCount)
              bridge.publish(update)
            }
            if (update.selectionSet || update.docChanged) selected.value = selectionCount(update.state)
          }),
        ],
      }),
    })
    view.value = editor
    total.value = editor.state.field(wordCount)
    refreshProfiles()
    position.restore(editor)
    position.setTypewriter(editor, prefs.typewriter)
    // 刷新或直接关闭窗口时不一定经过 Vue 卸载。
    window.addEventListener("pagehide", savePosition)
    window.addEventListener("blur", savePosition)
  })

  watch(options.content, value => {
    const editor = view.value
    if (!editor) return
    const change = bridge.receive(editor.state, value)
    if (change) editor.dispatch(change)
  })
  watch([people, basis, () => prefs.assist], refreshProfiles)
  watch([() => prefs.indent, () => prefs.pairs], () => {
    view.value?.dispatch({
      effects: prose.reconfigure(proseInput(prefs)),
      annotations: Transaction.addToHistory.of(false),
    })
  })
  watch(() => prefs.typewriter, enabled => {
    if (view.value) position.setTypewriter(view.value, enabled)
  })
  watch(() => [...options.layout(), prefs.fontSize, prefs.columns, prefs.lineHeight, prefs.indent], preserve)

  onBeforeUnmount(() => {
    window.removeEventListener("pagehide", savePosition)
    window.removeEventListener("blur", savePosition)
    if (view.value) position.destroy(view.value)
  })
  // 改稿面板卸载时需要先注销监听和高亮。
  onUnmounted(() => view.value?.destroy())

  return {
    host, view, total, selected, preserve, documentRevision,
    closeAssist: () => !!view.value && assist.close(view.value),
  }
}
