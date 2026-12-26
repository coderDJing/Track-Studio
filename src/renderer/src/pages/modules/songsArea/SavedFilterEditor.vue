<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch
} from 'vue'
import hotkeys from 'hotkeys-js'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import SavedFilterScopePicker from './SavedFilterScopePicker.vue'
import SongColumnFilterFields from '@renderer/components/SongColumnFilterFields.vue'
import SongKeyFilterWheel from '@renderer/components/SongKeyFilterWheel.vue'
import { parseSelectedKeyFilter } from '@shared/keyDisplay'
import { useRuntimeStore } from '@renderer/stores/runtime'
import {
  applyColumnFilter,
  clearColumnFilter,
  describeColumnFilter,
  getColumnFilterFields,
  type ColumnFilterPayload
} from '@renderer/utils/songColumnFilterEdit'
import type { ISongsAreaColumn } from 'src/types/globals'
import confirm from '@renderer/components/confirmDialog'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogFocus } from '@renderer/composables/useDialogFocus'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import utils from '@renderer/utils/utils'
import { t } from '@renderer/utils/translate'
import {
  resolveSavedFilterTargets,
  type SavedFilterLibrary,
  type SavedFilterScope,
  type SavedFilterScopeOption
} from '@renderer/stores/savedSongFilters'

const props = defineProps<{
  creating?: boolean
  entryName?: string
  target: SavedFilterScope
  validateScope: boolean
  hasRuleChanges?: boolean
  saveError?: string
  scopeOnly?: boolean
  sourceLibrary: SavedFilterLibrary
  scopeOptions: SavedFilterScopeOption[]
  groupColumns: ISongsAreaColumn[][]
}>()
const emit = defineEmits<{
  groupsChange: [groups: ISongsAreaColumn[][]]
  scope: [target: SavedFilterScope]
  cancel: []
  apply: [name: string]
  clearError: []
}>()
useConfirmDialogPresence()
const dialog = useTemplateRef<HTMLElement>('dialog')
const { keepTabInDialog } = useDialogFocus(dialog)
const nameInput = useTemplateRef<HTMLInputElement>('nameInput')
const addOrButton = useTemplateRef<HTMLButtonElement>('addOrButton')
const scopePicker = useTemplateRef<InstanceType<typeof SavedFilterScopePicker>>('scopePicker')
const name = ref(props.entryName ?? '')
const confirmingDiscard = ref(false)
const hasUnsavedChanges = computed(
  () => name.value.trim() !== (props.entryName ?? '').trim() || !!props.hasRuleChanges
)
const dialogTitle = computed(() => {
  if (props.creating) return t('savedFilters.create')
  return props.entryName
    ? t('savedFilters.editNamed', { name: props.entryName })
    : t('savedFilters.edit')
})
const runtime = useRuntimeStore()
const keyStyle = computed(() =>
  runtime.setting.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic'
)
const conditionCount = computed(() =>
  props.groupColumns.reduce(
    (count, columns) => count + columns.filter((column) => column.filterActive).length,
    0
  )
)
const unavailableTargets = computed(
  () => resolveSavedFilterTargets(props.target.targets, props.scopeOptions).missing.length
)
const saveHint = computed(() => {
  if (!name.value.trim()) return t('savedFilters.needName')
  if (props.validateScope && props.target.scope === 'selection') {
    if (!props.target.targets.length) return t('savedFilters.selectTargets')
    if (unavailableTargets.value)
      return t('savedFilters.unavailableTargets', { count: unavailableTargets.value })
  }
  if (!conditionCount.value) return t('savedFilters.needCondition')
  return ''
})
const firstCondition = (() => {
  for (let groupIndex = 0; groupIndex < props.groupColumns.length; groupIndex++) {
    const column = props.groupColumns[groupIndex]?.find((item) => item.filterActive)
    if (column) return { groupIndex, key: column.key }
  }
})()
const expanded = shallowRef<{ groupIndex: number; key: string } | undefined>(firstCondition)
const keyNegationDraft = ref<Record<string, boolean>>({})
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const hotkeyScope = `saved-filter-editor:${crypto.randomUUID()}`

