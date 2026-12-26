<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { v4 as uuid } from 'uuid'
import type { ISongInfo } from 'src/types/globals'
import type { AudioEditClip } from '@shared/audioEditTimeline'
import type { ResolvedSongStructureSection } from '@shared/songStructureTimeline'
import { generateCues, type CuePreviewRow } from '@shared/cueGenerator'
import {
  CUE_TEMPLATE_MAX_MEMORY_RULES,
  CUE_TEMPLATE_MAX_NAME,
  createCueRule,
  createCueTemplate,
  type CueTemplate
} from '@shared/cueTemplates'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import confirmDialog from '@renderer/components/confirmDialog'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import {
  cloneCueTemplate,
  isBuiltinCueTemplate,
  useCueTemplates
} from '@renderer/composables/cueTemplates/useCueTemplates'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { t } from '@renderer/utils/translate'
import CueTemplatePreview from './CueTemplatePreview.vue'
import CueTemplateRuleRow from './CueTemplateRuleRow.vue'

const props = defineProps<{
  songs: ISongInfo[]
  templateId: string
  drops?: readonly number[]
  clips?: AudioEditClip[]
  durationSec?: number
  sections?: readonly ResolvedSongStructureSection[]
}>()
const emit = defineEmits<{ close: []; saved: [id: string] }>()

const runtime = useConfirmDialogPresence()
const { templates, defaultId, lastId, saveTemplate, deleteTemplate, setDefaultTemplate } =
  useCueTemplates()
const shell = useTemplateRef<HTMLElement>('shell')
const sheet = useTemplateRef<HTMLElement>('sheet')
const nameField = useTemplateRef<HTMLInputElement>('nameField')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, () => void close())
const message = ref('')
const saveError = ref(false)
const waiting = ref(false)
const memory = ref(false)
const expanded = ref<number | null>(null)
const highlight = ref<number | null>(null)
const song = shallowRef<ISongInfo | undefined>(props.songs[0] ?? runtime.songsArea.songInfoArr[0])
const firstTrack = computed(
  () =>
    props.songs.length > 0 &&
    sameRendererFilePath(props.songs[0].filePath, song.value?.filePath) &&
    props.songs[0].setItemId === song.value?.setItemId
)
const resolve = (id: string) => templates.value.find((item) => item.id === id) ?? templates.value[0]
const initial = resolve(props.templateId || lastId.value)
const sourceId = ref(initial.id)
const draft = ref<CueTemplate>(cloneCueTemplate(initial))
const snapshot = ref(JSON.stringify(initial))
const builtin = computed(() => isBuiltinCueTemplate(draft.value.id))
const dirty = computed(() => JSON.stringify(draft.value) !== snapshot.value)
const rules = computed(() => (memory.value ? draft.value.memory : draft.value.hot))
const selected = computed(() => templates.value.find((item) => item.id === draft.value.id))
const options = computed(() => {
  const items = templates.value.map(({ id, name }) => ({
    value: id,
    label: (id === defaultId.value ? '★ ' : '') + name
  }))
  if (!selected.value)
    items.push({ value: draft.value.id, label: draft.value.name || t('cueEditor.new') })
  return items
})
const invalid = computed(() => {
  const { id, name } = draft.value
  if (!name.trim()) return t('cueEditor.nameRequired')
  if (templates.value.some((item) => item.name.trim() === name.trim() && item.id !== id))
    return t('cueEditor.nameTaken')
  return ''
})

// 本窗口只试算模板本身，不让当前曲目已占用的槽位遮住规则的输出。
const preview = computed(() =>
  song.value
    ? generateCues({
        song: song.value,
        template: draft.value,
        hotCues: [],
        memoryCues: [],
        ...(firstTrack.value
          ? {
              drops: props.drops,
              durationSec: props.durationSec,
              sections: props.sections
            }
          : {})
      })
    : undefined
)
const previewRows = computed(
  () => preview.value?.rows.filter((row) => row.kind === (memory.value ? 'memory' : 'hot')) ?? []
)
const rowsByRule = computed(() => {
  const grouped = new Map<number, CuePreviewRow[]>()
  for (const row of previewRows.value) {
    const rows = grouped.get(row.ruleIndex)
    if (rows) rows.push(row)
    else grouped.set(row.ruleIndex, [row])
  }
  return grouped
})
const skipped = computed(() => previewRows.value.filter((row) => row.status === 'skipped').length)

function changeTab(value: boolean) {
  memory.value = value
  expanded.value = null
  highlight.value = null
  if (sheet.value) sheet.value.scrollTop = 0
}
function load(item: CueTemplate, saved = true) {
  if (saved) sourceId.value = item.id
  draft.value = cloneCueTemplate(item)
  snapshot.value = saved ? JSON.stringify(draft.value) : ''
  changeTab(!item.hot.some((rule) => rule.enabled) && item.memory.length > 0)
}
changeTab(!initial.hot.some((rule) => rule.enabled) && initial.memory.length > 0)

function notify(key: string, error = false) {
  saveError.value = error
  message.value = key ? t('cueEditor.' + key) : ''
}
watch(draft, () => notify(''), { deep: true, flush: 'sync' })

