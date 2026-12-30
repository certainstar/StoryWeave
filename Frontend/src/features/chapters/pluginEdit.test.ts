import { history, undo, undoDepth } from "@codemirror/commands"
import { EditorState } from "@codemirror/state"
import { expect, it } from "vitest"
import { capturePluginText, pluginTransaction } from "./pluginEdit"

it("仅传授权选区，确认替换冻结的范围，可整步撤销", () => {
  const state = EditorState.create({ doc: "前文🌙后文", extensions: history() })
  const captured = capturePluginText(state, 1, "selection", { from: 2, to: 4 }, "")
  expect(captured.text).toBe("🌙")
  expect(capturePluginText(state, 1, "chapter", { from: 2, to: 4 }, "").text).toBe("前文🌙后文")
  const next = state.update({ selection: { anchor: 6 } }).state
  const applied = next.update(pluginTransaction(next, captured, 1, "明月")).state
  expect(undoDepth(applied)).toBe(1)
  expect(applied.doc.toString()).toBe("前文明月后文")
  expect(undo({ state: applied, dispatch: tr => expect(tr.state.doc.toString()).toBe("前文🌙后文") })).toBe(true)
})

it("空选区、修改后撤销至相同文本、范围命中其他内容或只读状态都不能误应用", () => {
  const state = EditorState.create({ doc: "甲乙" })
  expect(() => capturePluginText(state, 1, "selection", { from: 1, to: 1 }, "")).toThrow("选中")
  const captured = capturePluginText(state, 1, "selection", { from: 1, to: 2 }, "")
  expect(() => pluginTransaction(state, captured, 3, "丙")).toThrow("正文已变化")
  const other = EditorState.create({ doc: "甲丁" })
  expect(() => pluginTransaction(other, captured, 1, "丙")).toThrow()
  const readOnly = EditorState.create({ doc: "甲乙", extensions: EditorState.readOnly.of(true) })
  expect(() => pluginTransaction(readOnly, captured, 1, "丙")).toThrow()
})