async function close() {
  if (confirmingDiscard.value || !dialogVisible.value) return
  if (hasUnsavedChanges.value) {
    const trigger = document.activeElement
    confirmingDiscard.value = true
    try {
      const result = await confirm({
        title: t('savedFilters.discardTitle'),
        content: [t('savedFilters.discardContent')],
        confirmText: t('savedFilters.discardConfirm'),
        cancelText: t('savedFilters.keepEditing'),
        confirmOnEnter: false,
        destructive: true
      })
      if (result !== 'confirm') {
        await nextTick()
        if (trigger instanceof HTMLElement && trigger.isConnected) {
          trigger.focus({ preventScroll: true })
        } else {
          dialog.value?.focus({ preventScroll: true })
        }
        return
      }
    } finally {
      confirmingDiscard.value = false
    }
  }
  closeWithAnimation(() => emit('cancel'))
}

function save() {
  if (saveHint.value || !dialogVisible.value) return
  emit('apply', name.value.trim())
}

watch(name, () => emit('clearError'))

function getGroupColumns(groupIndex: number) {
  return props.groupColumns[groupIndex] || []
}

function conditionsOf(groupIndex: number) {
  return getGroupColumns(groupIndex)
    .filter((column) => column.filterActive)
    .map((column) => ({
      key: column.key,
      label: t(column.filterType === 'noCues' ? 'savedFilters.cueStatus' : column.columnName),
      value: describeColumnFilter(column, keyStyle.value)
    }))
}

function rowsOf(groupIndex: number) {
  const columns = getGroupColumns(groupIndex)
  const conditions = conditionsOf(groupIndex)
  const current = expanded.value
  const pendingColumn =
    current?.groupIndex === groupIndex
      ? columns.find((column) => column.key === current.key)
      : undefined
  if (!pendingColumn || conditions.some((condition) => condition.key === pendingColumn.key)) {
    return conditions
  }
  const pending = {
    key: pendingColumn.key,
    label: t(pendingColumn.columnName),
    value: ''
  }
  const byKey = new Map([...conditions, pending].map((condition) => [condition.key, condition]))
  return columns.flatMap(({ key }) => {
    const condition = byKey.get(key)
    return condition ? [condition] : []
  })
}

function availableColumnsOf(groupIndex: number) {
  const expandedKey = expanded.value?.groupIndex === groupIndex ? expanded.value.key : undefined
  return getGroupColumns(groupIndex)
    .filter((column) => column.filterType && !column.filterActive && column.key !== expandedKey)
    .map((column) => ({ value: column.key, label: t(column.columnName) }))
}

function expandedColumn(groupIndex: number) {
  const key = expanded.value?.groupIndex === groupIndex ? expanded.value.key : undefined
  return key ? getGroupColumns(groupIndex).find((column) => column.key === key) : undefined
}

function selectedKeysOf(groupIndex: number) {
  const column = expandedColumn(groupIndex)
  return parseSelectedKeyFilter(column?.filterValue || '') || []
}

function updateGroup(groupIndex: number, columns: ISongsAreaColumn[]) {
  emit(
    'groupsChange',
    props.groupColumns.map((group, index) => (index === groupIndex ? columns : group))
  )
}

function toggleCondition(groupIndex: number, key: string) {
  const column = getGroupColumns(groupIndex).find((item) => item.key === key)
  expanded.value =
    column && !(expanded.value?.groupIndex === groupIndex && expanded.value.key === key)
      ? { groupIndex, key }
      : undefined
}

