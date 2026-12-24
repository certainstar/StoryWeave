import type { EditorState } from "@codemirror/state"
import type { Character } from "../../domain/types"

export type Profile = Pick<Character, "id" | "name" | "aliases" | "role" | "status" | "personality" | "goal" | "background" | "birthDate">
interface NameEntry {
  text: string
  people: Profile[]
}

interface Node {
  next: Map<string, Node>
  exact?: NameEntry
  longer: NameEntry[]
}

function node(): Node {
  return { next: new Map(), longer: [] }
}

/** CodeMirror 偏移量以 UTF-16 为单位；同一拼写只建一个节点，保留全部对应人物。 */
export function indexNames(people: Profile[]) {
  const names = new Map<string, NameEntry>()
  for (const person of people) {
    for (const text of new Set([person.name, ...person.aliases].map(value => value.trim()))) {
      if (!text || /[\r\n]/.test(text)) continue
      const entry = names.get(text) ?? { text, people: [] as Profile[] }
      entry.people.push(person)
      names.set(text, entry)
    }
  }
  const root = node()
  let maxLength = 0
  for (const entry of [...names.values()].sort((a, b) => b.text.length - a.text.length)) {
    let cursor = root
    maxLength = Math.max(maxLength, entry.text.length)
    for (let i = 0; i < entry.text.length; i++) {
      if (i) cursor.longer.push(entry)
      const key = entry.text[i]
      const next = cursor.next.get(key) ?? node()
      cursor.next.set(key, next)
      cursor = next
    }
    cursor.exact = entry
  }
  return { root, maxLength }
}

export type NameIndex = ReturnType<typeof indexNames>

/** 索引和可见标记共用私有快照；资料更新时保留这些引用，不改动调用方的对象。 */
export class ProfileIndex {
  private profiles: Profile[] = []
  index?: NameIndex

  update(people: Profile[]) {
    if (this.index && people.length === this.profiles.length && people.every(({ id, name, aliases }, i) => {
      const old = this.profiles[i]
      return old.id === id && old.name === name && old.aliases.length === aliases.length &&
        aliases.every((alias, j) => alias === old.aliases[j])
    })) {
      people.forEach((person, i) => {
        const target = this.profiles[i]
        Object.assign(target, person, { aliases: target.aliases, birthDate: person.birthDate })
      })
    } else {
      this.profiles = people.map(person => ({ ...person, aliases: [...person.aliases] }))
      this.index = indexNames(this.profiles)
    }
    return this.index
  }
}

export interface Mention extends NameEntry {
  from: number
  to: number
}

export function mentions(state: EditorState, index: NameIndex, from: number, to: number): Mention[] {
  const result: Mention[] = []
  matchNames(state, index, from, to, hit => result.push(hit))
  return result
}

export function matchNames(state: EditorState, index: NameIndex, from: number, to: number, visit: (hit: Mention) => void) {
  if (!index.maxLength || from >= to) return
  const text = state.doc.sliceString(from, to)
  for (let i = 0; i < text.length;) {
    let best: NameEntry | undefined
    let cursor: Node | undefined = index.root
    for (let j = i; j < text.length; j++) {
      cursor = cursor.next.get(text[j])
      if (!cursor) break
      if (cursor.exact) best = cursor.exact
    }
    if (best) visit({ ...best, from: from + i, to: from + i + best.text.length })
    i += best?.text.length ?? 1
  }
}

type Suggestions = { from: number; entries: NameEntry[] }

/** 中文姓名前不要求词界，只替换光标前最长的连续前缀。 */
export function suggestions(state: EditorState, index: NameIndex, pos: number): Suggestions | null {
  const start = Math.max(0, pos - index.maxLength)
  const text = state.doc.sliceString(start, pos)
  for (let i = 0; i < text.length; i++) {
    let cursor: Node | undefined = index.root
    for (let j = i; cursor && j < text.length; j++) cursor = cursor.next.get(text[j])
    if (cursor) return cursor.longer.length ? { from: start + i, entries: cursor.longer } : null
  }
  return null
}
