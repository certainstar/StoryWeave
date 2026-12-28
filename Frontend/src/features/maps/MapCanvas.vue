<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, useId, useTemplateRef, watch } from "vue"
import { Maximize2, Minus, Plus } from "lucide-vue-next"
import InkShape from "./InkShape.vue"
import { advance, begin, complete, type Gesture } from "./drawing"
import {
  clamp, editable, locate, onPaper, project, putFeature, translate, zoomAt,
  type Camera, type Point, type StoryMap, type Tool,
} from "./model"

const props = defineProps<{ map: StoryMap; tool: Tool; layer: string; selected: string; asset: string | null }>()
const emit = defineEmits<{
  change: [map: StoryMap]
  select: [id: string, edit?: boolean]
  notice: [text: string]
}>()
const prefix = useId()
const viewport = useTemplateRef("viewport")
const camera = ref<Camera>({ x: 0, y: 0, scale: 1 })
const fitScale = ref(1)
const zoomPercent = computed(() => Math.round(camera.value.scale / fitScale.value * 100))
const size = ref({ width: 0, height: 0 })
const center = computed<Point>(() => [size.value.width / 2, size.value.height / 2])
const gesture = ref<Gesture | null>(null)
const pointer = shallowRef<number | null>(null)
const pan = shallowRef<Point | null>(null)
const space = ref(false)
const cursor = ref<Point | null>(null)
const moving = computed(() => props.tool === "pan" || space.value || !!pan.value)
const focus = computed(() => props.selected ? locate(props.map, props.selected) : null)
const preview = computed(() => gesture.value && gesture.value.mode !== "erase" ? gesture.value.preview : null)
const selection = computed(() => props.tool === "select" && focus.value && editable(focus.value.layer)
  ? preview.value ?? focus.value.feature : null)
// 缩小时抽稀节点，保留手柄之间可拖动整条线的空隙；放大后可逐点调整。
const vertices = computed(() => {
  const points = selection.value?.points ?? []
  const stride = Math.max(1, Math.ceil(1.4 / camera.value.scale))
  return points.map(([x, y], index) => ({ x, y, index }))
    .filter(({ index }) => index % stride === 0 || index === points.length - 1)
})
const empty = computed(() => !props.asset && !props.map.layers.some(layer => layer.features.length))

function fit(point?: Point) {
  const [x, y] = center.value
  const { width, height } = props.map
  fitScale.value = Math.max(.01, Math.min((2 * x - 32) / width, (2 * y - 32) / height))
  const scale = fitScale.value * (point ? 2.5 : 1)
  const [a, b] = point ?? [width / 2, height / 2]
  camera.value = { x: x - a * scale, y: y - b * scale, scale }
}

function zoom(factor: number, anchor = center.value) {
  if (pointer.value !== null) return
  const scale = clamp(camera.value.scale * factor, fitScale.value * .4, fitScale.value * 12)
  camera.value = zoomAt(camera.value, anchor, scale)
}

function resize() {
  if (!viewport.value) return
  const { clientWidth: width, clientHeight: height } = viewport.value
  const oldCenter = project(center.value, camera.value)
  const percent = zoomPercent.value
  const initialized = size.value.width > 0
  size.value = { width, height }
  fit()
  if (initialized && percent !== 100) {
    const scale = fitScale.value * percent / 100
    camera.value = { x: width / 2 - oldCenter[0] * scale, y: height / 2 - oldCenter[1] * scale, scale }
  }
}

let observer: ResizeObserver
onMounted(() => {
  resize()
  observer = new ResizeObserver(resize)
  observer.observe(viewport.value!)
  window.addEventListener("blur", reset)
})
onUnmounted(() => {
  observer.disconnect()
  window.removeEventListener("blur", reset)
})

