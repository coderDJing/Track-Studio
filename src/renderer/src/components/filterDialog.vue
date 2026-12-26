<script setup lang="ts">
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { computed, onMounted, useTemplateRef } from 'vue'
import hotkeys from 'hotkeys-js'
import { t } from '@renderer/utils/translate'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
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
const shell = useTemplateRef<HTMLElement>('shell')
useConfirmDialogPresence()
const fields = useTemplateRef<InstanceType<typeof SongColumnFilterFields>>('fields')
const rangeMode = computed(() => fields.value?.rangeMode ?? props.initOp === 'between')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const handleConfirm = () => {
  const payload = fields.value?.getPayload()
  if (payload) closeWithAnimation(() => emit('confirm', payload))
}
const handleCancel = () => closeWithAnimation(() => emit('cancel'))
const handleClear = () => closeWithAnimation(() => emit('clear'))

const {
  titleId: uuid,
  keepTabInDialog,
  handleEscape
} = useScopedDialogFocus(shell, handleCancel, { focusShell: false })

useSearchFocusTarget({
  getInput: () => fields.value?.getSearchInput() ?? null,
  scope: uuid,
  priority: SEARCH_FOCUS_PRIORITY.dialog
})

onMounted(() => {
  const initial = fields.value?.getInitialFocusTarget() ?? shell.value
  initial?.focus({ preventScroll: true })
  hotkeys('E,Enter', uuid, (event) => {
    if (event.isComposing || event.keyCode === 229 || event.repeat) return false
    handleConfirm()
    return false
  })
  hotkeys('Q', uuid, (event) => {
    if (event.isComposing || event.keyCode === 229 || event.repeat) return false
    handleClear()
    return false
  })
  hotkeys('Esc', uuid, (event) => {
    if (event.isComposing || event.keyCode === 229 || event.repeat) return false
    handleCancel()
    return false
  })
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    style="font-size: 13px; color: var(--text)"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="uuid"
      tabindex="-1"
      :style="{
        width: '420px',
        minHeight: rangeMode
          ? 'min(340px, var(--dialog-available-height))'
          : 'min(240px, var(--dialog-available-height))',
        maxHeight: props.type === 'tags' ? '85vh' : undefined,
        display: 'flex',
        flexDirection: 'column'
      }"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="uuid" class="dialog-title dialog-header">
        <span v-if="props.type === 'quality'">{{ t('collectionHealth.quality.filterTitle') }}</span>
        <span v-else>{{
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
                    : props.type === 'rating'
                      ? t('filters.filterByRating')
                      : props.type === 'color'
                        ? t('filters.filterByColor')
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
            @keydown.enter.stop.prevent="!$event.repeat && handleClear()"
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
