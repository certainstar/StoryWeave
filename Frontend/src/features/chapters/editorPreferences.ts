import { reactive, watch } from "vue"

const key = "storyweave.editorPreferences.v1"

export const defaults = {
  fontSize: 18,
  lineHeight: 1.85,
  columns: 38,
  indent: true,
  pairs: true,
  typewriter: false,
  assist: true,
}

export type EditorPreferences = typeof defaults

export function readPreferences(): EditorPreferences {
  const prefs = { ...defaults }
  try {
    prefs.assist = localStorage.getItem("storyweave.writingAssist") !== "false"
    const saved = JSON.parse(localStorage.getItem(key) || "{}")
    for (const field of ["indent", "pairs", "typewriter", "assist"] as const) {
      if (typeof saved?.[field] === "boolean") prefs[field] = saved[field]
    }
    for (const [field, min, max] of [["fontSize", 14, 28], ["lineHeight", 1.4, 2.6], ["columns", 24, 56]] as const) {
      const value = saved?.[field]
      if (Number.isFinite(value)) prefs[field] = Math.min(max, Math.max(min, value))
    }
  } catch { /* 存储不可用或偏好损坏时采用默认值 */ }
  return prefs
}

export function useEditorPreferences() {
  const prefs = reactive(readPreferences())
  watch(prefs, value => {
    try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* 仅当前编辑器生效 */ }
  })
  return prefs
}
