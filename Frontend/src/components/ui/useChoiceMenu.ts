import { nextTick, watch, type Ref } from "vue"

/** 菜单脱离侧栏的滚动裁剪；焦点和按键仍留在触发控件。 */
export function useChoiceMenu(
  root: Readonly<Ref<HTMLElement | null>>,
  menu: Readonly<Ref<HTMLElement | null>>,
  open: Ref<boolean>,
  active: Ref<number>,
) {
  function revealActive() {
    void nextTick(() => {
      const list = menu.value
      const item = list?.children[active.value] as HTMLElement | undefined
      if (!list || !item) return
      if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop
      else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight)
        list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight
    })
  }

  watch(menu, (list, _, cleanup) => {
    const anchor = root.value
    if (!list || !anchor) return
    const modal = anchor.closest(".modal-backdrop")
    if (modal) list.style.zIndex = String(Number(getComputedStyle(modal).zIndex) + 1)
    const dialog = list.closest("dialog[open]")
    function position() {
      if (!anchor || !list) return
      const rect = anchor.getBoundingClientRect()
      // 位于原生模态内时，弹层不能越过对话框的边缘。
      const bounds = dialog?.getBoundingClientRect()
      const left = Math.max(0, bounds?.left ?? 0) + 8
      const right = Math.min(window.innerWidth, bounds?.right ?? window.innerWidth) - 8
      const top = Math.max(0, bounds?.top ?? 0)
      const bottom = Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight)
      const width = Math.min(Math.max(rect.width, 156), right - left)
      const below = bottom - rect.bottom - 14
      const above = rect.top - top - 14
      list.style.width = `${width}px`
      list.style.left = `${Math.max(left, Math.min(rect.left, right - width))}px`
      const flip = Math.min(list.scrollHeight + 2, 280) > below && above > below
      list.style.maxHeight = `${Math.max(0, Math.min(280, flip ? above : below))}px`
      list.style.bottom = flip ? `${window.innerHeight - rect.top + 6}px` : "auto"
      list.style.top = flip ? "auto" : `${rect.bottom + 6}px`
    }
    function dismiss(event: Event) {
      const target = event.target as Node
      if (!anchor?.contains(target) && !list?.contains(target)) open.value = false
    }
    function close(event: Event) {
      if (event.target !== list) open.value = false
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(list)
    observer.observe(anchor)
    if (dialog) observer.observe(dialog)
    document.addEventListener("pointerdown", dismiss, true)
    document.addEventListener("focusin", dismiss)
    window.addEventListener("resize", close)
    window.addEventListener("scroll", close, true)
    cleanup(() => {
      observer.disconnect()
      document.removeEventListener("pointerdown", dismiss, true)
      document.removeEventListener("focusin", dismiss)
      window.removeEventListener("resize", close)
      window.removeEventListener("scroll", close, true)
    })
  }, { flush: "post" })
  return { revealActive }
}