function reset() {
  space.value = false
  pointer.value = null
  pan.value = cursor.value = gesture.value = null
}
watch(() => props.tool, reset)
watch(() => props.map, reset)
watch(() => [props.map.width, props.map.height] as const, ([w, h], [prevW, prevH]) => {
  if (w !== prevW || h !== prevH) fit()
})
defineExpose({
  reset,
  locate(point: Point) { reset(); resize(); fit(point) },
  focus() { viewport.value?.focus({ preventScroll: true }) },
})

function local(event: MouseEvent): Point {
  const rect = viewport.value!.getBoundingClientRect()
  return [event.clientX - rect.left, event.clientY - rect.top]
}
function hitAt(event: PointerEvent) {
  return document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-feature]")?.getAttribute("data-feature") ?? ""
}
function start(point: Point, hit = "", vertex?: number) {
  if (props.tool === "pan") return
  gesture.value = begin(props.map, props.layer, props.tool, point, hit, vertex)
  if (props.tool === "select") emit("select", hit)
  else if (!gesture.value) emit("notice", "请先选择可见、未锁定且不透明度大于零的图层。")
}
function down(event: PointerEvent) {
  if (pointer.value !== null || (event.button !== 0 && event.button !== 1)) return
  const root = viewport.value!
  root.focus({ preventScroll: true })
  cursor.value = gesture.value = null
  const [x, y] = local(event)
  if (moving.value || event.button === 1) {
    pan.value = [x - camera.value.x, y - camera.value.y]
  } else {
    const raw = project([x, y], camera.value)
    const target = event.target as Element
    const vertex = target.getAttribute("data-vertex")
    const hit = target.closest("[data-feature]")?.getAttribute("data-feature") ?? ""
    if (!hit && (raw[0] < 0 || raw[1] < 0 || raw[0] > props.map.width || raw[1] > props.map.height)) return
    start(onPaper(raw, props.map), hit, vertex === null ? undefined : Number(vertex))
    if (!gesture.value) return
  }
  pointer.value = event.pointerId
  root.setPointerCapture(event.pointerId)
}
function move(event: PointerEvent, finish = false) {
  if (pointer.value !== event.pointerId) return
  const [x, y] = local(event)
  if (pan.value) {
    camera.value.x = x - pan.value[0]
    camera.value.y = y - pan.value[1]
  } else if (gesture.value) {
    advance(props.map, gesture.value, project([x, y], camera.value), gesture.value.mode === "erase" ? hitAt(event) : "", finish)
  }
}
function commit() {
  const action = gesture.value
  gesture.value = null
  if (!action) return
  const next = complete(props.map, action)
  if (next === props.map) {
    if (action.mode === "draw") emit("notice", "请拖动绘制线条，区域需要至少三个不共线的点。")
    return
  }
  emit("change", next)
  if (action.mode === "erase") emit("select", "")
  if (action.mode === "draw") {
    const feature = action.preview
    emit("select", feature.id, feature.type === "text" || feature.type === "place")
  }
}
function up(event: PointerEvent) {
  if (pointer.value !== event.pointerId) return
  move(event, true)
  pointer.value = pan.value = null
  commit()
}
function key(event: KeyboardEvent) {
  if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
  const direction: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
  if (event.key === " ") space.value = true
  else if (event.key === "0") fit()
  else if (event.key === "+" || event.key === "=") zoom(1.25)
  else if (event.key === "-") zoom(.8)
  else if (event.key === "Escape") { reset(); emit("select", "") }
  else if (direction[event.key] && pointer.value === null) {
    const [dx, dy] = direction[event.key]
    const step = event.shiftKey ? 40 : 8
    if (moving.value) {
      camera.value.x -= dx * step
      camera.value.y -= dy * step
    } else if (selection.value && focus.value) {
      const feature = selection.value
      const points = translate(feature.points, [dx * step, dy * step], props.map)
      if (points.some(([x, y], i) => x !== feature.points[i][0] || y !== feature.points[i][1])) {
        emit("change", putFeature(props.map, focus.value.layer.id, { ...feature, points }))
      }
    } else {
      const [x, y] = cursor.value ?? project(center.value, camera.value)
      cursor.value = onPaper([x + dx * step, y + dy * step], props.map)
      if (gesture.value) advance(props.map, gesture.value, cursor.value, "", true)
    }
  } else if (event.key === "Enter" && pointer.value === null && !event.repeat) {
    if (props.tool === "select" && props.selected) emit("select", props.selected, true)
    else if (gesture.value) commit()
    else if (!["select", "pan", "erase"].includes(props.tool)) {
      cursor.value ??= onPaper(project(center.value, camera.value), props.map)
      start(cursor.value)
      if (props.tool === "place" || props.tool === "text") commit()
    }
  } else return
  event.preventDefault()
}
</script>

