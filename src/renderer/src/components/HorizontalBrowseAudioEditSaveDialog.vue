<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { t, tLabel } from '@renderer/utils/translate'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import singleRadioGroup from '@renderer/components/singleRadioGroup.vue'
import DialogActionFooter from './DialogActionFooter.vue'

const props = defineProps<{
  pitchSummary: string
  originalTitle: string
  originalFormat: string
  versionPreviewName: string
  losslessSource: boolean
}>()

const emit = defineEmits<{
  (
    event: 'confirm',
    payload: { target: 'overwrite' | 'new-version'; format: 'original' | 'wav' }
  ): void
  (event: 'cancel'): void
}>()

useConfirmDialogPresence()
const shell = useTemplateRef<HTMLElement>('shell')
const {
  titleId: uuid,
  keepTabInDialog,
  handleEscape
} = useScopedDialogFocus(shell, () => cancel(), { focusShell: false })
const { dialogVisible, closing, closeWithAnimation } = useDialogTransition()
const target = ref<'overwrite' | 'new-version'>('new-version')
const format = ref<'original' | 'wav'>('original')
const footer = ref<InstanceType<typeof DialogActionFooter> | null>(null)

const effectiveCanOverwrite = computed(() => {
  if (format.value === 'original') return true
  return ['wav', 'wave'].includes(props.originalFormat.toLowerCase())
})

const targetOptions = computed(() => {
  const options = [{ label: t('audioEdit.newVersion'), value: 'new-version' }]
  if (effectiveCanOverwrite.value) {
    options.push({ label: t('audioEdit.overwrite'), value: 'overwrite' })
  }
  return options
})

const formatOptions = computed(() => [
  {
    label: t('audioEdit.keepFormat', { format: props.originalFormat }),
    value: 'original'
  },
  { label: t('audioEdit.pcmWav'), value: 'wav' }
])

const keepFormatHint = computed(() =>
  props.losslessSource ? t('audioEdit.keepFormatLossless') : t('audioEdit.keepFormatLossy')
)

watch(format, () => {
  if (!effectiveCanOverwrite.value) target.value = 'new-version'
})

watch(dialogVisible, (visible) => {
  if (visible)
    void nextTick(() =>
      willOverwrite.value ? footer.value?.focusCancel() : footer.value?.focusAction()
    )
})

const willOverwrite = computed(() => effectiveCanOverwrite.value && target.value === 'overwrite')

const confirm = () => {
  if (closing.value) return
  const nextTarget = willOverwrite.value ? 'overwrite' : 'new-version'
  const nextFormat = format.value
  closeWithAnimation(() => {
    emit('confirm', { target: nextTarget, format: nextFormat })
  })
}

const cancel = () => {
  if (closing.value) return
  closeWithAnimation(() => emit('cancel'))
}

const isInteractiveShortcutTarget = (target: EventTarget | null) =>
  target instanceof Element &&
  Boolean(
    target.closest(
      'button, a, input, textarea, select, [role="button"], [role="checkbox"], [role="radio"], [contenteditable]:not([contenteditable="false"])'
    )
  )

const isTextEntryTarget = (target: EventTarget | null) =>
  target instanceof Element &&
  Boolean(
    target.closest(
      'input:not([type="checkbox"]):not([type="radio"]), textarea, select, [role="combobox"], [contenteditable]:not([contenteditable="false"])'
    )
  )

