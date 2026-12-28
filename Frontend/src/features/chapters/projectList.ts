import { computed, ref, watch } from "vue"
import { handleGridArrowKey } from "../../domain/gridKeyboard"

/** 展示偏好属于本机上的这本书，不能随项目内容保存或在切书时回写到下一本。 */
export function useCompactList(view: "chapters" | "characters", projectId: () => string | undefined) {
  const key = computed(() => {
    const id = projectId()
    return id && `storyweave.layout.${view}.${id}`
  })
  const compact = ref(false)
  watch(key, name => {
    compact.value = false
    try {
      if (name) compact.value = localStorage.getItem(name) === "compact"
    } catch { /* 无法读取偏好时沿用卡片 */ }
  }, { immediate: true, flush: "sync" })

  return computed({
    get: () => compact.value,
    set(value: boolean) {
      compact.value = value
      try {
        if (key.value) localStorage.setItem(key.value, value ? "compact" : "cards")
      } catch { /* 存储不可用时仍允许当前页切换 */ }
    },
  })
}

/** 同步移动焦点和选中项，后续 Enter、Shift+F10 才会操作当前行。 */
export function navigateList(event: KeyboardEvent, ids: string[], columns: number, select: (id: string) => void) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing || !ids.length) return
  const list = event.currentTarget as HTMLElement
  const current = (event.target as HTMLElement).dataset.id
  function pick(id: string) {
    const item = list.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)
    item?.focus({ preventScroll: true })
    item?.scrollIntoView({ block: "nearest", inline: "nearest" })
    select(id)
  }
  if (event.key === "Home" || event.key === "End") {
    event.preventDefault()
    pick(ids[event.key === "Home" ? 0 : ids.length - 1])
  } else {
    handleGridArrowKey(event, ids, current, columns, pick)
  }
}
