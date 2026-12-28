<script setup lang="ts">
import { computed } from "vue"
import AppIcon from "../../components/ui/AppIcon.vue"
import UiTooltip from "../../components/ui/UiTooltip.vue"
import { VIEWS, type ViewId } from "../../domain/types"
import { useWorkspace } from "../../stores/workspace"

const props = defineProps<{ view: ViewId; meta: string }>()

const store = useWorkspace()
const page = computed(() => store.navigation.find(item => item.id === props.view))
const dependencies: Partial<Record<ViewId, ViewId[]>> = {
  graph: ["characters"], arcs: ["timeline"], reader: ["chapters"],
  foreshadowing: ["chapters"], maps: ["world", "chapters"], world: ["characters", "chapters"],
}
const missing = computed(() => VIEWS.filter(view =>
  dependencies[props.view]?.includes(view.id) && !store.enabled(view.id),
).map(view => view.label))
</script>

<template>
  <header v-if="page" class="ws-head">
    <div class="ws-title">
      <span class="folio">{{ page.folio }}</span>
      <div class="ws-title-text">
        <UiTooltip :label="page.blurb" placement="bottom">
          <span class="ws-title-row">
            <h1>{{ page.label }}</h1>
            <span class="ws-tip-icon" aria-hidden="true">
              <AppIcon name="help" :size="14" />
            </span>
          </span>
        </UiTooltip>
      </div>
    </div>
    <div class="page-actions">
      <button v-if="missing.length" type="button" class="linkish" @click="store.showModules()">
        去启用{{ missing.join("、") }}
      </button>
      <p class="ws-meta">{{ meta }}</p>
    </div>
  </header>
</template>

<style scoped>
.page-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: end; gap: 8px 16px; }
.page-actions .linkish { font-size: 13px; }
</style>