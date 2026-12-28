<script setup lang="ts">
import { computed } from "vue"
import { stamps, trace, type MapFeature } from "./model"

const props = defineProps<{ feature: MapFeature; prefix: string; width: number; height: number }>()
const type = computed(() => props.feature.type)
const path = computed(() => trace(props.feature.points, type.value === "region"))
const marks = computed(() => stamps(props.feature.points, type.value === "forest" ? 19 : 36))
const label = computed(() => {
  const points = props.feature.points
  const [x, y] = points[Math.floor(points.length / 2)]
  const centered = type.value !== "place" && type.value !== "text"
  const left = x > props.width * .68
  const offset = type.value === "place" ? 19 : 0
  return {
    x: centered ? x : x + (left ? -offset : offset),
    y: Math.min(props.height - 10, Math.max(24, y - (centered ? 16 : 0))),
    "text-anchor": centered ? "middle" : left ? "end" : "start",
  }
})
</script>

<template>
  <g v-if="feature.points.length" :data-feature="feature.id" :class="['ink-shape', `ink-${type}`]"
    stroke-linecap="round" stroke-linejoin="round">
    <template v-if="type === 'mountain' || type === 'forest'">
      <use v-for="([x, y], i) in marks" :key="i" :href="`#${prefix}-${type}`"
        :transform="`translate(${x} ${y + (i * 7 % 11) - 5}) scale(${0.8 + (i * 13 % 19) / 40})`" />
      <path :d="path" fill="none" stroke="transparent" stroke-width="32" />
    </template>
    <g v-else-if="type === 'place'" :transform="`translate(${feature.points[0]})`">
      <circle r="14" fill="var(--sheet)" stroke="currentColor" stroke-width="2" />
      <path d="M0 -10 9 0 0 10 -9 0Z" fill="currentColor" />
      <circle r="3" fill="var(--sheet)" />
    </g>
    <template v-else-if="type !== 'text'">
      <path :d="path" :fill="type === 'region' ? 'currentColor' : 'none'" fill-opacity=".2"
        stroke="currentColor" :stroke-width="type === 'river' ? 9 : type === 'road' ? 7 : 4"
        :stroke-dasharray="type === 'route' ? '12 9' : undefined"
        :marker-end="type === 'route' ? `url(#${prefix}-arrow)` : undefined" />
      <path v-if="type === 'river' || type === 'road'" :d="path" fill="none" stroke="var(--sheet)"
        :stroke-opacity="type === 'river' ? .35 : .88" :stroke-width="type === 'river' ? 2 : 3" />
      <path :d="path" fill="none" stroke="transparent" stroke-width="16" vector-effect="non-scaling-stroke" />
    </template>
    <text v-if="feature.label || type === 'text'" v-bind="label" dominant-baseline="central"
      :font-size="type === 'text' ? 34 : 26" fill="var(--ink)" stroke="var(--sheet)" stroke-width="6"
      paint-order="stroke" font-family="var(--serif)" font-weight="600">{{ feature.label || '文字' }}</text>
  </g>
</template>

<style scoped>
.ink-shape { color: var(--ink); }
.ink-forest { color: color-mix(in srgb, #527762 70%, var(--ink)); }
.ink-river { color: color-mix(in srgb, #48889b 76%, var(--ink)); }
.ink-road { color: color-mix(in srgb, #b08b6e 68%, var(--ink)); }
.ink-region { color: color-mix(in srgb, #8b9d83 62%, var(--ink)); }
.ink-route, .ink-place { color: var(--seal); }
</style>
