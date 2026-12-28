import {
  distance, editable, erase, locate, names, onPaper, putFeature, translate,
  type MapFeature, type Point, type StoryMap, type Tool,
} from "./model"

type Stroke = {
  mode: "draw" | "move" | "reshape"
  layer: string
  start: Point
  origin: MapFeature
  preview: MapFeature
  vertex?: number
}
export type Gesture = Stroke | { mode: "erase"; ids: Set<string> }

export function begin(map: StoryMap, layer: string, tool: Exclude<Tool, "pan">, start: Point, hit = "", vertex?: number): Gesture | null {
  if (tool === "erase") return { mode: "erase", ids: new Set(hit ? [hit] : []) }
  if (tool === "select") {
    const item = locate(map, hit)
    if (!item || !editable(item.layer)) return null
    return {
      mode: vertex === undefined ? "move" : "reshape", vertex, layer: item.layer.id,
      origin: item.feature, preview: item.feature, start,
    }
  }
  if (!editable(map.layers.find(item => item.id === layer))) return null
  const origin: MapFeature = {
    id: crypto.randomUUID(), type: tool, points: [start],
    label: tool === "place" || tool === "text" ? names[tool] : "",
  }
  return { mode: "draw", start, layer, origin, preview: origin }
}

// 指针移动只更新临时笔画；取消、失去捕获、切换地图时丢弃即可。
export function advance(map: StoryMap, gesture: Gesture, position: Point, hit = "", finish = false) {
  if (gesture.mode === "erase") {
    if (hit) gesture.ids.add(hit)
    return
  }
  const { origin, start, vertex } = gesture
  const point = onPaper(position, map)
  let points: Point[]
  if (gesture.mode === "move") {
    points = translate(origin.points, [point[0] - start[0], point[1] - start[1]], map)
  } else if (gesture.mode === "reshape") {
    // 从手柄边缘按下也保留抓取偏移，点选节点不能产生细小位移或额外保存。
    points = origin.points.map((p, i) => i === vertex
      ? onPaper([p[0] + point[0] - start[0], p[1] + point[1] - start[1]], map)
      : p)
  } else if (origin.type === "place" || origin.type === "text") {
    points = [point]
  } else {
    points = gesture.preview.points
    if (distance(point, points[points.length - 1]) < (finish ? 2 : 13)) return
    points = [...points, point]
  }
  gesture.preview = { ...origin, points }
}

export function complete(map: StoryMap, gesture: Gesture) {
  if (gesture.mode === "erase") return erase(map, gesture.ids)
  const { origin, preview, layer, mode } = gesture
  if (mode !== "draw" && origin.points.every((p, i) => !distance(p, preview.points[i]))) return map
  return putFeature(map, layer, preview)
}
