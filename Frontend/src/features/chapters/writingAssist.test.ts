import { CompletionContext } from "@codemirror/autocomplete"
import { Compartment, EditorState } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import { minimalSetup } from "codemirror"
import { describe, expect, it } from "vitest"
import { indexNames, mentions, ProfileIndex, suggestions, type Profile } from "./characterNames"
import { VisibleNames } from "./visibleNames"
import { nameCompletion, writingAssist } from "./writingAssist"

function profile(name: string, aliases: string[] = []): Profile {
  return { id: name, name, aliases, role: "", status: "在场", personality: "", goal: "", background: "" }
}

const names = indexNames([
  profile("林舟", ["阿舟", "林舟", "阿舟", " "]),
  profile("林舟远", ["阿舟"]),
  profile("𠮷田"),
])
const stateOf = (doc: string) => EditorState.create({ doc })

describe("人物写作辅助", () => {
  it("长名优先，同名保留候选，按人去重，偏移量可处理扩展汉字", () => {
    const doc = "𠮷田与林舟远、阿舟见到了林舟"
    const hits = mentions(stateOf(doc), names, 0, doc.length)
    expect(hits.map(hit => doc.slice(hit.from, hit.to))).toEqual(["𠮷田", "林舟远", "阿舟", "林舟"])
    expect(hits[2].people.map(person => person.name)).toEqual(["林舟", "林舟远"])
    expect(hits[3].people).toHaveLength(1)
  })
  it.each([
    "# 林舟", "- 林舟", "> 林舟", "`林舟`", "    林舟", "~~~js\n林舟\n~~~", "```\n林舟", "[地址](https://例子/林舟)",
  ])("所有纯文本行均标注并补全姓名：%s", doc => {
    const state = stateOf(doc)
    const from = doc.indexOf("林舟")
    expect(mentions(state, names, 0, doc.length)).toMatchObject([{ from, to: from + 2, text: "林舟" }])
    const match = suggestions(state, names, from + 1)
    expect(match?.from).toBe(from)
    expect(match?.entries.map(entry => entry.text)).toEqual(["林舟远", "林舟"])
  })
  it("姓名匹配与补全不跨行", () => {
    const state = stateOf("林\n舟")
    expect(mentions(state, names, 0, state.doc.length)).toEqual([])
    expect(suggestions(state, names, state.doc.length)).toBeNull()
  })
  it("中文连写时仅替换光标前的未完成姓名，输入法合成期间不弹候选", async () => {
    const state = stateOf("他看见林舟")
    const source = nameCompletion(names)
    const composing = { compositionStarted: true } as EditorView
    expect(await source(new CompletionContext(state, 5, false, composing))).toBeNull()
    const result = await source(new CompletionContext(state, 5, false))
    expect(result?.from).toBe(3)
    expect(result?.options.map(option => option.label)).toEqual(["林舟远"])
    expect(state.doc.toString()).toBe("他看见林舟")
    const alias = await source(new CompletionContext(stateOf("他看见阿"), 4, false))
    expect(alias?.options.map(option => option.label)).toEqual(["阿舟", "阿舟"])
    expect(alias?.options[0].detail).not.toEqual(alias?.options[1].detail)
  })
  it("重配与关闭只替换扩展，不触发文档或选区更改", () => {
    const slot = new Compartment()
    const state = EditorState.create({
      doc: "林舟", selection: { anchor: 1 },
      extensions: [minimalSetup, slot.of([])],
    })
    const enabled = state.update({ effects: slot.reconfigure(writingAssist(names, { label: "章节", date: "2020" })) })
    const disabled = enabled.state.update({ effects: slot.reconfigure([]) })
    expect(enabled.docChanged || disabled.docChanged).toBe(false)
    expect(disabled.state.selection.eq(state.selection)).toBe(true)
  })

  it("资料与生日刷新复用同一索引和命中对象，原地修改别名时重建", async () => {
    const cache = new ProfileIndex()
    const person = { ...profile("林舟", ["阿舟"]), birthDate: "1990" }
    const index = cache.update([person])
    const hit = mentions(stateOf("阿舟"), index, 0, 2)[0]
    const changed = { ...profile("林舟", ["阿舟"]), background: "远行", role: "船长" }
    expect(cache.update([changed])).toBe(index)
    expect(hit.people[0].birthDate).toBeUndefined()
    expect(hit.people[0].background).toBe("远行")
    expect(person.background).toBe("")
    const result = await nameCompletion(index)(new CompletionContext(stateOf("林"), 1, false))
    expect(result?.options[0].detail).toBe("船长")
    changed.aliases[0] = "小舟"
    const next = cache.update([changed])
    expect(next).not.toBe(index)
    expect(mentions(stateOf("阿舟小舟"), next, 0, 4).map(hit => hit.text)).toEqual(["小舟"])
    expect(cache.update([{ ...changed, id: "new" }])).not.toBe(next)
  })

  it("编辑只重算变更行，插入或删除围栏仍复用未改行标记", () => {
    const visible = new VisibleNames()
    let state = stateOf("林舟\n\n阿舟\n\n𠮷田")
    const refresh = () => visible.refresh(state, [{ from: 0, to: state.doc.length }], names)
    const edit = (from: number, to: number, insert: string) => {
      const tr = state.update({ changes: { from, to, insert } })
      visible.map(tr.changes)
      state = tr.state
      refresh()
      const actual = []
      for (const cur = visible.decorations.iter(); cur.value; cur.next()) actual.push(visible.at(cur.from, 1))
      expect(actual).toEqual(mentions(state, names, 0, state.doc.length))
    }
    refresh()
    const second = visible.decorations.iter(4).value
    edit(2, 2, "远")
    expect(visible.decorations.iter(5).value).toBe(second)
    edit(0, 0, "```\n")
    expect(visible.decorations.size).toBe(3)
    expect(visible.decorations.iter(9).value).toBe(second)
    edit(0, 4, "")
    expect(visible.decorations.iter(5).value).toBe(second)
    edit(1, 6, "舟 `阿舟` 林")
    edit(0, state.doc.length, "𠮷田林舟远")
    expect(visible.at(3, -1)?.text).toBe("𠮷田")
    expect(visible.at(3, 1)?.text).toBe("林舟远")
  })

  it("滚动只保留可见行，裁切处长名完整且不重复", () => {
    const state = stateOf("林舟\n\n阿舟\n\n他见到林舟远了")
    const visible = new VisibleNames()
    visible.refresh(state, [{ from: 0, to: 6 }], names)
    const alias = visible.decorations.iter(4).value
    visible.refresh(state, [{ from: 4, to: 6 }, { from: 11, to: 12 }, { from: 13, to: 14 }], names)
    expect(visible.decorations.size).toBe(2)
    expect(visible.decorations.iter().value).toBe(alias)
    expect(visible.at(12, 1)?.text).toBe("林舟远")
    visible.refresh(state, [{ from: 4, to: 6 }], indexNames([]))
    expect(visible.decorations.size).toBe(0)
  })
})
