<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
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
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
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
  scopeOnly?: boolean
  sourceLibrary: SavedFilterLibrary
  scopeOptions: SavedFilterScopeOption[]
  columns: ISongsAreaColumn[]
}>()
const emit = defineEmits<{
  filterChange: [columns: ISongsAreaColumn[]]
  scope: [target: SavedFilterScope]
  cancel: []
  apply: [name: string]
}>()
const dialog = useTemplateRef<HTMLElement>('dialog')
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
const conditions = computed(() =>
  props.columns
    .filter((column) => column.filterActive)
    .map((column) => ({
      key: column.key,
      label: t(column.columnName),
      value: describeColumnFilter(column, keyStyle.value)
    }))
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
  if (!conditions.value.length) return t('savedFilters.needCondition')
  return ''
})
const firstColumn = props.columns.find((column) => column.filterActive)
const expanded = shallowRef(firstColumn ? { ...firstColumn } : undefined)
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const hotkeyScope = `saved-filter-editor:${crypto.randomUUID()}`

function close(save: boolean) {
  if (save && saveHint.value) return
  closeWithAnimation(() => {
    if (save) emit('apply', name.value.trim())
    else emit('cancel')
  })
}

const rows = computed(() => {
  const column = expanded.value
  if (!column || conditions.value.some((condition) => condition.key === column.key)) {
    return conditions.value
  }
  const pending = { key: column.key, label: t(column.columnName), value: '' }
  const byKey = new Map(
    [...conditions.value, pending].map((condition) => [condition.key, condition])
  )
  return props.columns.flatMap(({ key }) => {
    const condition = byKey.get(key)
    return condition ? [condition] : []
  })
})
const availableColumns = computed(() =>
  props.columns
    .filter(
      (column) => column.filterType && !column.filterActive && column.key !== expanded.value?.key
    )
    .map((column) => ({ value: column.key, label: t(column.columnName) }))
)
const selectedKeys = computed(() => {
  const column = props.columns.find(({ key }) => key === expanded.value?.key)
  return parseSelectedKeyFilter(column?.filterValue || '') || []
})

function toggleCondition(key: string) {
  const column = props.columns.find((item) => item.key === key)
  expanded.value = column && expanded.value?.key !== key ? { ...column } : undefined
}

function changeCondition(key: string, payload?: ColumnFilterPayload) {
  emit(
    'filterChange',
    props.columns.map((column) => {
      if (column.key !== key) return column
      return payload ? applyColumnFilter(column, payload) : clearColumnFilter(column)
    })
  )
  if (!payload) expanded.value = undefined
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
    close(false)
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
      @keydown.esc.prevent.stop="close(false)"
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
            <div v-for="condition in rows" :key="condition.key" class="saved-filter-editor__rule">
              <button
                type="button"
                class="button saved-filter-editor__condition"
                :aria-expanded="expanded?.key === condition.key"
                @click="toggleCondition(condition.key)"
              >
                <span>{{ condition.label }}</span>
                <span class="saved-filter-editor__value">{{
                  expanded?.key === condition.key ? '' : condition.value
                }}</span>
                <span class="saved-filter-editor__chevron" aria-hidden="true">›</span>
              </button>
              <div
                v-if="expanded && expanded.key === condition.key"
                class="saved-filter-editor__form"
              >
                <SongKeyFilterWheel
                  v-if="condition.key === 'key'"
                  :model-value="selectedKeys"
                  :style-name="keyStyle"
                  compact
                  @update:model-value="
                    changeCondition(condition.key, { type: 'keys', keys: $event })
                  "
                />
                <SongColumnFilterFields
                  v-else
                  :key="condition.key"
                  v-bind="getColumnFilterFields(expanded)"
                  live
                  @change="changeCondition(condition.key, $event)"
                />
                <button
                  v-if="conditions.some((item) => item.key === condition.key)"
                  type="button"
                  class="button button--compact saved-filter-editor__remove"
                  @click="changeCondition(condition.key)"
                >
                  {{ t('savedFilters.removeCondition') }}
                </button>
              </div>
            </div>
            <div v-if="availableColumns.length" class="saved-filter-editor__add">
              <BaseSelect
                :options="availableColumns"
                :placeholder="t('savedFilters.addCondition')"
                :aria-label="t('savedFilters.addCondition')"
                width="100%"
                :show-bubble="false"
                @change="(key) => typeof key === 'string' && toggleCondition(key)"
              />
            </div>
          </div>
        </div>
        <div class="dialog-footer">
          <bubbleBoxTrigger
            tag="button"
            type="button"
            class="button"
            :title="saveHint"
            :disabled="!!saveHint"
            wrapper-tag="span"
            @click="close(true)"
          >
            {{ t(creating ? 'savedFilters.save' : 'savedFilters.apply') }}
          </bubbleBoxTrigger>
          <button type="button" class="button" @click="close(false)">
            {{ t('common.cancel') }}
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
  min-height: 0;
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
</style>
