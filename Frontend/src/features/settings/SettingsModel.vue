<script setup lang="ts">
import { SlidersHorizontal } from "lucide-vue-next"
</script>

<template>
  <section class="model-settings" aria-labelledby="model-title">
    <header class="model-heading">
      <h2 id="model-title">模型</h2>
    </header>
    <div class="model-notice">
      <span class="model-icon" aria-hidden="true"><SlidersHorizontal :size="23" :stroke-width="1.55" /></span>
      <div>
        <p class="model-status">功能待开发</p>
        <p class="model-hint">当前版本没有模型配置，也不会调用模型。</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.model-settings { max-width: 760px; color: var(--ink); }
.model-heading { padding-block: 4px 14px; border-bottom: 1px solid var(--line); }
.model-heading h2 { margin: 0; font: 600 26px/1.2 var(--serif); }
.model-notice {
  display: flex; align-items: center; gap: 14px; width: fit-content; max-width: 100%; margin-top: 20px;
  padding: 15px 20px 15px 14px; border: 1px solid var(--line); border-inline-start: 2px solid var(--seal);
  border-radius: 4px var(--radius) var(--radius) 4px; background: var(--sheet);
}
.model-icon {
  width: 40px; height: 40px; flex: none; display: grid; place-items: center; border-radius: 10px;
  color: var(--seal); background: color-mix(in srgb, var(--seal) 9%, var(--sheet));
}
.model-status { margin: 0; font-size: 15px; font-weight: 600; }
.model-hint { margin: 4px 0 0; color: var(--muted); font-size: 13px; }
</style>
