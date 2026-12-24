import { autocompletion, closeCompletion, startCompletion, type CompletionSource } from "@codemirror/autocomplete"
import { Compartment, StateEffect, type Extension } from "@codemirror/state"
import { closeHoverTooltip, EditorView, hoverTooltip, tooltips, ViewPlugin, type ViewUpdate } from "@codemirror/view"
import { ageLabel, storyAge } from "../../domain/storyDate"
import { ProfileIndex, suggestions, type Mention, type NameIndex, type Profile } from "./characterNames"
import { VisibleNames } from "./visibleNames"

export interface AgeBasis {
  label: string
  date?: string | null
}

function excerpt(text: string, length: number) {
  const value = text.trim().replace(/\s+/g, " ")
  return value.length <= length ? value : `${value.slice(0, length)}…`
}

export function nameCompletion(index: NameIndex): CompletionSource {
  return ({ view, state, pos }) => {
    if (view?.compositionStarted || !state.selection.main.empty || state.selection.ranges.length !== 1) return null
    const match = suggestions(state, index, pos)
    if (!match) return null
    return {
      from: match.from,
      filter: false,
      options: match.entries.flatMap(({ text, people }) => people.map((person, i) => ({
        label: text,
        detail: [
          text !== person.name ? `别名 · ${person.name}` : "",
          excerpt(person.role || person.status, 25),
          people.length > 1 ? `同名 ${i + 1}/${people.length}` : "",
        ].filter(Boolean).join(" · "),
      }))),
    }
  }
}

function appendText(parent: HTMLElement, tag: string, value: string) {
  const element = document.createElement(tag)
  element.textContent = value
  parent.appendChild(element)
  return element
}

function profileCard(person: Profile, spelling: string, basis: AgeBasis) {
  const card = document.createElement("section")
  const header = document.createElement("header")
  card.append(header)
  appendText(header, "span", Array.from(person.name)[0] || spelling).setAttribute("aria-hidden", "true")
  const identity = document.createElement("div")
  header.append(identity)
  appendText(identity, "strong", person.name)
  const details = [spelling === person.name ? "" : `别名 ${spelling}`, person.role, person.status]
    .filter(Boolean).join(" · ")
  if (details) appendText(identity, "small", excerpt(details, 40))
  const age = ageLabel(storyAge(person.birthDate, basis.date))
  appendText(header, "b", age.split("（")[0]).title = age
  const summary = person.background || person.personality || person.goal
  if (summary) appendText(card, "p", excerpt(summary, 96))
  const dates = [person.birthDate && `生辰 ${person.birthDate}`, basis.date && `${basis.label} ${basis.date}`]
  if (dates.some(Boolean)) appendText(card, "small", dates.filter(Boolean).join(" · "))
  return card
}

type Action = (personId: string) => void
type Actions = { onPin: Action; onInspect: Action }
const refreshCard = StateEffect.define<void>()
const refreshNames = StateEffect.define<void>()

function button(label: string, run: () => void) {
  const el = document.createElement("button")
  el.type = "button"
  el.textContent = label
  el.onmousedown = event => event.preventDefault()
  el.onclick = run
  return el
}

function tooltip(hit: Mention, basis: () => AgeBasis, actions?: Actions) {
  const dom = document.createElement("div")
  dom.className = "cm-person-info"
  let selected = hit.people[0]
  function render() {
    dom.replaceChildren()
    if (hit.people.length > 1) {
      appendText(dom, "small", `同名候选 · ${hit.people.length} 人`)
      const choices = document.createElement("div")
      for (const [i, person] of hit.people.entries()) {
        const choice = button(`${i + 1} · ${person.name}`, () => {
          selected = person
          render()
        })
        choice.setAttribute("aria-pressed", String(person === selected))
        choices.append(choice)
      }
      dom.append(choices)
    }
    dom.append(profileCard(selected, hit.text, basis()))
    if (actions) {
      dom.append(button("固定", () => actions.onPin(selected.id)), button("查看档案", () => actions.onInspect(selected.id)))
    }
  }
  render()
  return { dom, update(update: ViewUpdate) {
    if (update.transactions.some(tr => tr.effects.some(effect => effect.is(refreshCard)))) render()
  } }
}

