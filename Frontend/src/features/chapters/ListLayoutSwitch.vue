<script setup lang="ts">
import { LayoutGrid, List } from "lucide-vue-next"

defineProps<{ label: string; compactLabel: string }>()
const compact = defineModel<boolean>({ required: true })
</script>

<template>
  <div class="layout-switch" role="group" :aria-label="label">
    <button type="button" :aria-pressed="!compact" @click="compact = false">
      <LayoutGrid :size="15" aria-hidden="true" />卡片
    </button>
    <button type="button" :aria-pressed="compact" @click="compact = true">
      <List :size="16" aria-hidden="true" />{{ compactLabel }}
    </button>
  </div>
</template>

<style scoped>
.layout-switch {
  display: inline-flex;
  margin-inline-start: auto;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 11px;
  background: color-mix(in srgb, var(--wash) 65%, var(--sheet));
}
button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 10px;
  height: 30px;
  font-size: 14px;
  color: var(--muted);
  white-space: nowrap;
  background: transparent;
  border: none;
  border-radius: 7px;
  transition: background-color 160ms ease, color 160ms ease;
}
button:hover { color: var(--ink); }
button[aria-pressed="true"] { color: var(--seal); background: var(--sheet); box-shadow: var(--shadow); }
</style>