async function confirm(action: string, body: string) {
  if (waiting.value) return false
  waiting.value = true
  try {
    return (
      (await confirmDialog({
        title: t('cueEditor.title'),
        content: [body],
        confirmText: t('cueEditor.' + action),
        destructive: true
      })) === 'confirm'
    )
  } finally {
    waiting.value = false
  }
}
async function mayDiscard() {
  return !dirty.value || confirm('discard', t('cueEditor.confirmDiscard'))
}
async function close() {
  if (waiting.value || !(await mayDiscard())) return
  closeWithAnimation(() => emit('close'))
}
async function switchTemplate(id: unknown) {
  if (typeof id === 'string' && id !== draft.value.id && (await mayDiscard())) load(resolve(id))
}
function copyName(input: string) {
  const base = t('cueEditor.copyName', { name: input.slice(0, CUE_TEMPLATE_MAX_NAME - 10) })
  let candidate = base
  let suffix = 2
  while (templates.value.some((item) => item.name === candidate)) candidate = base + ' ' + suffix++
  return candidate
}
async function create(duplicate: boolean) {
  if (!duplicate && !(await mayDiscard())) return
  const item = duplicate
    ? { ...draft.value, id: uuid(), name: copyName(draft.value.name) }
    : createCueTemplate(uuid(), '')
  load(item, false)
  await nextTick()
  nameField.value?.focus()
  nameField.value?.select()
}
function save() {
  if (!dirty.value || invalid.value) return
  const item = builtin.value
    ? { ...draft.value, name: copyName(draft.value.name), id: uuid() }
    : draft.value
  if (!saveTemplate(item)) return notify('saveError', true)
  const currentTab = memory.value
  load(resolve(item.id))
  changeTab(currentTab)
  notify('saved')
  emit('saved', item.id)
}
function makeDefault() {
  if (!setDefaultTemplate(draft.value.id)) return notify('saveError', true)
  notify('defaultSaved')
  emit('saved', draft.value.id)
}
async function remove() {
  const item = selected.value
  if (
    !item ||
    builtin.value ||
    !(await confirm('remove', t('cueEditor.confirmRemove', { name: item.name })))
  )
    return
  if (!deleteTemplate(item.id)) return notify('saveError', true)
  load(resolve(lastId.value))
  notify('removed')
  emit('saved', lastId.value)
}
async function addMemoryRule() {
  const list = draft.value.memory
  if (list.length >= CUE_TEMPLATE_MAX_MEMORY_RULES) return
  list.push(createCueRule())
  expanded.value = null
  await nextTick()
  if (sheet.value) sheet.value.scrollTop = sheet.value.scrollHeight
}
function removeMemoryRule(index: number) {
  draft.value.memory.splice(index, 1)
  expanded.value = null
  highlight.value = null
}
</script>

