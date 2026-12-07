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
const dialog = useTemplateRef<HTMLElement>('dialog')
const { keepTabInDialog } = useDialogFocus(dialog)
const nameInput = useTemplateRef<HTMLInputElement>('nameInput')
const scopePicker = useTemplateRef<InstanceType<typeof SavedFilterScopePicker>>('scopePicker')
const name = ref(props.entryName ?? '')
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
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const hotkeyScope = `saved-filter-editor:${crypto.randomUUID()}`

function close() {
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
      label: t(column.columnName),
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

function changeCondition(groupIndex: number, key: string, payload: ColumnFilterPayload) {
  updateGroup(
    groupIndex,
    getGroupColumns(groupIndex).map((column) =>
      column.key === key ? applyColumnFilter(column, payload) : column
    )
  )
}

function changeKeyNegation(groupIndex: number, key: string, negated: boolean) {
  const column = getGroupColumns(groupIndex).find((item) => item.key === key)
  if (!column) return
  const keys = parseSelectedKeyFilter(column.filterValue || '') || []
  changeCondition(groupIndex, key, { type: 'keys', keys, negated })
}

async function removeCondition(groupIndex: number, key: string) {
  const rows = rowsOf(groupIndex)
  const index = rows.findIndex((row) => row.key === key)
  expanded.value = undefined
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

function removeGroup(groupIndex: number) {
  if (props.groupColumns.length <= 1) return
  const next = props.groupColumns.filter((_, index) => index !== groupIndex)
  emit('groupsChange', next.length ? next : props.groupColumns)
  if (expanded.value?.groupIndex === groupIndex) expanded.value = undefined
  else if (expanded.value && expanded.value.groupIndex > groupIndex) {
    expanded.value = {
      groupIndex: expanded.value.groupIndex - 1,
      key: expanded.value.key
    }
  }
}

function cancelOnEscape(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  close()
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
  hotkeys('esc', hotkeyScope, () => {
    close()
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
      role="dialog"
      aria-modal="true"
      :aria-label="dialogTitle"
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
                  class="button button--compact saved-filter-editor__remove-group"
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
                    <div class="radio-group saved-filter-editor__match-mode">
                      <label class="radio">
                        <input
                          type="radio"
                          :name="`key-match-${groupIndex}`"
                          value="match"
                          :checked="!expandedColumn(groupIndex)?.filterNegated"
                          @change="changeKeyNegation(groupIndex, condition.key, false)"
                        />
                        <span class="dot"></span>{{ t('filters.matchCondition') }}
                      </label>
                      <label class="radio">
                        <input
                          type="radio"
                          :name="`key-match-${groupIndex}`"
                          value="exclude"
                          :checked="!!expandedColumn(groupIndex)?.filterNegated"
                          @change="changeKeyNegation(groupIndex, condition.key, true)"
                        />
                        <span class="dot"></span>{{ t('filters.excludeCondition') }}
                      </label>
                    </div>
                    <SongKeyFilterWheel
                      :model-value="selectedKeysOf(groupIndex)"
                      :style-name="keyStyle"
                      compact
                      @update:model-value="
                        changeCondition(groupIndex, condition.key, {
                          type: 'keys',
                          keys: $event,
                          negated: !!expandedColumn(groupIndex)?.filterNegated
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
                  @change="(key) => typeof key === 'string' && toggleCondition(groupIndex, key)"
                />
              </div>
            </div>
            <button
              type="button"
              class="button button--compact saved-filter-editor__add-group"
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
  font-size: 14px;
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
  margin: 4px 0 2px;
  color: var(--text-weak);
  font-size: 12px;
}
.saved-filter-editor__or::before,
.saved-filter-editor__or::after {
  content: none;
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
.saved-filter-editor__remove-group {
  flex-shrink: 0;
}
.saved-filter-editor__add-group {
  justify-self: start;
  margin-top: 4px;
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
.saved-filter-editor__match-mode {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 16px;
  margin-bottom: 10px;
  color: var(--text);
}
.saved-filter-editor__match-mode .radio {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  user-select: none;
}
.saved-filter-editor__match-mode input[type='radio'] {
  appearance: none;
  -webkit-appearance: none;
  width: 0;
  height: 0;
  position: absolute;
}
.saved-filter-editor__match-mode .dot {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1px solid var(--border);
  background: transparent;
  position: relative;
}
.saved-filter-editor__match-mode .dot::after {
  content: '';
  position: absolute;
  inset: 4px;
  border-radius: 50%;
  background: var(--accent);
  opacity: 0;
}
.saved-filter-editor__match-mode input[type='radio']:checked + .dot::after {
  opacity: 1;
}
.saved-filter-editor__match-mode input:focus-visible + .dot {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