async function addCondition(groupIndex: number, key: string) {
  if (key === 'noCues') changeCondition(groupIndex, key, { type: 'noCues' })
  toggleCondition(groupIndex, key)
  await nextTick()
  const groupEl = dialog.value?.querySelectorAll('.saved-filter-editor__group')[groupIndex]
  const form = groupEl?.querySelector('.saved-filter-editor__form')
  const target =
    key === 'key'
      ? form?.querySelector<HTMLElement>('.key-sector.selected, .key-sector') ||
        form?.querySelector<HTMLElement>('.saved-filter-editor__polarity .tag')
      : form?.querySelector<HTMLElement>('input:not([type="radio"]):not(:disabled)') ||
        form?.querySelector<HTMLElement>('[role="combobox"]:not([aria-disabled="true"])') ||
        form?.querySelector<HTMLElement>('button:not(:disabled)')
  target?.focus({ preventScroll: true })
}

function changeCondition(groupIndex: number, key: string, payload: ColumnFilterPayload) {
  updateGroup(
    groupIndex,
    getGroupColumns(groupIndex).map((column) =>
      column.key === key ? applyColumnFilter(column, payload) : column
    )
  )
}

function draftKey(groupIndex: number, key: string) {
  return `${groupIndex}:${key}`
}

function isKeyNegated(groupIndex: number, key: string) {
  const column = getGroupColumns(groupIndex).find((item) => item.key === key)
  if (column?.filterActive) return !!column.filterNegated
  const saved = keyNegationDraft.value[draftKey(groupIndex, key)]
  return saved !== undefined ? saved : !!column?.filterNegated
}

function changeKeyNegation(groupIndex: number, key: string, negated: boolean) {
  const column = getGroupColumns(groupIndex).find((item) => item.key === key)
  if (!column) return
  keyNegationDraft.value = { ...keyNegationDraft.value, [draftKey(groupIndex, key)]: negated }
  const keys = parseSelectedKeyFilter(column.filterValue || '') || []
  if (keys.length > 0) {
    changeCondition(groupIndex, key, { type: 'keys', keys, negated })
  }
}

async function removeCondition(groupIndex: number, key: string) {
  const rows = rowsOf(groupIndex)
  const index = rows.findIndex((row) => row.key === key)
  expanded.value = undefined
  if (Object.hasOwn(keyNegationDraft.value, draftKey(groupIndex, key))) {
    const nextDraft = { ...keyNegationDraft.value }
    delete nextDraft[draftKey(groupIndex, key)]
    keyNegationDraft.value = nextDraft
  }
  updateGroup(
    groupIndex,
    getGroupColumns(groupIndex).map((column) =>
      column.key === key ? clearColumnFilter(column) : column
    )
  )
  await nextTick()
  const groupEl = dialog.value?.querySelectorAll('.saved-filter-editor__group')[groupIndex]
  const buttons = groupEl?.querySelectorAll<HTMLButtonElement>('.saved-filter-editor__condition')
  const next =
    buttons?.[index] ??
    buttons?.[index - 1] ??
    groupEl?.querySelector<HTMLElement>('.saved-filter-editor__add [role="combobox"]')
  next?.focus()
}

function addGroup() {
  const template = props.groupColumns[0] || []
  const blank = template.map((column) => clearColumnFilter({ ...column }))
  emit('groupsChange', [...props.groupColumns, blank])
  expanded.value = undefined
  void nextTick(() => {
    const groups = dialog.value?.querySelectorAll('.saved-filter-editor__group')
    const last = groups?.[groups.length - 1]
    last?.querySelector<HTMLElement>('.saved-filter-editor__add [role="combobox"]')?.focus()
  })
}