<template>
  <div class="drawing-board">
    <div ref="viewport" class="map-viewport" tabindex="0" aria-label="地图画布，方向键移动，回车落笔和收笔，空格拖动平移，正负号缩放"
      :class="{ panning: pan, moving, selecting: tool === 'select', erasing: tool === 'erase' }"
      @pointerdown.prevent="down" @pointermove="move($event)" @pointerup="up"
      @lostpointercapture="pointer === $event.pointerId && reset()"
      @pointercancel="pointer === $event.pointerId && reset()"
      @wheel.prevent="zoom(Math.exp(clamp(-$event.deltaY * .002, -.5, .5)), local($event))"
      @keydown="key" @keyup.space="space = false" @blur="reset" @contextmenu.prevent.stop>
      <svg width="100%" height="100%" aria-hidden="true">
        <defs>
          <pattern :id="`${prefix}-paper`" width="150" height="122" patternUnits="userSpaceOnUse">
            <path d="M13 19l11 1m32 26 6 -2m49 61 12 -1M7 76l7 2m105 -52 10 1M35 95l4 -1m49 -34 5 1"
              fill="none" stroke="var(--ink)" stroke-opacity=".05" />
          </pattern>
          <marker :id="`${prefix}-arrow`" markerWidth="5" markerHeight="5" refX="4.5" refY="2.5" orient="auto">
            <path d="M0 0 5 2.5 0 5 1.4 2.5Z" fill="var(--seal)" />
          </marker>
          <g :id="`${prefix}-mountain`" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M-32 15 -24 7 -16 -5 -10 0 -2 -22 1 -25 14 -1 18 -7 31 14" fill="var(--sheet)" />
            <path d="M1 -24 14 -1 9 -5 17 10 7 3 3 8 6 -2 0 -11Z" fill="currentColor" opacity=".32" stroke="none" />
            <path d="M-23 15 -17 10 -11 2 M-14 13 -7 5 -1 -12 M-5 9 0 2 M12 0 21 14 M18 -5 21 5 26 11 M-30 20 -6 17 7 18 M12 18 25 19"
              stroke-width="1.2" opacity=".72" />
          </g>
          <g :id="`${prefix}-forest`" stroke="currentColor" fill="none" stroke-width="1.7">
            <path d="M-1 -17 -9 -5 -6 -6 -13 5 -8 3 -16 12 -1 9 13 12 7 2 11 4 4 -7 7 -5Z" fill="var(--sheet)" />
            <path d="M0 -15 9 3 5 1 11 10 1 8Z" fill="currentColor" stroke="none" opacity=".4" />
            <path d="M0 -9 0 16 M-6 1 0 -5 M-8 8 0 2 5 6 M-6 17 6 16" />
          </g>
        </defs>
        <g :transform="`translate(${camera.x} ${camera.y}) scale(${camera.scale})`">
          <svg :width="map.width" :height="map.height" overflow="hidden">
            <rect width="100%" height="100%" class="rice-paper" />
            <rect width="100%" height="100%" :fill="`url(#${prefix}-paper)`" pointer-events="none" />
            <image v-if="asset" :href="asset" width="100%" height="100%" preserveAspectRatio="xMidYMid meet"
              pointer-events="none" @error="emit('notice', '无法显示底图，请检查原图或重新导入。')" />
            <g v-for="item in map.layers" :key="item.id" :opacity="item.opacity"
              :display="item.visible && item.opacity > 0 ? undefined : 'none'" :pointer-events="item.locked ? 'none' : 'auto'">
              <template v-for="feature in item.features" :key="feature.id">
                <InkShape v-if="gesture?.mode !== 'erase' || !gesture.ids.has(feature.id)"
                  :feature="preview?.id === feature.id ? preview : feature" :prefix="prefix" :width="map.width" :height="map.height" />
              </template>
              <InkShape v-if="gesture?.mode === 'draw' && gesture.layer === item.id" :feature="gesture.preview"
                :prefix="prefix" :width="map.width" :height="map.height" />
            </g>
          </svg>
          <g v-if="selection" :data-feature="selection.id" stroke="var(--seal)" :stroke-width="1.5 / camera.scale">
            <polyline :points="selection.points.join(' ')" fill="none" :stroke-dasharray="`${4 / camera.scale}`" pointer-events="none" />
            <template v-if="selection.points.length > 1">
              <circle v-for="{ x, y, index } in vertices" :key="index" :data-vertex="index" class="vertex"
                :cx="x" :cy="y" :r="5 / camera.scale" fill="var(--sheet)" />
            </template>
            <circle v-else :cx="selection.points[0][0]" :cy="selection.points[0][1]" :r="19 + 5 / camera.scale"
              fill="none" :stroke-dasharray="`${4 / camera.scale}`" />
          </g>
          <circle v-if="cursor" :cx="cursor[0]" :cy="cursor[1]" :r="6 / camera.scale"
            fill="none" stroke="var(--seal)" stroke-width="2" vector-effect="non-scaling-stroke" pointer-events="none" />
        </g>
      </svg>
      <div v-if="empty && !gesture && !cursor && tool === 'select'" class="canvas-hint">
        选择画笔开始绘制，或导入底图
      </div>
    </div>
    <div class="zoom-controls">
      <button title="缩小 (-)" aria-label="缩小" :disabled="zoomPercent <= 40" @click="zoom(.8)"><Minus /></button>
      <button class="zoom-value" title="适应画布 (0)" @click="fit()">{{ zoomPercent }}%</button>
      <button title="放大 (+)" aria-label="放大" :disabled="zoomPercent >= 1200" @click="zoom(1.25)"><Plus /></button>
      <button title="适应画布 (0)" aria-label="适应画布" @click="fit()"><Maximize2 /></button>
    </div>
  </div>
