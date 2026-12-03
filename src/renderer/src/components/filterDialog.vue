<script setup lang="ts">
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { computed, onMounted, onUnmounted, useTemplateRef } from 'vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import { t } from '@renderer/utils/translate'
import { useDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import utils from '@renderer/utils/utils'
import SongColumnFilterFields from './SongColumnFilterFields.vue'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { SEARCH_FOCUS_PRIORITY, useSearchFocusTarget } from '@renderer/composables/useSearchFocus'
import type {
  ColumnFilterFieldsProps,
  ColumnFilterPayload
} from '@renderer/utils/songColumnFilterEdit'

const props = defineProps<ColumnFilterFieldsProps>()
const emit = defineEmits<{
  confirm: [payload: Exclude<ColumnFilterPayload, { type: 'keys' }>]
  cancel: []
  clear: []
}>()
const uuid = uuidV4()
const shell = useTemplateRef<HTMLElement>('shell')
const { keepTabInDialog } = useDialogFocus(shell)
useConfirmDialogPresence()
const fields = useTemplateRef<InstanceType<typeof SongColumnFilterFields>>('fields')
const rangeMode = computed(() => fields.value?.rangeMode ?? props.initOp === 'between')
useSearchFocusTarget({
  getInput: () => fields.value?.getSearchInput() ?? null,
  scope: uuid,
  priority: SEARCH_FOCUS_PRIORITY.dialog
})
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const handleConfirm = () => {
  const payload = fields.value?.getPayload()
  if (payload) closeWithAnimation(() => emit('confirm', payload))
}
const handleCancel = () => closeWithAnimation(() => emit('cancel'))
const handleClear = () => closeWithAnimation(() => emit('clear'))

function handleEscape(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  handleCancel()
}

onMounted(() => {
  const initial = fields.value?.getSearchInput() ?? shell.value
  initial?.focus({ preventScroll: true })
  utils.setHotkeysScpoe(uuid)
  hotkeys('E,Enter', uuid, () => {
    handleConfirm()
    return false
  })
  hotkeys('Q', uuid, () => {
    handleClear()
    return false
  })
  hotkeys('Esc', uuid, () => {
    handleCancel()
    return false
  })
})
onUnmounted(() => utils.delHotkeysScope(uuid))
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    style="font-size: 14px; color: var(--text)"
  >
    <div
      v-dialog-drag="'.dialog-title'"
      ref="shell"
      class="inner"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="uuid"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
      :style="{
        width: '420px',
        minHeight: rangeMode
          ? 'min(340px, var(--dialog-available-height))'
          : 'min(240px, var(--dialog-available-height))',
        maxHeight: props.type === 'tags' ? '85vh' : undefined,
        display: 'flex',
        flexDirection: 'column'
      }"
    >
      <div :id="uuid" class="dialog-title dialog-header">
        <span>{{
          props.type === 'tags'
            ? t('myTags.filterTitle')
            : props.type === 'text'
              ? t('filters.filterByText')
              : props.type === 'duration'
                ? t('filters.filterByDuration')
                : props.type === 'bpm'
                  ? t('filters.filterByBpm')
                  : props.type === 'date'
                    ? t('filters.filterByDate')
                    : props.numberTitle || t('filters.filterByNumber')
        }}</span>
      </div>
      <SongColumnFilterFields
        ref="fields"
        v-bind="props"
        style="padding: 10px 20px; flex: 1; overflow-y: auto"
        @submit="handleConfirm"
      />
      <DialogActionFooter
        :action-label="t('filters.applyFilter')"
        @confirm="handleConfirm"
        @cancel="handleCancel"
        ><template #secondary
          ><button
            type="button"
            class="button"
            @keydown.enter.stop.prevent="handleClear"
            @click="handleClear"
          >
            {{ t('filters.clearThisColumn') }} <kbd aria-hidden="true">Q</kbd>
          </button></template
        ></DialogActionFooter
      >
    </div>
  </div>
</template>

<style scoped>
:deep(.dialog-footer .button) {
  white-space: nowrap;
}
</style>
