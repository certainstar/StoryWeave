<script setup lang="ts">
import { computed } from "vue"
import SwSelect from "../../../components/ui/SwSelect.vue"
import type { Relation } from "../../../domain/types"
import { nameOf } from "./inspectorForm"
import { useWorkspace } from "../../../stores/workspace"
import VocabField from "../../../components/ui/VocabField.vue"
import InspectorDelete from "./InspectorDelete.vue"

defineProps<{ relation: Relation }>()
const store = useWorkspace()
const people = computed(() => store.characters.map(person => ({
  value: person.id, label: person.name, detail: person.role,
})))
</script>

<template>
  <h2>{{ relation.type }}</h2>
  <p class="lede">{{ nameOf(store, relation.sourceId) }} → {{ nameOf(store, relation.targetId) }}</p>
  <label class="field-label" for="edge-source">起点</label>
  <SwSelect id="edge-source" v-model="relation.sourceId" :options="people" aria-label="起点"
    @update:model-value="store.scheduleRelation(relation.id)" />
  <label class="field-label" for="edge-target">终点</label>
  <SwSelect id="edge-target" v-model="relation.targetId" :options="people" aria-label="终点"
    @update:model-value="store.scheduleRelation(relation.id)" />
  <VocabField
    id="relation-type"
    v-model="relation.type"
    vocab-category="relationTypes"
    label="类型"
    variant="inspector"
    :options="store.vocab.relationTypes"
    @change="store.scheduleRelation(relation.id)"
  />
  <VocabField
    id="relation-span"
    v-model="relation.span"
    vocab-category="relationSpans"
    label="区间"
    variant="inspector"
    :options="store.vocab.relationSpans"
    @change="store.scheduleRelation(relation.id)"
  />
  <label class="field-label">说明</label>
  <textarea v-model="relation.description" rows="4" @input="store.scheduleRelation(relation.id)"></textarea>
  <label class="check">
    <input v-model="relation.directional" type="checkbox" @change="store.scheduleRelation(relation.id)">
    <span>有方向</span>
  </label>
  <InspectorDelete kind="relation" :id="relation.id" message="只删除这条关系，两个人物都会保留。" />
</template>