</template>

<style scoped>
.drawing-board {
  position: relative;
  min-width: 0;
  min-height: 0;
  background: radial-gradient(circle, var(--line) .9px, transparent 1px) 0 0 / 16px 16px, var(--paper);
}
.map-viewport {
  position: absolute;
  inset: 0;
  user-select: none;
  -webkit-user-select: none;
  touch-action: none;
  cursor: crosshair;
}
.map-viewport > svg { display: block; }
.map-viewport.selecting { cursor: default; }
.selecting :deep([data-feature]) { cursor: move; }
.selecting .vertex { cursor: crosshair; }
.vertex:hover { fill: var(--seal); }
.map-viewport.erasing { cursor: cell; }
.map-viewport.moving, .map-viewport.moving :deep([data-feature]) { cursor: grab; }
.map-viewport.panning, .map-viewport.panning :deep([data-feature]) { cursor: grabbing; }
.rice-paper { fill: color-mix(in srgb, #e8dcc7 10%, var(--sheet)); stroke: var(--line); stroke-width: 3; }
.canvas-hint {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  padding: 18px;
  text-align: center;
  pointer-events: none;
  font: 16px/1.7 var(--serif);
  color: color-mix(in srgb, var(--muted) 75%, var(--ink));
}
.zoom-controls {
  position: absolute;
  left: 12px;
  bottom: 12px;
  display: flex;
  border: 1px solid var(--line);
  background: color-mix(in srgb, var(--sheet) 92%, transparent);
  border-radius: 16px;
}
.zoom-value { min-width: 58px; font-size: 13px; font-variant-numeric: tabular-nums; }
</style>
