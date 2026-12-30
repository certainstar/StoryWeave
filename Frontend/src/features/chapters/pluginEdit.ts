import { isolateHistory } from "@codemirror/commands"
import type { EditorState, TransactionSpec } from "@codemirror/state"
import { validateInput, type PluginScope } from "../../plugins/manifest"

interface Range { from: number; to: number }

export function capturePluginText(state: EditorState, revision: number, scope: PluginScope, selection: Range, value: string) {
  const { from, to } = scope === "selection" ? selection : { from: 0, to: state.doc.length }
  if (from === to || from < 0 || from > to || to > state.doc.length)
    throw new Error(scope === "selection" ? "请先在编辑器里选中一段正文。" : "当前章还没有正文。")
  const text = state.sliceDoc(from, to)
  validateInput(text, value)
  return { from, to, text, revision }
}

/** 对照的是打开时授权的范围；不可使用确认按钮点击时的新光标位置。 */
export function pluginTransaction(
  state: EditorState, captured: ReturnType<typeof capturePluginText>, revision: number, replacement: string,
): TransactionSpec {
  const { from, to, text } = captured
  if (state.readOnly || revision !== captured.revision || to > state.doc.length || state.sliceDoc(from, to) !== text)
    throw new Error("正文已变化，未应用修改。请关闭面板重新运行。")
  const insert = state.toText(replacement)
  return {
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    annotations: isolateHistory.of("full"),
    userEvent: "input.plugin",
    scrollIntoView: true,
  }
}
