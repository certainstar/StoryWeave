import { isolateHistory } from "@codemirror/commands"
import type { EditorView } from "@codemirror/view"
import type { Character, Scene } from "../../domain/types"

/** 只插入原文，不修改人物、场景与章节的关联。 */
export function insertText(view: EditorView, text: string) {
  if (!text || view.compositionStarted || view.state.readOnly) return false
  const { from, to } = view.state.selection.main
  const insert = view.state.toText(text)
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    annotations: isolateHistory.of("full"),
    scrollIntoView: true,
  })
  return true
}

export function insertOptions(people: Pick<Character, "name" | "aliases" | "role">[], scenes: Pick<Scene, "title">[]) {
  return [
    ...people.flatMap(person => [...new Set([person.name, ...person.aliases])].filter(Boolean).map(text => ({
      text, kind: "person" as const, detail: text === person.name ? person.role || "人物" : `别名 · ${person.name}`,
    }))),
    ...scenes.filter(scene => scene.title.trim()).map((scene, i) => ({
      text: scene.title, kind: "scene" as const, detail: `本章场景 ${i + 1}`,
    })),
  ]
}
