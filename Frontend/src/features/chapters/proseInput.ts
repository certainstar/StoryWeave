import { insertNewline, isolateHistory } from "@codemirror/commands"
import { EditorSelection, Prec, Transaction, type Extension } from "@codemirror/state"
import { Decoration, EditorView, keymap } from "@codemirror/view"

const indent = Decoration.line({ class: "cm-prose-indent" })

const paragraphIndent = [
  EditorView.theme({ ".cm-line.cm-prose-indent": { textIndent: "2em" } }),
  EditorView.decorations.of(view => {
    const { state } = view
    const ranges = []
    let last = -1
    for (const { from, to } of view.visibleRanges) {
      for (let pos = Math.max(from, last + 1); pos <= to; pos = last + 1) {
        const line = state.doc.lineAt(pos)
        last = line.to
        if (!/^\s/.test(line.text)) ranges.push(indent.range(line.from))
      }
    }
    return Decoration.set(ranges)
  }),
]

// 高于默认的自动缩进命令，低于候选确认；视觉缩进开关不影响换行。
function newline(view: EditorView) {
  return !view.state.readOnly && insertNewline(view)
}

const plainEnter = Prec.high(keymap.of([{ key: "Enter", run: newline, shift: newline }]))

const pairs = new Map([
  ["“", "”"], ["‘", "’"], ["《", "》"], ["〈", "〉"], ["（", "）"],
  ["【", "】"], ["「", "」"], ["『", "』"], ["〔", "〕"], ["〖", "〗"],
])
const closers = new Set(pairs.values())

const pairInput = EditorView.inputHandler.of((view, from, to, text, insert) => {
  const { state } = view
  const { main } = state.selection
  if (state.readOnly || view.compositionStarted || from !== main.from || to !== main.to) return false
  const close = pairs.get(text)
  if (!close && !closers.has(text)) return false
  // compositionend 后的最后一次 DOM 变更仍可能是组字提交；整对上屏和粘贴也交给原生处理。
  if (insert().annotation(Transaction.userEvent) !== "input.type") return false
  if (!close && !state.selection.ranges.some(r => r.empty && state.sliceDoc(r.head, r.head + 1) === text)) {
    return false
  }

  const edit = state.changeByRange(range => {
    const { from, to, anchor, head, empty } = range
    const next = state.sliceDoc(to, to + 1)
    if (!close) {
      return {
        changes: empty && next === text ? undefined : { from, to, insert: text },
        range: EditorSelection.cursor(from + 1),
      }
    }
    const changes = [{ from, insert: text }]
    if (!empty || next !== close) changes.push({ from: to, insert: close })
    return { changes, range: EditorSelection.range(anchor + 1, head + 1) }
  })
  view.dispatch({
    ...edit, scrollIntoView: true, userEvent: edit.changes.empty ? "select" : "input.type",
    annotations: isolateHistory.of("full"),
  })
  return true
})

function deletePair(view: EditorView) {
  const { state } = view
  if (state.readOnly || view.compositionStarted) return false
  if (!state.selection.ranges.every(({ empty, head }) => empty && head > 0 &&
    pairs.get(state.sliceDoc(head - 1, head)) === state.sliceDoc(head, head + 1))) return false

  const edit = state.changeByRange(({ head }) => ({
    changes: { from: head - 1, to: head + 1 },
    range: EditorSelection.cursor(head - 1),
  }))
  view.dispatch({ ...edit, scrollIntoView: true, userEvent: "delete.backward", annotations: isolateHistory.of("full") })
  return true
}

const pairEditing = [pairInput, Prec.high(keymap.of([{ key: "Backspace", run: deletePair }]))]

export function proseInput(options: { indent: boolean; pairs: boolean }): Extension {
  return [plainEnter, options.indent ? paragraphIndent : [], options.pairs ? pairEditing : []]
}