async function removeGroup(groupIndex: number) {
  if (props.groupColumns.length <= 1) return
  const nextDraft: Record<string, boolean> = {}
  for (const [entryKey, negated] of Object.entries(keyNegationDraft.value)) {
    const sep = entryKey.indexOf(':')
    if (sep < 0) continue
    const idx = Number(entryKey.slice(0, sep))
    const colKey = entryKey.slice(sep + 1)
    if (idx === groupIndex) continue
    nextDraft[`${idx > groupIndex ? idx - 1 : idx}:${colKey}`] = negated
  }
  keyNegationDraft.value = nextDraft
  const next = props.groupColumns.filter((_, index) => index !== groupIndex)
  emit('groupsChange', next.length ? next : props.groupColumns)
  if (expanded.value?.groupIndex === groupIndex) expanded.value = undefined
  else if (expanded.value && expanded.value.groupIndex > groupIndex) {
    expanded.value = {
      groupIndex: expanded.value.groupIndex - 1,
      key: expanded.value.key
    }
  }
  await nextTick()
  const groups = dialog.value?.querySelectorAll('.saved-filter-editor__group')
  const siblingIndex = Math.min(groupIndex, (groups?.length ?? 1) - 1)
  const sibling = groups?.[siblingIndex]
  const focusTarget =
    sibling?.querySelector<HTMLElement>(
      '.saved-filter-editor__remove-alt, .saved-filter-editor__condition, .saved-filter-editor__add [role="combobox"]'
    ) ?? addOrButton.value
  focusTarget?.focus({ preventScroll: true })
}

function cancelOnEscape(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.isComposing || event.keyCode === 229 || event.repeat || confirmingDiscard.value) return
  event.preventDefault()
  void close()
}

function focusFirstField() {
  if (dialog.value?.contains(document.activeElement)) return
  if (nameInput.value) {
    nameInput.value.focus()
    return
  }
  const form = dialog.value?.querySelector('.saved-filter-editor__form')
  const target =
    form?.querySelector<HTMLElement>('.key-sector.selected, input:not([type="radio"])') ||
    form?.querySelector<HTMLElement>('.key-sector, [role="combobox"]') ||
    dialog.value?.querySelector<HTMLElement>('.saved-filter-editor__condition, [role="combobox"]')
  target?.focus()
}

onMounted(() => {
  utils.setHotkeysScpoe(hotkeyScope)
  hotkeys('esc', hotkeyScope, (event) => {
    if (event.isComposing || event.keyCode === 229 || event.repeat || confirmingDiscard.value)
      return false
    void close()
    return false
  })
})
onUnmounted(() => utils.delHotkeysScope(hotkeyScope))
watch(
  dialogVisible,
  (visible) => {
    if (!visible) return
    if (props.scopeOnly) void scopePicker.value?.revealMissing()
    else focusFirstField()
  },
  { flush: 'post' }
)
</script>

