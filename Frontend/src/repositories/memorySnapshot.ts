import type { SnapshotComparison, SnapshotVersion } from "../domain/snapshot"
import type { StudioRow } from "../domain/studio"
import {
  VOCAB_CATEGORY_REMOTE,
  type Chapter, type Character, type GraphLayout, type Note, type ProjectSummary,
  type Relation, type Scene, type StoryArc, type StoryEvent, type Vocab, type VocabCategory,
} from "../domain/types"

export interface SnapshotBody {
  savedAt?: string | null
  summary: Pick<ProjectSummary, "name" | "description">
  studio?: StudioRow[]
  vocabExtras?: Partial<Vocab>
  characters: Character[]
  relations: Relation[]
  events: StoryEvent[]
  arcs: StoryArc[]
  chapters: Chapter[]
  scenes: Scene[]
  notes: Note[]
  layout: GraphLayout
}

export function describeVersion(body: SnapshotBody): SnapshotVersion {
  return {
    name: body.summary.name,
    savedAt: body.savedAt ?? null,
    chapters: body.chapters.map(({ id, title, sortOrder, content }) => {
      // 与 editorDocument 一致：按 Unicode 码点计数，忽略空白。
      let words = 0
      for (const char of content) if (!/\s/u.test(char)) words++
      return { id, title, sortOrder, words }
    }).sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id)),
  }
}

// 对象的属性顺序不表示内容变化；数组顺序（含参与者、关联和步骤）必须保留。
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => equal(v, b[i]))
  if (Array.isArray(b)) return false
  const entries = Object.entries(a)
  return entries.length === Object.keys(b).length &&
    entries.every(([key, value]) => Object.hasOwn(b, key) && equal(value, (b as Record<string, unknown>)[key]))
}

function studioData({ kind, data }: StudioRow) {
  if (kind === "asset") return data
  try {
    const value = JSON.parse(data)
    if (value && typeof value === "object") {
      delete value.createdAt
      delete value.updatedAt
    }
    return value
  } catch {
    return data
  }
}

function records(projectId: string, body: SnapshotBody) {
  const rows = (list: { id: string; createdAt: string; updatedAt: string }[]) =>
    new Map(list.map(({ id, createdAt, updatedAt, ...data }) => [id, data]))
  const studio = (kind: StudioRow["kind"]) =>
    new Map((body.studio ?? []).filter(row => row.kind === kind).map(row => [row.id, studioData(row)]))
  const vocab = new Map<string, number>()
  for (const [category, labels] of Object.entries(body.vocabExtras ?? {})) {
    const key = VOCAB_CATEGORY_REMOTE[category as VocabCategory]
    // 新词插入最前面，已有词条的排序号不变。
    labels.forEach((label, index) => vocab.set(JSON.stringify([key, label]), index - labels.length))
  }
  const { viewport, nodes } = body.layout
  return {
    project: new Map([[projectId, { name: body.summary.name, description: body.summary.description }]]),
    characters: rows(body.characters), relations: rows(body.relations), events: rows(body.events),
    arcs: rows(body.arcs), chapters: rows(body.chapters), scenes: rows(body.scenes), notes: rows(body.notes),
    layout: new Map([["default", { viewport, nodes }]]), vocab,
    settings: studio("settings"), world: studio("world"), thread: studio("thread"),
    map: studio("map"), asset: studio("asset"),
  }
}

type RecordsByKind = ReturnType<typeof records>

export function compareSnapshots(projectId: string, current: SnapshotBody, target: SnapshotBody, latest: SnapshotBody | null) {
  const from = records(projectId, current)
  const to = records(projectId, target)
  const recent = latest === target ? to : latest && records(projectId, latest)
  const changes: SnapshotComparison["changes"] = {}
  let matchesLatest: boolean | null = recent ? true : null
  for (const kind of Object.keys(from) as (keyof RecordsByKind)[]) {
    const left = from[kind]
    const right = to[kind]
    const added = [...right.keys()].filter(id => !left.has(id))
    const removed = [...left.keys()].filter(id => !right.has(id))
    const modified = [...left.keys()].filter(id => right.has(id) && !equal(left.get(id), right.get(id)))
    if (added.length || removed.length || modified.length) {
      changes[kind] = { added: added.sort(), removed: removed.sort(), modified: modified.sort() }
    }
    if (matchesLatest && recent) {
      const last = recent[kind]
      matchesLatest = recent === to
        ? !added.length && !removed.length && !modified.length
        : left.size === last.size && [...left.keys()].every(id => last.has(id) && equal(left.get(id), last.get(id)))
    }
  }
  return { changes, matchesLatest }
}
