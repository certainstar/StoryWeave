// 模板交互：pnpm exec vitest run src/features/maps/MapsView.test.ts --environment ./src/features/maps/mapTestEnvironment.ts
import { createRenderer, h, nextTick, reactive } from "vue"
import { renderToString } from "vue/server-renderer"
import { expect, it, vi } from "vitest"
import MapsView from "./MapsView.vue"
import { newMap, type StoryMap } from "./model"

vi.mock("../../stores/workspace", () => ({ useWorkspace: () => store }))
const store = reactive({
  maps: [] as StoryMap[],
  studioTarget: null as null | { kind: "map"; id: string; featureId?: string },
  chapters: [], worlds: [], enabled: () => true,
  scheduleStudio: vi.fn(), mapAsset: vi.fn(async () => null),
})

// 用 Vue 自带的渲染器驱动真实模板事件，无需引入浏览器模拟依赖。
class Host {
  children: Host[] = []
  parent: Host | null = null
  props: Record<string, unknown> = {}
  clientWidth = 1232
  clientHeight = 872
  select = vi.fn()
  focus = vi.fn()
  setPointerCapture = vi.fn()
  closest() { return null }
  getAttribute() { return null }
  getBoundingClientRect() { return { left: 0, top: 0 } }
  fire(key: string, values: object = {}) {
    const fn = this.props[key] as (event: object) => void
    fn({ target: this, preventDefault() {}, pointerId: 1, button: 0, ...values })
  }
  find(key: string, value: string): Host | undefined {
    if (this.props[key] === value) return this
    for (const child of this.children) {
      const result = child.find(key, value)
      if (result) return result
    }
  }
}

const renderer = createRenderer<Host, Host>({
  createElement: () => new Host(), createText: () => new Host(), createComment: () => new Host(),
  setText() {}, setElementText() {}, querySelector: () => new Host(),
  patchProp(el, name, _, value) { el.props[name] = value },
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
  insert(node, parent, before) {
    node.parent = parent
    parent.children.splice(before ? parent.children.indexOf(before) : parent.children.length, 0, node)
  },
  remove(node) {
    const siblings = node.parent?.children
    if (siblings) siblings.splice(siblings.indexOf(node), 1)
    node.parent = null
  },
})

if (import.meta.env.SSR) {
  it("地图视图：根据反向引用渲染正确地图、图层和标注，不修改内容", async () => {
    const map = newMap()
    map.title = "江南"
    map.layers[0].features.push({ id: "a", type: "place", points: [[200, 400]], label: "鹤山" })
    store.maps.push(newMap(), map)
    store.studioTarget = { kind: "map", id: map.id, featureId: "a" }
    const html = await renderToString(h(MapsView))
    expect(html).toContain("江南")
    expect(html).toContain('data-feature="a"')
    expect(html).toContain('value="鹤山"')
    expect(html).toContain('aria-label="关联章节"')
    expect(store.scheduleStudio).not.toHaveBeenCalled()
  })
} else it("地图视图：取消和缩放不落档，收笔仅保存一次，切图和双向定位不误写、不重建标注输入框", async () => {
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  const root = new Host()
  const app = renderer.createApp(MapsView)
  const control = (name: string) => root.find("aria-label", name)!
  try {
    app.mount(root)
    await nextTick()
    control("山脉").fire("onClick")
    await nextTick()
    const canvas = root.find("tabindex", "0")!
    const point = { clientX: 320, clientY: 240 }
    canvas.fire("onPointerdown", point)
    canvas.fire("onPointermove", { ...point, clientX: 500 })
    canvas.fire("onPointercancel")
    canvas.fire("onWheel", { ...point, deltaY: -10 })
    expect(store.maps).toHaveLength(0)
    control("地点").fire("onClick")
    await nextTick()
    canvas.fire("onPointerdown", point)
    expect(store.scheduleStudio).not.toHaveBeenCalled()
    canvas.fire("onPointerup", point)
    await nextTick()
    await nextTick()
    expect(store.scheduleStudio).toHaveBeenCalledTimes(1)
    const input = root.find("placeholder", "输入名称")!
    expect(input.select).toHaveBeenCalledOnce()
    input.fire("onInput", { target: { value: "鹤山" } })
    await nextTick()
    expect(root.find("placeholder", "输入名称")).toBe(input)
    const map = store.maps[0]
    const feature = map.layers[0].features[0]
    expect(feature.label).toBe("鹤山")
    control("新建地图").fire("onClick")
    await nextTick()
    expect(store.maps).toHaveLength(1)
    store.studioTarget = { kind: "map", id: map.id, featureId: feature.id }
    await nextTick()
    await nextTick()
    expect(root.find("placeholder", "输入名称")?.props.value).toBe("鹤山")
    expect(store.mapAsset).toHaveBeenCalledExactlyOnceWith(map.id)
    expect(store.scheduleStudio).toHaveBeenCalledTimes(2)
  } finally {
    app.unmount()
    vi.unstubAllGlobals()
  }
})
