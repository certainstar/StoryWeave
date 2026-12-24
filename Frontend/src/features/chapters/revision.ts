import { isolateHistory } from "@codemirror/commands"
import { replaceAll, replaceNext, search, SearchQuery, setSearchQuery } from "@codemirror/search"
import { Compartment, EditorSelection, EditorState, StateEffect, StateField, Transaction, type Extension } from "@codemirror/state"
import { Decoration, EditorView, type DecorationSet, type ViewUpdate } from "@codemirror/view"

export interface RevisionHit {
  from: number
  to: number
  word?: string
}

// CodeMirror 默认做 NFKD 归一化，按原文复核以免替换全角标点等相似字符。
function literalQuery(search: string, replace = "") {
  return new SearchQuery({ search, replace, literal: true, caseSensitive: true, test: text => text === search })
}

export function searchHits(state: EditorState, text: string): RevisionHit[] {
  if (!text) return []
  const cursor = literalQuery(text).getCursor(state)
  const hits: RevisionHit[] = []
  for (let match = cursor.next(); !match.done; match = cursor.next()) hits.push(match.value)
  return hits
}

export function replaceHits(view: EditorView, text: string, replacement: string, all: boolean) {
  if (!text || text === replacement || view.state.readOnly || view.composing) return false
  const { from, to } = view.state.selection.main
  if (!all && view.state.sliceDoc(from, to) !== text) return false
  view.dispatch({ effects: setSearchQuery.of(literalQuery(text, replacement)), annotations: noHistory })
  return all ? replaceAll(view) : replaceNext(view)
}

const stopWords = new Set(
  "我们 你们 他们 她们 它们 自己 这个 那个 这些 那些 什么 怎么 这样 那样 这里 那里 一个 一些 一种 因为 所以 但是 可是 而且 或者 还是 如果 那么 然而 虽然 即使 于是 然后 只是 就是 不是 已经 没有 还有 以及 对于 可以 可能 时候".split(" "),
)
const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "word" }) : null
const nearbyGap = 80
const skipSingle = "的了着过地得是在和与或而又也就都把被有他她它我你们这那"

// 只对请求的范围分词。连续单字两两组合，兼顾未收录的人名及缺少 Segmenter 的 WebView。
function* chineseWords(text: string) {
  for (const run of text.matchAll(/\p{Script=Han}+/gu)) {
    const start = run.index!
    let single = ""
    let offset = 0
    for (const part of segmenter?.segment(run[0]) ?? run[0]) {
      const word = typeof part === "string" ? part : part.segment
      const one = [...word].length === 1
      const eligible = one && !skipSingle.includes(word)
      if (!one) yield { word, index: start + offset }
      else if (eligible && single) yield { word: single + word, index: start + offset - single.length }
      single = eligible ? word : ""
      offset += word.length
    }
  }
}

export function repeatHits(text: string, base = 0, ignored: ReadonlySet<string> = new Set()): RevisionHit[] {
  const previous = new Map<string, RevisionHit>()
  const hits = new Set<RevisionHit>()
  for (const { word, index } of chineseWords(text)) {
    if (stopWords.has(word) || ignored.has(word)) continue
    const from = base + index
    const last = previous.get(word)
    if (last && last.to > from) continue
    const hit = { from, to: from + word.length, word }
    if (last && from - last.to <= nearbyGap) hits.add(last).add(hit)
    previous.set(word, hit)
  }
  return [...hits].sort((a, b) => a.from - b.from)
}

// 查找、替换、计数共用同一份不重叠的命中，移动选区时只做二分定位。
export function hitIndex(hits: RevisionHit[], selection: RevisionHit, step: -1 | 0 | 1 = 0) {
  if (!hits.length) return -1
  let low = 0, high = hits.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (hits[mid].from < selection.from) low = mid + 1
    else high = mid
  }
  const exact = hits[low]?.from === selection.from && hits[low].to === selection.to
  if (!step) return exact ? low : -1
  return (low + (exact || step < 0 ? step : 0) + hits.length) % hits.length
}

const listener = new Compartment()
const noHistory = Transaction.addToHistory.of(false)
const setMarks = StateEffect.define<DecorationSet>()
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setMarks)) return effect.value
    return tr.docChanged ? Decoration.none : value
  },
  provide: field => EditorView.decorations.from(field),
})
const matchMark = Decoration.mark({ class: "cm-revision-match" })
const repeatMark = Decoration.mark({ class: "cm-revision-repeat" })
const currentMark = Decoration.mark({ class: "cm-revision-current" })

export const revisionExtension: Extension = [
  search(),
  listener.of([]),
  marks,
  EditorView.decorations.compute([marks, "selection"], state => {
    const { from, to } = state.selection.main
    if (from === to) return Decoration.none
    const it = state.field(marks).iter(from)
    // iter(from) 包含刚好在 from 结束的前一项。
    while (it.value && it.from < from) it.next()
    return it.value && it.from === from && it.to === to
      ? Decoration.set([currentMark.range(from, to)])
      : Decoration.none
  }),
  EditorState.transactionExtender.of(tr => tr.docChanged && tr.isUserEvent("input.replace")
    ? { annotations: isolateHistory.of("full") } : null),
  EditorView.theme({
    ".cm-revision-match": { backgroundColor: "color-mix(in srgb, var(--seal) 13%, transparent)" },
    ".cm-revision-repeat": { textDecoration: "underline wavy var(--seal)", textUnderlineOffset: "0.22em" },
    ".cm-revision-current": {
      backgroundColor: "color-mix(in srgb, var(--seal) 24%, transparent)",
      outline: "1px solid var(--seal)", borderRadius: "2px",
    },
  }),
]

export function observeRevision(view: EditorView, onUpdate: (update: ViewUpdate) => void) {
  view.dispatch({ effects: listener.reconfigure(EditorView.updateListener.of(onUpdate)), annotations: noHistory })
  return () => view.dispatch({
    effects: [listener.reconfigure([]), setMarks.of(Decoration.none), setSearchQuery.of(literalQuery(""))],
    annotations: noHistory,
  })
}

export function markHits(view: EditorView, hits: RevisionHit[]) {
  const ranges = hits.map(({ from, to, word }) => (word ? repeatMark : matchMark).range(from, to))
  view.dispatch({ effects: setMarks.of(Decoration.set(ranges)), annotations: noHistory })
}

export function selectHit(view: EditorView, hit: RevisionHit) {
  const selection = EditorSelection.single(hit.from, hit.to)
  view.dispatch({ selection, effects: EditorView.scrollIntoView(selection.main), annotations: noHistory })
}
