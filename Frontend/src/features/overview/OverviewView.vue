<script setup lang="ts">
import { computed } from "vue"
import { SlidersHorizontal } from "lucide-vue-next"
import { useWorkspace } from "../../stores/workspace"
import PageHead from "../shell/PageHead.vue"
import OverviewShortcutGrid from "./OverviewShortcutGrid.vue"
import OverviewStats from "./OverviewStats.vue"
import { buildOverviewStats, type OverviewShortcut } from "./overviewHelpers"

const store = useWorkspace()

const stats = computed(() =>
  buildOverviewStats({
    characters: store.characters.length,
    relations: store.relations.length,
    events: store.events.length,
    chapters: store.chapters,
  }).filter(stat => store.enabled(stat.view)),
)

const shortcuts = computed(() => ([
  { view: "characters", label: "人物", count: store.characters.length, hint: "新建档案", run: () => store.createCharacter() },
  { view: "graph", label: "关系", count: store.relations.length, hint: "建立关系", run: () => store.beginRelation() },
  { view: "timeline", label: "事件", count: store.events.length, hint: "新建事件", run: () => store.createEvent() },
  { view: "chapters", label: "章节", count: store.chapters.length, hint: "新建章节", run: () => store.createChapter() },
  { view: "arcs", label: "故事线", count: store.arcs.length, hint: "新建故事线", run: () => store.createArc() },
  { view: "timeline", label: "时间线", count: store.events.length, hint: "浏览顺序", run: () => store.select(null, "timeline") },
  { view: "notes", label: "笔记", count: store.notes.length, hint: "记录灵感", run: () => store.createNote() },
  { view: "reader", label: "翻阅", count: store.chapters.length, hint: "阅读全书", run: () => store.select(null, "reader") },
  { view: "world", label: "世界设定", count: store.worlds.length, hint: "新建设定", run: () => store.openStudio("world") },
  { view: "maps", label: "地图设计", count: store.maps.length, hint: "新建地图", run: () => store.openStudio("map") },
  { view: "foreshadowing", label: "伏笔追踪", count: store.threads.length, hint: "埋下伏笔", run: () => store.openStudio("thread") },
] satisfies OverviewShortcut[]).filter(item => store.enabled(item.view)))
</script>

<template>
  <PageHead view="overview" meta="本机项目" />
  <div class="overview-intro">
    <p class="lede">{{ store.project?.description || "打开右上角详情，填写作品简介。" }}</p>
    <button class="btn" type="button" @click="store.showModules()"><SlidersHorizontal :size="15" />项目板块</button>
  </div>
  <OverviewStats v-if="stats.length" :items="stats" />
  <p v-if="store.enabled('timeline') && store.enabled('chapters') && store.narrativeMismatch" class="lede timeline-note">{{ store.narrativeMismatch }}</p>
  <OverviewShortcutGrid v-if="shortcuts.length" :items="shortcuts" @run="shortcuts[$event]?.run()" />
  <p v-else class="empty">从「项目板块」选择章节、人物或其他创作工具。</p>
</template>