<template>
  <Teleport to="body">
    <div
      ref="dialog"
      class="dialog unselectable saved-filter-editor"
      :class="{ 'dialog-visible': dialogVisible }"
      :inert="confirmingDiscard"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-label="dialogTitle"
      @pointerdown.self.prevent="dialog?.focus({ preventScroll: true })"
      @keydown.esc="cancelOnEscape"
      @keydown.tab.capture="keepTabInDialog"
    >
      <div v-dialog-drag="'.dialog-title'" class="inner">
        <div class="dialog-title dialog-header">{{ dialogTitle }}</div>
        <div class="saved-filter-editor__content">
          <label v-if="!scopeOnly" class="saved-filter-editor__field">
            <span class="saved-filter-editor__label">{{ t('savedFilters.name') }}</span>
            <input
              ref="nameInput"
              v-model="name"
              type="text"
              maxlength="64"
              class="saved-filter-editor__name"
            />
          </label>
          <div class="saved-filter-editor__field saved-filter-editor__scope">
            <span class="saved-filter-editor__label">{{ t('savedFilters.scope') }}</span>
            <SavedFilterScopePicker
              ref="scopePicker"
              :model-value="target"
              :options="scopeOptions"
              :source-library="sourceLibrary"
              :scope-only="scopeOnly"
              @update:model-value="emit('scope', $event)"
            />
          </div>
          <div v-if="!scopeOnly" class="saved-filter-editor__field">
            <span class="saved-filter-editor__label">{{ t('savedFilters.conditions') }}</span>
            <div
              v-for="(columns, groupIndex) in groupColumns"
              :key="groupIndex"
              class="saved-filter-editor__group"
            >
              <div v-if="groupIndex > 0" class="saved-filter-editor__or" role="separator">
                <span>{{ t('savedFilters.orGroup') }}</span>
                <button
                  type="button"
                  class="saved-filter-editor__remove-alt"
                  :aria-label="t('savedFilters.removeGroup')"
                  @click="removeGroup(groupIndex)"
                >
                  {{ t('savedFilters.removeGroup') }}
                </button>
              </div>
              <div
                v-for="condition in rowsOf(groupIndex)"
                :key="`${groupIndex}:${condition.key}`"
                class="saved-filter-editor__rule"
              >
                <button
                  type="button"
                  class="button saved-filter-editor__condition"
                  :aria-expanded="
                    expanded?.groupIndex === groupIndex && expanded.key === condition.key
                  "
                  @click="toggleCondition(groupIndex, condition.key)"
                >
                  <span>{{ condition.label }}</span>
                  <span class="saved-filter-editor__value">{{
                    expanded?.groupIndex === groupIndex && expanded.key === condition.key
                      ? ''
                      : condition.value
                  }}</span>
                  <span class="saved-filter-editor__chevron" aria-hidden="true">›</span>
                </button>
                <div
                  v-if="
                    expanded && expanded.groupIndex === groupIndex && expanded.key === condition.key
                  "
                  class="saved-filter-editor__form"
                >
                  <template v-if="condition.key === 'key'">
                    <div class="polarity saved-filter-editor__polarity" role="group">
                      <button
                        type="button"
                        class="tag"
                        :aria-pressed="!isKeyNegated(groupIndex, condition.key)"
                        @keydown.enter.stop
                        @click="changeKeyNegation(groupIndex, condition.key, false)"
                      >
                        {{ t('filters.polarityKeyIs') }}
                      </button>
                      <button
                        type="button"
                        class="tag"
                        :aria-pressed="isKeyNegated(groupIndex, condition.key)"
                        @keydown.enter.stop
                        @click="changeKeyNegation(groupIndex, condition.key, true)"
                      >
                        {{ t('filters.polarityKeyIsNot') }}
                      </button>
                    </div>
                    <SongKeyFilterWheel
                      :model-value="selectedKeysOf(groupIndex)"
                      :style-name="keyStyle"
                      compact
                      @update:model-value="
                        changeCondition(groupIndex, condition.key, {
                          type: 'keys',
                          keys: $event,
                          negated: isKeyNegated(groupIndex, condition.key)
                        })
                      "
                    />
                  </template>
                  <SongColumnFilterFields
                    v-else-if="expandedColumn(groupIndex)"
                    :key="`${groupIndex}:${condition.key}`"
                    v-bind="getColumnFilterFields(expandedColumn(groupIndex)!)"
                    live
                    @change="changeCondition(groupIndex, condition.key, $event)"
                  />
                  <button
                    v-if="conditionsOf(groupIndex).some((item) => item.key === condition.key)"
                    type="button"
                    class="button button--compact saved-filter-editor__remove"
                    @click="removeCondition(groupIndex, condition.key)"
                  >
                    {{ t('savedFilters.removeCondition') }}
                  </button>
                </div>
              </div>
              <div v-if="availableColumnsOf(groupIndex).length" class="saved-filter-editor__add">
                <BaseSelect
                  :options="availableColumnsOf(groupIndex)"
                  :placeholder="t('savedFilters.addCondition')"
                  :aria-label="t('savedFilters.addCondition')"
                  width="100%"
                  :show-bubble="false"
                  @change="(key) => typeof key === 'string' && void addCondition(groupIndex, key)"
                />
              </div>
            </div>
            <button
              ref="addOrButton"
              type="button"
              class="saved-filter-editor__add-or"
              @click="addGroup"
            >
              {{ t('savedFilters.addGroup') }}
            </button>
          </div>
        </div>
        <div class="dialog-footer">
          <p v-if="saveError" class="saved-filter-editor__save-hint" role="alert">
            {{ saveError }}
          </p>
          <p v-else-if="saveHint" class="saved-filter-editor__save-hint" role="status">
            {{ saveHint }}
          </p>
          <button type="button" class="button" @click="close()">
            {{ t('common.cancel') }}
          </button>
          <button type="button" class="button button--primary" :disabled="!!saveHint" @click="save">
            {{ t(creating ? 'savedFilters.save' : 'savedFilters.apply') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped lang="scss">
.inner {
  width: 420px;
  display: flex;
  flex-direction: column;
}
.saved-filter-editor__content {
  max-height: min(70vh, 560px);
  overflow-y: auto;
  padding: 14px 20px 16px;
  display: grid;
  gap: 12px;
  font-size: 13px;
}
.saved-filter-editor__field {
  display: flex;
  flex-direction: column;
  gap: 6px;

  :deep(.base-select) {
    box-sizing: border-box;
  }
}
.saved-filter-editor__save-hint {
  flex-basis: 100%;
  margin: 0;
  color: var(--text-weak);
  font-size: 12px;
  overflow-wrap: anywhere;

  &[role='alert'] {
    color: var(--danger-text);
  }
}
.saved-filter-editor__name {
  box-sizing: border-box;
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text);
  font: inherit;
}
.saved-filter-editor__name:focus {
  outline: 1px solid var(--accent);
}
.saved-filter-editor__label {
  font-size: 12px;
  color: var(--text-weak);
}
.saved-filter-editor__group {
  display: grid;
  gap: 6px;
}
.saved-filter-editor__or {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 6px 0 2px;
  color: var(--text-weak);
  font-size: 12px;
}
.saved-filter-editor__or > span {
  position: relative;
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.saved-filter-editor__or > span::before,
.saved-filter-editor__or > span::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--border);
}
.saved-filter-editor__remove-alt {
  flex-shrink: 0;
  margin: 0;
  padding: 0 4px;
  border: 0;
  background: transparent;
  color: var(--text-weak);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.saved-filter-editor__remove-alt:hover,
.saved-filter-editor__remove-alt:focus-visible {
  color: var(--text);
}
.saved-filter-editor__remove-alt:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 2px;
}
.saved-filter-editor__add-or {
  justify-self: start;
  margin-top: 8px;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--text-weak);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.saved-filter-editor__add-or:hover,
