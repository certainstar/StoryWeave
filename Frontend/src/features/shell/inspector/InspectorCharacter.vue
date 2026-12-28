<script setup lang="ts">
import { onMounted, useTemplateRef, watch } from "vue"
import type { Character } from "../../../domain/types"
import { applyAliases, nameOf, relationsOf } from "./inspectorForm"
import { useWorkspace } from "../../../stores/workspace"
import { useInspector } from "../inspectorContext"
import StudioBacklinks from "../../world/StudioBacklinks.vue"
import VocabField from "../../../components/ui/VocabField.vue"
import InspectorDateField from "./InspectorDateField.vue"
import InspectorDelete from "./InspectorDelete.vue"

const { character } = defineProps<{ character: Character }>()
const store = useWorkspace()
const inspector = useInspector()
const nameInput = useTemplateRef("nameInput")

function focusNewName() {
  if (!character.id) nameInput.value?.focus({ preventScroll: true })
}
onMounted(focusNewName)
watch(() => store.inspectorRequest, focusNewName, { flush: "post" })

function scheduleName(event: Event) {
  if (event instanceof InputEvent && event.isComposing) return
  store.scheduleCharacter(character.id)
}

function discard() {
  store.discardCharacterDraft()
  inspector.close()
}
</script>

<template>
  <h2>{{ character.id ? character.name : "新建人物" }}</h2>
  <p v-if="character.id" class="lede">{{ character.status }} · {{ character.role || "未填写身份" }}</p>
  <p v-else class="lede">填写姓名后自动建档。</p>
  <label class="field-label" for="character-name">姓名</label>
  <input id="character-name" ref="nameInput" v-model="character.name" type="text" required
    placeholder="输入人物姓名" @input="scheduleName">
  <label class="field-label">别名</label>
  <input :value="character.aliases.join('、')" type="text" @input="applyAliases(($event.target as HTMLInputElement).value, character, store)">
  <InspectorDateField v-model="character.birthDate" label="生辰" @change="store.scheduleCharacter(character.id)" />
  <label class="field-label">身份</label>
  <input v-model="character.role" type="text" @input="store.scheduleCharacter(character.id)">
  <VocabField
    id="character-status"
    v-model="character.status"
    :vocab-category="character.id ? 'characterStatus' : undefined"
    label="状态"
    variant="inspector"
    placeholder="在场、场外或自定义"
    :options="store.vocab.characterStatus"
    @change="store.scheduleCharacter(character.id)"
  />
  <label class="field-label">外貌</label>
  <textarea v-model="character.appearance" rows="3" @input="store.scheduleCharacter(character.id)"></textarea>
  <label class="field-label">性格</label>
  <textarea v-model="character.personality" rows="3" @input="store.scheduleCharacter(character.id)"></textarea>
  <label class="field-label">目标</label>
  <textarea v-model="character.goal" rows="2" @input="store.scheduleCharacter(character.id)"></textarea>
  <label class="field-label">背景</label>
  <textarea v-model="character.background" rows="3" @input="store.scheduleCharacter(character.id)"></textarea>
  <label class="field-label">备注</label>
  <textarea v-model="character.notes" rows="2" @input="store.scheduleCharacter(character.id)"></textarea>
  <template v-if="character.id">
    <p class="field-label">关系</p>
    <ul v-if="store.enabled('graph')" class="links">
      <li v-for="item in relationsOf(store, character.id)" :key="item.id">
        <button class="linkish" type="button" @click="store.select({ kind: 'relation', id: item.id }, 'graph')">
          {{ item.type }} · {{ nameOf(store, item.sourceId) }} → {{ nameOf(store, item.targetId) }}
        </button>
      </li>
    </ul>
    <button v-else class="linkish" type="button" @click="store.showModules()">前往设置启用关系图</button>
    <StudioBacklinks kind="character" :id="character.id" />
    <InspectorDelete kind="character" :id="character.id" message="删除这个人物会同时移除相关关系。章节和事件会保留，只解除关联。">
      <button v-if="store.enabled('graph')" class="btn" type="button" @click="store.beginRelation(character.id)">建立关系</button>
    </InspectorDelete>
  </template>
  <div v-else class="inspector-actions">
    <button class="btn" type="button" :disabled="store.creatingCharacter" @click="discard">取消新建</button>
  </div>
</template>