import { computed } from "vue"
import { useRoute } from "vue-router"
import { useWorkspace, type Selection } from "../../stores/workspace"

/** 详情面板：当前视图与选中实体。 */
export function useInspectorSelection(target: () => Selection) {
  const store = useWorkspace()
  const route = useRoute()
  const view = computed(() => String(route.name ?? ""))

  function resolve<T extends { id: string }>(kind: NonNullable<Selection>["kind"], items: T[]) {
    const selection = target()
    return selection?.kind === kind ? items.find((item) => item.id === selection.id) : undefined
  }

  const character = computed(() => {
    const selection = target()
    if (selection?.kind === "character" && !selection.id) return store.characterDraft
    return resolve("character", store.characters)
  })
  const relation = computed(() => resolve("relation", store.relations))
  const event = computed(() => resolve("event", store.events))
  const arc = computed(() => resolve("arc", store.arcs))
  const chapter = computed(() => resolve("chapter", store.chapters))
  const note = computed(() => resolve("note", store.notes))
  const chapterScenes = computed(() =>
    store.scenes.filter((scene) => scene.chapterId === chapter.value?.id).sort((a, b) => a.sortOrder - b.sortOrder),
  )

  return { store, view, character, relation, event, arc, chapter, note, chapterScenes }
}