.saved-filter-editor__add-or:focus-visible {
  color: var(--accent);
}
.saved-filter-editor__add-or:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 2px;
}
.saved-filter-editor__condition {
  display: grid;
  width: 100%;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  height: auto;
  min-height: 28px;
  padding-block: 4px;
  line-height: 1.4;
  text-align: start;
}
.saved-filter-editor__value {
  text-align: end;
  overflow-wrap: anywhere;
  opacity: 0.8;
}
.saved-filter-editor__form {
  padding: 10px 8px 4px;
  border-bottom: 1px solid var(--border);
}
.saved-filter-editor__remove {
  display: block;
  margin: 8px 0 0 auto;
}
.saved-filter-editor__condition[aria-expanded='true'] .saved-filter-editor__chevron {
  transform: rotate(90deg);
}
.saved-filter-editor__polarity {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}
.saved-filter-editor__polarity .tag {
  font: inherit;
  font-size: 12px;
  box-sizing: border-box;
  height: 24px;
  line-height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  border-radius: 4px;
  cursor: pointer;
}
.saved-filter-editor__polarity .tag:hover {
  background: var(--hover);
}
.saved-filter-editor__polarity .tag[aria-pressed='true'] {
  border-color: var(--accent);
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elev));
}
.saved-filter-editor__polarity .tag:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
