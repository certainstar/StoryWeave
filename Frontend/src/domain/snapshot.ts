import type { ProjectSummary } from "./types"

export interface SnapshotVersion {
  name: string
  savedAt: string | null
  chapters: { id: string; title: string; sortOrder: number; words: number }[]
}

export interface SnapshotComparison {
  projectId: string
  snapshotAt: string
  token: string
  current: SnapshotVersion
  target: SnapshotVersion
  latestAt: string | null
  matchesLatest: boolean | null
  // 从当前版本恢复到目标版本时将发生的变化。只传记录 ID，不传底图和正文。
  changes: Record<string, { added: string[]; removed: string[]; modified: string[] }>
}

export interface SnapshotChapter {
  current: string | null
  target: string | null
}

export interface RestoreResult extends ProjectSummary {
  beforeSnapshotAt: string
  restoredAt: string
}