function assistance(initial?: { index: NameIndex; basis: AgeBasis }, actions?: Actions) {
  const slot = new Compartment()
  const profiles = new ProfileIndex()
  let index = initial?.index
  let basis = initial?.basis ?? { label: "" }
  let complete = index && nameCompletion(index)

  function hideCard(view: EditorView) {
    if (!view.state.field(hover.active, false)?.length) return false
    view.dispatch({ effects: closeHoverTooltip(hover) })
    return true
  }

  function close(view: EditorView) {
    const instance = view.plugin(plugin)
    if (instance) instance.canHover = false
    const hidden = hideCard(view)
    return closeCompletion(view) || hidden
  }

  const plugin = ViewPlugin.fromClass(class {
    names = new VisibleNames()
    canHover = false
    pending = 0
    deferred = false

    constructor(view: EditorView) { this.refresh(view) }

    refresh(view: EditorView) {
      this.deferred = view.compositionStarted
      if (!this.deferred && index) this.names.refresh(view.state, view.visibleRanges, index)
    }

    update(update: ViewUpdate) {
      if (update.docChanged) {
        this.canHover = false
        this.names.map(update.changes)
      }
      if (this.deferred || update.docChanged || update.viewportChanged ||
          update.transactions.some(tr => tr.effects.some(effect => effect.is(refreshNames)))) {
        this.refresh(update.view)
      }
    }

    destroy() { window.clearTimeout(this.pending) }
  }, {
    decorations: value => value.names.decorations,
    eventHandlers: {
      mousemove(event) { this.canHover = !event.buttons },
      scroll(_event, view) {
        this.canHover = false
        hideCard(view)
      },
      compositionstart(_event, view) {
        window.clearTimeout(this.pending)
        close(view)
      },
      compositionend(event, view) {
        // 等浏览器把上屏文字写入文档；取消输入或再次组字时不弹出候选。
        window.clearTimeout(this.pending)
        this.pending = window.setTimeout(() => {
          if (view.compositionStarted) return
          if (this.deferred) view.dispatch({ effects: refreshNames.of() })
          if (event.data && view.hasFocus) startCompletion(view)
        }, 20)
      },
    },
  })
  const hover = hoverTooltip((view, pos, side) => {
    const instance = view.plugin(plugin)
    if (!instance?.canHover || view.compositionStarted) return null
    const hit = instance.names.at(pos, side)
    if (!hit) return null
    return {
      pos: hit.from, end: hit.to, above: true,
      create: () => tooltip(hit, () => basis, actions && {
        onPin(id) { close(view); actions.onPin(id) },
        onInspect(id) { close(view); actions.onInspect(id) },
      }),
    }
  }, { hideOnChange: true, hoverTime: 150 })
  const active: Extension = [
    plugin,
    // 挂在文档层，避开稿纸的滚动裁剪和打字机模式的容器。边缘空间交由 CM 自动翻转。
    typeof document === "undefined" ? [] : tooltips({
      parent: document.body,
      position: "fixed",
      tooltipSpace(view) {
        const doc = view.dom.ownerDocument
        const top = doc.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0
        const { clientWidth, clientHeight } = doc.documentElement
        return { top: top + 10, bottom: clientHeight - 10, left: 10, right: clientWidth - 10 }
      },
    }),
    autocompletion({ override: [context => complete?.(context) ?? null], selectOnOpen: false, icons: false }),
    hover,
    EditorView.theme({
      ".cm-person-name": {
        textDecoration: "underline dotted color-mix(in srgb, var(--seal) 55%, transparent)",
        textUnderlineOffset: "0.23em",
      },
      ".cm-tooltip": {
        color: "var(--ink)", backgroundColor: "var(--sheet)", border: "1px solid var(--line)",
        borderRadius: "14px", boxShadow: "var(--shadow)", fontSize: "14px",
        zIndex: "52", overflow: "auto", overscrollBehavior: "contain",
      },
      ".cm-tooltip-autocomplete > ul": { fontFamily: "inherit", maxWidth: "min(420px, 80vw)" },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--wash)", color: "var(--ink)" },
    }),
  ]

  function update(view: EditorView, people: Profile[], nextBasis: AgeBasis, enabled: boolean) {
    const mounted = slot.get(view.state) === active
    closeCompletion(view)
    if (!enabled) {
      if (mounted) view.dispatch({ effects: slot.reconfigure([]) })
      return
    }
    basis = nextBasis
    const next = profiles.update(people)
    const changed = next !== index
    if (changed) {
      index = next
      complete = nameCompletion(next)
    }
    if (!mounted) view.dispatch({ effects: slot.reconfigure(active) })
    else if (changed) view.dispatch({ effects: [closeHoverTooltip(hover), refreshNames.of()] })
    else if (view.state.field(hover.active).length) view.dispatch({ effects: refreshCard.of() })
  }

  return { extension: slot.of(initial ? active : []), update, close }
}

/** 每个编辑器创建一次，在挂载及人物、日期、开关变化时调用 update。 */
export function createWritingAssist(onPin: Action, onInspect: Action) {
  return assistance(undefined, { onPin, onInspect })
}

export function writingAssist(index: NameIndex, basis: AgeBasis): Extension {
  return assistance({ index, basis }).extension
}
