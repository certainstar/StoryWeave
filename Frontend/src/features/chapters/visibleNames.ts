import type { ChangeDesc, EditorState, Range } from "@codemirror/state"
import { Decoration, type DecorationSet } from "@codemirror/view"
import { matchNames, type Mention, type NameIndex } from "./characterNames"

type Span = { from: number; to: number }

// 姓名不跨行。只在可见边界所在行向两侧补足一个姓名，合并折叠区附近的重叠窗口。
function windows(state: EditorState, visible: readonly Span[], padding: number) {
  const result: Span[] = []
  for (const { from, to } of visible) {
    const start = Math.max(state.doc.lineAt(from).from, from - padding)
    const end = Math.min(state.doc.lineAt(to).to, to + padding)
    const last = result.at(-1)
    if (last && start <= last.to) last.to = Math.max(last.to, end)
    else result.push({ from: start, to: end })
  }
  return result
}

export class VisibleNames {
  decorations: DecorationSet = Decoration.none
  private spans: Span[] = []
  private index?: NameIndex

  /** 组字过程中只映射原有标注，不在输入法管理的文本节点内插入新标记。 */
  map(changes: ChangeDesc) {
    this.decorations = this.decorations.map(changes)
    this.spans = this.spans.filter(s => {
      if (changes.touchesRange(s.from, s.to)) return false
      const shift = changes.mapPos(s.from) - s.from
      s.from += shift
      s.to += shift
      return true
    })
  }

  refresh(state: EditorState, visible: readonly Span[], index: NameIndex) {
    if (!index.maxLength) {
      this.spans = []
      this.decorations = Decoration.none
      this.index = index
      return
    }
    const previous = this.index === index ? this.spans : []
    const next: Span[] = [], kept: Span[] = []
    const add: Range<Decoration>[] = []
    let i = 0
    // map 已移除改动片段，只重扫新进入视野或边界变化的行。
    for (const { from: start, to: end } of windows(state, visible, index.maxLength)) {
      for (let from = start; from < end;) {
        const to = Math.min(end, state.doc.lineAt(from).to)
        if (from < to) {
          while (i < previous.length && previous[i].from < from) i++
          if (previous[i]?.from === from && previous[i].to === to) {
            kept.push(previous[i])
            next.push(previous[i])
          } else {
            next.push({ from, to })
            matchNames(state, index, from, to, ({ from, to, text, people }) => {
              add.push(Decoration.mark({ class: "cm-person-name", text, people }).range(from, to))
            })
          }
        }
        from = to + 1
      }
    }
    this.index = index
    this.spans = next
    let k = 0
    this.decorations = this.decorations.update({
      filter(from, to) {
        while (k < kept.length && kept[k].to <= from) k++
        return k < kept.length && kept[k].from <= from && kept[k].to >= to
      },
      add,
    })
  }

  at(pos: number, side: number) {
    let hit: Mention | undefined
    this.decorations.between(pos, pos, (from, to, { spec }) => {
      if ((pos === from && side < 0) || (pos === to && side > 0)) return
      hit = { from, to, text: spec.text, people: spec.people }
    })
    return hit
  }
}