<template>
  <Teleport to="body">
    <div
      class="dialog unselectable"
      :class="{ 'dialog-visible': dialogVisible }"
      @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
    >
      <div
        ref="shell"
        v-dialog-drag="'.dialog-title'"
        class="inner cue-editor"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        tabindex="-1"
        @keydown.tab.capture="keepTabInDialog"
        @keydown.esc="handleEscape"
        @keydown.ctrl.s.prevent.stop="save"
        @keydown.meta.s.prevent.stop="save"
      >
        <header :id="titleId" class="dialog-title dialog-header">{{ t('cueEditor.title') }}</header>
        <div class="library">
          <BaseSelect
            size="compact"
            width="238px"
            :options="options"
            :model-value="draft.id"
            :aria-label="t('cueEditor.title')"
            @change="switchTemplate"
          />
          <button class="button" type="button" @click="create(false)">
            ＋ {{ t('cueEditor.new') }}
          </button>
          <button class="button" type="button" @click="create(true)">
            {{ t('cueEditor.copy') }}
          </button>
          <span class="spacer"></span>
          <span v-if="defaultId === draft.id" class="weak">★ {{ t('cueEditor.default') }}</span>
          <button v-else-if="selected && !dirty" type="button" class="button" @click="makeDefault">
            {{ t('cueEditor.makeDefault') }}
          </button>
          <button
            v-if="selected && !builtin && !dirty"
            type="button"
            class="button"
            @click="remove"
          >
            {{ t('cueEditor.remove') }}
          </button>
        </div>
        <label v-if="!builtin" class="name">
          {{ t('cueEditor.name') }}
          <input
            ref="nameField"
            v-model="draft.name"
            class="cue-input"
            type="text"
            :maxlength="CUE_TEMPLATE_MAX_NAME"
            :aria-invalid="!!invalid"
          />
          <span v-if="invalid" class="error">{{ invalid }}</span>
        </label>
        <CueTemplatePreview
          :song="song"
          :songs="songs"
          :clips="firstTrack ? clips : undefined"
          :memory="memory"
          :result="preview"
          :highlight="highlight"
          @select="song = $event"
        />
        <div class="tabs">
          <button type="button" :aria-pressed="!memory" @click="changeTab(false)">HOT CUE</button>
          <button type="button" :aria-pressed="memory" @click="changeTab(true)">MEMORY</button>
          <span v-if="preview" class="summary" aria-live="polite">
            {{ t('cueEditor.points', { count: previewRows.length - skipped }) }}
            <template v-if="skipped"> · {{ t('cueEditor.skips', { count: skipped }) }}</template>
          </span>
        </div>
        <div ref="sheet" class="sheet" :class="{ memory }">
          <div class="rule-grid heading">
            <span></span>
            <span>{{ t('cueEditor.color') }}</span>
            <span>{{ t('cueEditor.position') }}</span>
            <span>{{ t('cueEditor.offset') }}</span>
            <span>{{ t('cueEditor.kind') }}</span>
            <span class="heading-time">{{ t('cueEditor.preview') }}</span>
          </div>
          <CueTemplateRuleRow
            v-for="(rule, index) in rules"
            :key="(memory ? 'm' : 'h') + index"
            :rule="rule"
            :index="index"
            :memory="memory"
            :expanded="expanded === index"
            :rows="rowsByRule.get(index) ?? []"
            @change="rules[index] = $event"
            @expand="expanded = expanded === index ? null : index"
            @remove="removeMemoryRule(index)"
            @highlight="highlight = $event"
          />
          <BubbleBoxTrigger
            v-if="memory"
            tag="span"
            class="add-rule"
            :title="rules.length >= CUE_TEMPLATE_MAX_MEMORY_RULES ? t('cueEditor.ruleLimit') : ''"
          >
            <button
              type="button"
              class="button"
              :disabled="rules.length >= CUE_TEMPLATE_MAX_MEMORY_RULES"
              @click="addMemoryRule"
            >
              ＋ {{ t('cueEditor.addRule') }}
            </button>
          </BubbleBoxTrigger>
        </div>
        <DialogActionFooter
          :action-label="t(builtin ? 'cueEditor.saveCopy' : 'cueEditor.save')"
          :cancel-label="t('cueEditor.close')"
          :action-disabled="!dirty || !!invalid"
          :action-disabled-hint="invalid"
          hide-shortcuts
          @confirm="save"
          @cancel="close"
        >
          <template #secondary>
            <span class="status" :class="{ error: saveError }" role="status">
              {{ message || t(builtin && dirty ? 'cueEditor.immutable' : 'cueEditor.hint') }}
            </span>
            <button v-if="dirty" type="button" class="button" @click="load(resolve(sourceId))">
              {{ t('cueEditor.discard') }}
            </button>
          </template>
        </DialogActionFooter>
      </div>
    </div>
  </Teleport>
</template>

<style scoped lang="scss">
.cue-editor {
  display: flex;
  flex-direction: column;
  width: 960px;
  height: min(680px, var(--dialog-available-height));
  overflow: hidden;
  font-size: 12px;
  :deep(.cue-input) {
    min-width: 0;
    box-sizing: border-box;
    height: 24px;
    padding: 0 6px;
    color: var(--text);
    background: var(--vscode-input-bg);
    border: 1px solid var(--vscode-input-border);
    border-radius: 3px;
    font: inherit;
    user-select: text;
  }
  :deep(button:focus-visible),
  :deep(.cue-input:focus-visible) {
    outline: 1px solid var(--accent);
    outline-offset: 1px;
  }
}
.library,
.name,
.tabs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  padding: 0 16px;
  gap: 8px;
}
.library {
  padding-block: 10px;
  background: var(--bg-elev);
}
.name {
  padding-top: 8px;
  input {
    width: 260px;
  }
}
.weak,
.summary,
.status {
  color: var(--text-weak);
}
.spacer,
.status {
  flex: 1;
}
.summary {
  margin-left: auto;
}
.error {
  color: var(--danger-text);
}
.tabs {
  border-bottom: 1px solid var(--border);
  margin-top: 4px;
  button {
    padding: 8px 10px;
    color: var(--text-weak);
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    &[aria-pressed='true'] {
      border-bottom-color: var(--accent);
      color: var(--text-bright);
    }
    &:hover {
      background: var(--hover);
    }
  }
}
.sheet {
  flex: 1;
  margin-inline: 12px;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-color: var(--scrollbar) transparent;
  --columns: 17px 50px minmax(204px, 1fr) 210px 134px 115px 24px;
  &.memory {
    --columns: 17px 50px minmax(204px, 1fr) 210px 134px 115px 24px 24px;
  }
  :deep(.rule-grid) {
    display: grid;
    grid-template-columns: var(--columns);
    gap: 8px;
    align-items: center;
    min-height: 38px;
    padding: 0 6px;
    box-sizing: border-box;
    min-width: 850px;
  }
  .heading {
    position: sticky;
    top: 0;
    z-index: 1;
    min-height: 28px;
    font-size: 11px;
    color: var(--text-weak);
    background: var(--bg);
    border-bottom: 1px solid var(--border);
  }
  .heading-time {
    text-align: right;
  }
}
.add-rule {
  display: inline-flex;
  margin: 8px 6px;
}
.dialog-footer {
  background: var(--bg-elev);
  border-top: 1px solid var(--border);
}
</style>
