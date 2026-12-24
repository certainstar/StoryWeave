import { onBeforeUnmount, onMounted } from "vue"

export type Point = { x: number; y: number }
export type MenuItem = { label: string; hint?: string; run: () => void | Promise<void> }

export function viewport() {
  const visual = window.visualViewport
  const x = visual?.offsetLeft ?? 0
  const y = visual?.offsetTop ?? 0
  const width = visual?.width ?? window.innerWidth
  const height = visual?.height ?? window.innerHeight
  return { left: x + 8, top: y + 8, right: x + width - 8, bottom: y + height - 8 }
}

export function fit(point: Point, size: DOMRect, bounds = viewport()): Point {
  return {
    x: Math.max(bounds.left, Math.min(point.x, bounds.right - size.width)),
    y: Math.max(bounds.top, Math.min(point.y, bounds.bottom - size.height)),
  }
}

export function usePositioning(element: () => HTMLElement | null, update: () => void) {
  let observer: ResizeObserver | undefined
  onMounted(() => {
    const el = element()
    if (!el) return
    update()
    observer = new ResizeObserver(update)
    observer.observe(el)
    window.addEventListener("resize", update)
    window.visualViewport?.addEventListener("resize", update)
    window.visualViewport?.addEventListener("scroll", update)
  })
  onBeforeUnmount(() => {
    observer?.disconnect()
    window.removeEventListener("resize", update)
    window.visualViewport?.removeEventListener("resize", update)
    window.visualViewport?.removeEventListener("scroll", update)
  })
}
