import { Annotation, StateField, Transaction, type EditorState, type TransactionSpec } from "@codemirror/state"
import type { ViewUpdate } from "@codemirror/view"

const external = Annotation.define<boolean>()

/** 与原有字数口径一致，忽略空白；扩展汉字按一个字符计。 */
function count(text: string) {
  let total = 0
  for (const char of text) if (!/\s/u.test(char)) total++
  return total
}

export const wordCount = StateField.define<number>({
  create: state => count(state.doc.toString()),
  update(total, tr) {
    if (tr.docChanged) tr.changes.iterChanges((from, to, _start, _end, inserted) => {
      total += count(inserted.toString()) - count(tr.startState.sliceDoc(from, to))
    })
    return total
  },
})

export function selectionCount(state: EditorState) {
  return state.selection.ranges.reduce((sum, range) =>
    range.empty ? sum : sum + count(state.sliceDoc(range.from, range.to)), 0)
}

/** 保存时只序列化一次。Vue 回显同一份内容时不再读取或替换整篇文档。 */
export function documentBridge(initial: string, onInput: (text: string) => void) {
  let last = initial
  function receive(state: EditorState, text: string): TransactionSpec | undefined {
    if (text === last) return
    const doc = state.toText(text)
    last = text
    if (state.doc.eq(doc)) return
    return {
      changes: { from: 0, to: state.doc.length, insert: doc },
      selection: { anchor: Math.min(state.selection.main.head, doc.length) },
      annotations: [external.of(true), Transaction.addToHistory.of(false)],
    }
  }
  function publish(update: Pick<ViewUpdate, "transactions" | "state">) {
    if (!update.transactions.some(tr => tr.docChanged && !tr.annotation(external))) return
    const next = update.state.doc.toString()
    if (last === next) return
    last = next
    onInput(next)
  }
  return { receive, publish }
}
