export type Point = [number, number]
export type MapFeature = {
  id: string
  type: string
  points: Point[]
  label: string
  worldId?: string
  chapterId?: string
}
export type MapLayer = {
  id: string
  name: string
  visible: boolean
  locked: boolean
  opacity: number
  features: MapFeature[]
}
export type StoryMap = {
  id: string
  title: string
  width: number
  height: number
  layers: MapLayer[]
}

export const names = {
  mountain: "山脉", forest: "森林", river: "河流", road: "道路", route: "路线",
  region: "区域", place: "地点", text: "文字",
}
export type Brush = keyof typeof names
export type Tool = Brush | "select" | "pan" | "erase"

export function newLayer(name: string): MapLayer {
  return { id: crypto.randomUUID(), name, visible: true, locked: false, opacity: 1, features: [] }
}

export function newMap(): StoryMap {
  return { id: crypto.randomUUID(), title: "", width: 1200, height: 840, layers: [newLayer("图层 1")] }
}

export function editable(layer?: MapLayer) {
  return !!layer && layer.visible && !layer.locked && layer.opacity > 0
}

export function locate(map: StoryMap, id: string) {
  for (const layer of map.layers) {
    const feature = layer.features.find(item => item.id === id)
    if (feature) return { layer, feature }
  }
}

export function updateLayer(map: StoryMap, id: string, patch: Partial<MapLayer>) {
  return { ...map, layers: map.layers.map(layer => layer.id === id ? { ...layer, ...patch } : layer) }
}

export function reorder(map: StoryMap, id: string, delta: -1 | 1) {
  const index = map.layers.findIndex(item => item.id === id)
  if (index < 0 || !map.layers[index + delta]) return map
  // 数组首层在纸面最下方；面板按相反顺序展示。
  const layers = map.layers.slice()
  const [layer] = layers.splice(index, 1)
  layers.splice(index + delta, 0, layer)
  return { ...map, layers }
}

export function putFeature(map: StoryMap, layerId: string, feature: MapFeature) {
  const layer = map.layers.find(item => item.id === layerId)
  if (!layer || !editable(layer) || !validStroke(feature)) return map
  const features = layer.features.slice()
  const index = features.findIndex(item => item.id === feature.id)
  if (index < 0) features.push(feature)
  else features[index] = feature
  return updateLayer(map, layerId, { features })
}

export function erase(map: StoryMap, ids: Set<string>) {
  let changed = false
  const layers = map.layers.map(layer => {
    if (!editable(layer)) return layer
    const features = layer.features.filter(item => !ids.has(item.id))
    if (features.length === layer.features.length) return layer
    changed = true
    return { ...layer, features }
  })
  return changed ? { ...map, layers } : map
}

export function validStroke({ type, points }: MapFeature) {
  if (!points.length) return false
  if (["place", "text", "mountain", "forest"].includes(type)) return true
  const [x, y] = points[0]
  const end = points.find(([a, b]) => Math.hypot(a - x, b - y) >= 2)
  if (!end) return false
  if (type !== "region") return true
  return points.some(([a, b]) => Math.abs((a - x) * (end[1] - y) - (b - y) * (end[0] - x)) > 4)
}

type Size = Pick<StoryMap, "width" | "height">
export type Camera = { x: number; y: number; scale: number }
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
export const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

// 坐标都以地图纸张为基准。视口偏移和缩放仅存在于当前组件，不写入笔画或历史。
export function project([x, y]: Point, camera: Camera): Point {
  return [(x - camera.x) / camera.scale, (y - camera.y) / camera.scale]
}

export function zoomAt(camera: Camera, anchor: Point, scale: number): Camera {
  const [x, y] = project(anchor, camera)
  return { x: anchor[0] - x * scale, y: anchor[1] - y * scale, scale }
}

export function onPaper([x, y]: Point, size: Size): Point {
  return [clamp(Math.round(x), 0, size.width), clamp(Math.round(y), 0, size.height)]
}

export function translate(points: Point[], [dx, dy]: Point, size: Size): Point[] {
  // 整体限位，不能让撞边的顶点单独停下，导致图形变形。
  for (const [x, y] of points) {
    dx = clamp(dx, -x, size.width - x)
    dy = clamp(dy, -y, size.height - y)
  }
  return points.map(([x, y]) => [x + dx, y + dy])
}

export function trace(points: Point[], closed: boolean) {
  if (points.length < 2) return ""
  let path = `M${points[0]}`
  const count = points.length
  for (let i = 0; i < (closed ? count : count - 1); i++) {
    const a = points[i]
    const b = points[(i + 1) % count]
    const before = points[i - 1] ?? (closed ? points[count - 1] : a)
    const after = points[i + 2] ?? (closed ? points[(i + 2) % count] : b)
    const c1 = a.map((n, j) => n + (b[j] - before[j]) / 6)
    const c2 = b.map((n, j) => n - (after[j] - a[j]) / 6)
    path += ` C${c1} ${c2} ${b}`
  }
  return closed ? `${path} Z` : path
}

// 笔刷沿弧长采样，不依赖指针事件频率；移动或重开地图时树木和山峰不会随机跳动。
export function stamps(points: Point[], step: number) {
  if (!points.length) return []
  const result = [points[0]]
  let next = step
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const length = distance(a, b)
    while (next <= length) {
      result.push([a[0] + (b[0] - a[0]) * next / length, a[1] + (b[1] - a[1]) * next / length])
      next += step
    }
    next -= length
  }
  return result
}

// 只替换被编辑的图层和要素，未变的点列跨版本共享。底图仅在替换/清除时进栈，
// 避免异步加载完成前画下的笔画在撤销时清掉原有底图。
export type Frame = { map: StoryMap; asset?: string | null }
export class MapHistory {
  past: Frame[] = []
  future: Frame[] = []
  private group?: string

  record(previous: Frame, group?: string) {
    if (!group || this.group !== group) this.past.push(previous)
    this.group = group
    this.future.length = 0
    if (this.past.length > 60) this.past.shift()
    if (previous.asset && this.past.filter(item => item.asset).length > 4) {
      this.past.splice(0, this.past.findIndex(item => item.asset) + 1)
    }
  }

  endGroup() {
    this.group = undefined
  }

  step(current: Frame, redo = false) {
    const [from, to] = redo ? [this.future, this.past] : [this.past, this.future]
    const next = from.pop()
    if (!next) return
    this.endGroup()
    to.push(next.asset === undefined ? { map: current.map } : current)
    return next
  }
}