const handleDialogKeydown = (event: KeyboardEvent) => {
  if (
    closing.value ||
    willOverwrite.value ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return
  const key = event.key.toLowerCase()
  if (key === 'e' && !isTextEntryTarget(event.target)) {
    runDialogShortcut(event, confirm)
  } else if (event.key === 'Enter' && !isInteractiveShortcutTarget(event.target)) {
    runDialogShortcut(event, confirm)
  }
}
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    style="font-size: 14px"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="`${uuid}-title`"
      tabindex="-1"
      style="display: flex; flex-direction: column; width: 460px; height: auto"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc.stop="handleEscape"
      @keydown="handleDialogKeydown"
    >
      <div class="dialog-title dialog-header">
        <span :id="`${uuid}-title`">{{ t('audioEdit.saveTitle') }}</span>
      </div>
      <div class="audio-edit-save" :inert="closing">
        <bubbleBoxTrigger
          tag="div"
          class="audio-edit-save__song"
          :title="originalTitle"
          only-when-overflow
        >
          {{ originalTitle }}
        </bubbleBoxTrigger>
        <p v-if="pitchSummary" class="audio-edit-save__pitch">{{ pitchSummary }}</p>
        <div class="audio-edit-save__label">{{ tLabel('audioEdit.saveTarget') }}</div>
        <singleRadioGroup
          v-model="target"
          class="audio-edit-save__target"
          :name="`${uuid}-target`"
          :options="targetOptions"
          :option-font-size="14"
        >
          <template #option="{ opt }">
            <span class="audio-edit-save__option-body">
              <span class="audio-edit-save__option-title">
                <span class="label">{{ opt.label }}</span>
                <span v-if="opt.value === 'new-version'" class="audio-edit-save__recommended">{{
                  t('audioEdit.recommended')
                }}</span>
              </span>
              <span v-if="opt.value === 'new-version'" class="audio-edit-save__option-hint">{{
                t('audioEdit.newVersionHint', { name: versionPreviewName })
              }}</span>
            </span>
          </template>
        </singleRadioGroup>
        <p v-if="!effectiveCanOverwrite" class="audio-edit-save__hint">
          {{ t('audioEdit.formatChangeForced') }}
        </p>

        <div class="audio-edit-save__label">{{ tLabel('audioEdit.outputFormat') }}</div>
        <singleRadioGroup
          v-model="format"
          class="audio-edit-save__format"
          :name="`${uuid}-format`"
          :options="formatOptions"
          :option-font-size="14"
        >
          <template #option="{ opt }">
            <span class="audio-edit-save__option-body">
              <span class="label">{{ opt.label }}</span>
              <span class="audio-edit-save__option-hint">{{
                opt.value === 'wav' ? t('audioEdit.pcmWavHint') : keepFormatHint
              }}</span>
            </span>
          </template>
        </singleRadioGroup>
      </div>
      <DialogActionFooter
        ref="footer"
        :inert="closing"
        :action-disabled="closing"
        :cancel-disabled="closing"
        :action-label="
          t(willOverwrite ? 'audioEdit.confirmOverwrite' : 'audioEdit.confirmNewVersion')
        "
        :destructive="willOverwrite"
        :action-shortcut="willOverwrite ? '' : 'E'"
        @confirm="confirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.audio-edit-save {
  padding: 12px 20px 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--text);
}

.audio-edit-save__pitch {
  margin: 0;
  border-left: 3px solid var(--accent);
  background: var(--bg-elev);
  color: var(--text);
  padding: 8px 10px;
}

.audio-edit-save__label {
  margin-top: 8px;
}

.audio-edit-save__song {
  overflow: hidden;
  color: var(--text);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.audio-edit-save__recommended {
  padding: 1px 6px;
  border-radius: 999px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  font-size: 12px;
  line-height: 16px;
}

.audio-edit-save__target,
.audio-edit-save__format {
  gap: 12px;
}

.audio-edit-save__target :deep(.radio),
.audio-edit-save__format :deep(.radio) {
  align-items: flex-start;
  width: 100%;
}

.audio-edit-save__target :deep(.radio:hover) .label,
.audio-edit-save__format :deep(.radio:hover) .label {
  color: var(--accent);
}

.audio-edit-save__option-body {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 4px;
}

.audio-edit-save__option-title {
  display: flex;
  align-items: center;
  gap: 6px;
}

.audio-edit-save__hint,
.audio-edit-save__option-hint {
  color: var(--text-weak);
  font-size: 12px;
  line-height: 1.4;
}

.audio-edit-save__hint {
  margin: 0 0 4px 26px;
}

.audio-edit-save__option-hint {
  margin: 0;
}
</style>
