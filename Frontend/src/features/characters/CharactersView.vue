<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { Plus, RotateCcw, Search } from "lucide-vue-next"
import SwSelect from "../../components/ui/SwSelect.vue"
import { useWorkspace } from "../../stores/workspace"
import ListLayoutSwitch from "../chapters/ListLayoutSwitch.vue"
import { navigateList, useCompactList } from "../chapters/projectList"
import PageHead from "../shell/PageHead.vue"
import { useWorkspaceMenu } from "../shell/workspaceContextMenu"
import CharacterCard from "./CharacterCard.vue"
import { filterCharacters, filterChoices } from "./characterHelpers"

const store = useWorkspace()
const menu = useWorkspaceMenu()

const compact = useCompactList("characters", () => store.project?.id)
const rows = computed(() => filterCharacters(store.characters, store.statusFilter, store.characterFilter, store.roleFilter))
const current = computed(() => store.selection?.kind === "character" ? store.selection.id : undefined)
const tabStop = computed(() => rows.value.find(row => row.id === current.value)?.id ?? rows.value[0]?.id)
const filtering = computed(() => !!(store.characterFilter || store.roleFilter || store.statusFilter))
const statusOptions = computed(() => filterChoices("全部状态",
  [...store.vocab.characterStatus, ...store.characters.map(person => person.status)], store.statusFilter))
const roleOptions = computed(() => filterChoices("全部身份",
  store.characters.map(person => person.role), store.roleFilter))
const hiddenNewId = ref("")
watch(() => store.createdTarget, target => {
  if (target?.kind === "character" && !rows.value.some(row => row.id === target.id)) {
    hiddenNewId.value = target.id
  }
}, { immediate: true })
watch([rows, () => store.selection], ([visible, selection]) => {
  if (selection?.id !== hiddenNewId.value || visible.some(row => row.id === hiddenNewId.value)) hiddenNewId.value = ""
})

function showNewCharacter() {
  const id = hiddenNewId.value
  store.clearCharacterFilters()
  store.createdTarget = { kind: "character", id }
}

function onGridKey(event: KeyboardEvent) {
  navigateList(event, rows.value.map(row => row.id), 1, id => store.select({ kind: "character", id }))
}
</script>

<template>
  <PageHead view="characters" :meta="`${rows.length} / ${store.characters.length} 人`" />
  <div class="character-tools">
    <button class="btn primary" type="button" @click="store.createCharacter()"><Plus :size="16" />新增人物</button>
    <label class="workbench-search">
      <Search :size="16" />
      <input v-model="store.characterFilter" type="search" placeholder="搜索姓名或别名" aria-label="按姓名或别名筛选">
    </label>
    <div class="character-filters">
      <SwSelect id="character-role-filter" v-model="store.roleFilter" :options="roleOptions" aria-label="按身份筛选" />
      <SwSelect id="character-status-filter" v-model="store.statusFilter" :options="statusOptions" aria-label="按状态筛选" />
      <button type="button" class="clear-filters" :disabled="!filtering" aria-label="清空筛选" @click="store.clearCharacterFilters()">
        <RotateCcw :size="15" />清空
      </button>
    </div>
    <ListLayoutSwitch v-model="compact" label="人物展示方式" compact-label="名册" />
  </div>
  <div v-if="hiddenNewId" class="filtered-creation" role="status" :data-id="hiddenNewId">
    新增人物不符合当前筛选条件。
    <button class="linkish" type="button" @click="showNewCharacter">清空筛选并查看</button>
  </div>
  <p v-if="!rows.length && !hiddenNewId" class="empty" role="status">
    {{ store.characters.length ? "没有符合当前筛选条件的人物。" : "还没有人物，点击「新增人物」创建第一份档案。" }}
  </p>
  <div
    v-if="rows.length"
    :class="compact ? 'character-roster' : 'char-grid'"
    role="group"
    :aria-label="compact ? '人物名册' : '人物列表'"
    @keydown="onGridKey"
  >
    <div v-if="compact" class="roster-heading" aria-hidden="true">
      <span>姓名</span>
      <span class="roster-aliases">别名</span>
      <span>身份</span>
      <span>状态</span>
      <span class="roster-goal">目标</span>
    </div>
    <CharacterCard
      v-for="character in rows"
      :key="character.id"
      :data-id="character.id"
      :character="character"
      :compact="compact"
      :tabindex="tabStop === character.id ? 0 : -1"
      :selected="current === character.id"
      aria-keyshortcuts="Shift+F10"
      @contextmenu="menu.entity($event, 'character', character.id)"
      @select="store.select({ kind: 'character', id: character.id })"
    />
  </div>
</template>