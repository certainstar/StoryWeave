import { undo } from "@codemirror/commands"
import { Compartment, EditorSelection, EditorState, Transaction, type TransactionSpec } from "@codemirror/state"
import { EditorView, keymap } from "@codemirror/view"
import { minimalSetup } from "codemirror"
import { describe, expect, it } from "vitest"
import { proseInput } from "./proseInput"

const enabled = proseInput({ indent: true, pairs: true })

function indented(doc: string, visibleRanges: EditorView["visibleRanges"] = [{ from: 0, to: doc.length }]) {
  const state = EditorState.create({ doc, extensions: [EditorView.lineWrapping, enabled] })
  const view = { state, visibleRanges } as EditorView
  const lines: number[] = []
  for (const source of state.facet(EditorView.decorations)) {
    const decorations = typeof source === "function" ? source(view) : source
    decorations.between(0, doc.length, (from, to, value) => {
      if (value.spec.class !== "cm-prose-indent") return
      const line = state.doc.lineAt(from)
      expect([from, to]).toEqual([line.from, line.from])
      lines.push(line.number)
    })
  }
  expect(state.doc.toString()).toBe(doc)
  return lines
}

function editor(doc = "", selection = EditorSelection.single(doc.length)) {
  const slot = new Compartment()
  let state = EditorState.create({
    doc, selection, extensions: [minimalSetup, EditorState.allowMultipleSelections.of(true), slot.of(enabled)],
  })
  const view = {
    get state() { return state },
    dispatch(tr: Transaction | TransactionSpec) {
      state = (tr instanceof Transaction ? tr : state.update(tr)).state
    },
    compositionStarted: false,
  } as EditorView
  function input(text: string, userEvent = "input.type") {
    const { from, to } = state.selection.main
    const insert = () => state.update(state.replaceSelection(text), { userEvent })
    const handled = state.facet(EditorView.inputHandler).some(fn => fn(view, from, to, text, insert))
    if (!handled) view.dispatch(insert())
    return handled
  }
  function key(name: string, shift = false) {
    return state.facet(keymap).flat().some(k => k.key === name && (shift ? k.shift : k.run)?.(view))
  }
  return { view, input, key, slot }
}

describe("正文视觉缩进", () => {
  it("正文和空段首各装饰一次，不重复缩进手工空白或软折行", () => {
    expect(indented("")).toEqual([1])
    expect(indented("正文\n第二行\n\n　　旧文\n  旧文\n\t旧文\n\n**强调**正文\n")).toEqual([1, 2, 3, 7, 8, 9])
    const doc = "不可见\n" + "很长的段落".repeat(60) + "\n不可见"
    expect(indented(doc, [{ from: 10, to: 30 }, { from: 50, to: 90 }])).toEqual([2])
  })

  it("标题、引用、列表和围栏符号都是普通段落内容", () => {
    const lines = ["# 标题", "===", "> 引用", "- 列表", "2. 列表", "~~~js", "正文", "~~~", "```", ""]
    expect(indented(lines.join("\n"))).toEqual(lines.map((_, i) => i + 1))
  })
})

describe("纯文本换行", () => {
  it.each(["正文", "　　正文", "    正文", "\t", "", "# 标题", "- 列表", "2. 列表", "> 引用", "```"])("在「%s」回车只插入换行", doc => {
    const { view, key } = editor(doc)
    expect(key("Enter")).toBe(true)
    expect(view.state.doc.toString()).toBe(doc + "\n")
  })

  it.each([false, true])("关闭缩进和配对后仍保留两侧空白，不拆开括号成多行（Shift: %s）", shift => {
    const selection = EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(4)])
    const { view, key, slot } = editor("()甲  乙", selection)
    view.dispatch({ effects: slot.reconfigure(proseInput({ indent: false, pairs: false })) })
    expect(key("Enter", shift)).toBe(true)
    expect(view.state.doc.toString()).toBe("(\n)甲 \n 乙")
  })
})

describe("中文配对输入", () => {
  it.each(["“”", "‘’", "《》", "（）", "【】", "「」", "『』", "〈〉"])("%s 插入、越过右标点且一次撤销", pair => {
    const { view, input } = editor()
    input("甲")
    input(pair[0])
    expect(view.state.doc.toString()).toBe("甲" + pair)
    expect(view.state.selection.main.head).toBe(2)
    input(pair[1])
    expect(view.state.selection.main.head).toBe(3)
    expect(view.state.doc.toString()).toBe("甲" + pair)
    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe("甲")
  })

  it("包裹跨行反向选区，保留选区方向，撤销恢复原文与选区", () => {
    const selection = EditorSelection.single(5, 1)
    const { view, input } = editor("甲𠮷\n乙丙", selection)
    input("《")
    expect(view.state.doc.toString()).toBe("甲《𠮷\n乙》丙")
    expect(view.state.selection.eq(EditorSelection.single(6, 2))).toBe(true)
    undo(view)
    expect(view.state.doc.toString()).toBe("甲𠮷\n乙丙")
    expect(view.state.selection.eq(selection)).toBe(true)
  })

  it("多光标插入和成对退格各自只需一次撤销", () => {
    const selection = EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(1)])
    const { view, input, key } = editor("甲", selection)
    input("（")
    expect(view.state.doc.toString()).toBe("（）甲（）")
    key("Backspace")
    expect(view.state.doc.toString()).toBe("甲")
    undo(view)
    expect(view.state.doc.toString()).toBe("（）甲（）")
    undo(view)
    expect(view.state.selection.eq(selection)).toBe(true)
  })

  it("不重复补已有右标点，不干预组字、提交、整对上屏及粘贴", () => {
    const { view, input } = editor("》", EditorSelection.single(0))
    input("《")
    expect(view.state.doc.toString()).toBe("《》")
    Object.assign(view, { compositionStarted: true })
    expect(input("（")).toBe(false)
    Object.assign(view, { compositionStarted: false })
    expect(input("【", "input.type.compose.start")).toBe(false)
    expect(input("“”")).toBe(false)
    expect(input("「", "input.paste")).toBe(false)
    expect(view.state.doc.toString()).toBe("《（【“”「》")
  })

  it("独立重配开关不修改正文或选区，停用配对后保留原生输入", () => {
    const { view, input, slot } = editor("正文")
    for (const options of [{ indent: false, pairs: true }, { indent: true, pairs: false }]) {
      const tr = view.state.update({ effects: slot.reconfigure(proseInput(options)) })
      expect(tr.docChanged).toBe(false)
      expect(tr.newSelection.eq(view.state.selection)).toBe(true)
      view.dispatch(tr)
    }
    expect(input("“")).toBe(false)
    expect(view.state.doc.toString()).toBe("正文“")
  })
})
