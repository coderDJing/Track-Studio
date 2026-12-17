<script setup lang="ts">
import { nextTick, useTemplateRef, watch } from 'vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import type { OverlayScrollbars } from 'overlayscrollbars'
import { t } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useEditMetadataDialog } from './useEditMetadataDialog'
import type { ISongInfo, ITrackMetadataDetail } from 'src/types/globals'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'

useConfirmDialogPresence()

const props = defineProps<{
  filePath: string
  confirmCallback: (payload: {
    updatedSongInfo: ISongInfo
    detail: ITrackMetadataDetail
    oldFilePath: string
  }) => void
  cancelCallback: () => void
}>()

const shell = useTemplateRef<HTMLElement>('shell')
const { dialogVisible, closeWithAnimation } = useDialogTransition()

const {
  formId,
  numberFields,
  numberErrors,
  invalidNumber,
  showNumberErrors,
  canSave,
  canEdit,
  filenamePrefillActive,
  needsReload,
  hasChanges,
  loading,
  loadError,
  submitting,
  errorMessage,
  currentFilePath,
  fileName,
  fileExtension,
  fileNameError,
  form,
  isWavFile,
  coverDataUrl,
  fileInputRef,
  isRemoveDisabled,
  showRestoreButton,
  isRestoreDisabled,
  subDialogOpening,
  onFileNameInput,
  onOpenMusicBrainzDialog,
  onOpenDiscogsDialog,
  loadMetadata,
  onFileButtonClick,
  onConfirm,
  onCancel,
  onRemoveCover,
  onRestoreCover,
  onCoverSelected
} = useEditMetadataDialog({
  ...props,
  confirmCallback: (payload) => closeWithAnimation(() => props.confirmCallback(payload)),
  cancelCallback: () => closeWithAnimation(() => props.cancelCallback())
})

const { keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, onCancel)

const saveAlert = useTemplateRef<HTMLElement>('saveAlert')
const chooseCoverBtn = useTemplateRef<HTMLButtonElement>('chooseCoverBtn')
const removeCoverBtn = useTemplateRef<HTMLButtonElement>('removeCoverBtn')
const restoreCoverBtn = useTemplateRef<HTMLButtonElement>('restoreCoverBtn')

async function handleRemoveCover() {
  onRemoveCover()
  await nextTick()
  if (showRestoreButton.value && !isRestoreDisabled.value && !isWavFile.value) {
    restoreCoverBtn.value?.focus({ preventScroll: true })
  } else if (canEdit.value && !isWavFile.value) {
    chooseCoverBtn.value?.focus({ preventScroll: true })
  } else {
    shell.value?.focus({ preventScroll: true })
  }
}

async function handleRestoreCover() {
  onRestoreCover()
  await nextTick()
  if (!isRemoveDisabled.value && !isWavFile.value) {
    removeCoverBtn.value?.focus({ preventScroll: true })
  } else if (canEdit.value && !isWavFile.value) {
    chooseCoverBtn.value?.focus({ preventScroll: true })
  } else {
    shell.value?.focus({ preventScroll: true })
  }
}
watch(
  errorMessage,
  (message) => {
    if (message && typeof document !== 'undefined' && document.activeElement === document.body)
      saveAlert.value?.focus({ preventScroll: true })
  },
  { flush: 'post' }
)
watch(
  loading,
  (isLoading) => {
    if (!isLoading && typeof document !== 'undefined' && document.activeElement === document.body) {
      shell.value?.focus({ preventScroll: true })
    }
  },
  { flush: 'post' }
)
function handleKeydown(event: KeyboardEvent) {
  const target = event.target
  if (
    event.key === 'Enter' &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey
  ) {
    runDialogShortcut(event, onConfirm)
    return
  }
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (
    event.key === 'Enter' &&
    (target === shell.value ||
      (target instanceof HTMLInputElement &&
        target.type !== 'button' &&
        target.type !== 'submit' &&
        target.type !== 'file'))
  ) {
    runDialogShortcut(event, onConfirm)
  } else if (
    event.key.toLowerCase() === 'e' &&
    target instanceof HTMLElement &&
    !target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
  ) {
    runDialogShortcut(event, onConfirm)
  }
}

function updateScrollFocus(instance: OverlayScrollbars) {
  const { viewport } = instance.elements()
  const scrollable = instance.state().overflowAmount.y > 0
  viewport.tabIndex = scrollable ? 0 : -1
  if (scrollable) {
    viewport.setAttribute('role', 'region')
    viewport.setAttribute('aria-labelledby', `${formId}-heading`)
  } else {
    viewport.removeAttribute('role')
    viewport.removeAttribute('aria-labelledby')
  }
}
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner"
      role="dialog"
      aria-modal="true"
      :inert="subDialogOpening"
      :aria-labelledby="`${formId}-heading`"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
      @keydown="handleKeydown"
    >
      <div class="top-block">
        <div :id="`${formId}-heading`" class="dialog-title dialog-header">
          {{ t('metadata.dialogTitle') }}
        </div>
        <div class="body">
          <OverlayScrollbarsComponent
            :options="{
              scrollbars: {
                autoHide: 'leave' as const,
                autoHideDelay: 50,
                clickScroll: true
              } as const,
              overflow: {
                x: 'hidden',
                y: 'scroll'
              } as const
            }"
            element="div"
            style="height: 100%; width: 100%"
            defer
            @os-initialized="updateScrollFocus"
            @os-updated="updateScrollFocus"
          >
            <div class="content">
              <div class="section">
                <label class="section-title" :for="`${formId}-fileName`">{{
                  t('metadata.fileName')
                }}</label>
                <div class="filename-row">
                  <div class="filename-input-wrapper">
                    <input
                      :id="`${formId}-fileName`"
                      ref="fileNameInput"
                      v-model="fileName"
                      :aria-invalid="!!fileNameError"
                      :aria-describedby="fileNameError ? `${formId}-fileName-error` : undefined"
                      class="myInput"
                      :disabled="!canEdit"
                      @input="onFileNameInput"
                      @keydown.enter.stop="runDialogShortcut($event, onConfirm)"
                    />
                    <div v-if="fileNameError" :id="`${formId}-fileName-error`" class="myInputHint">
                      {{ fileNameError }}
                    </div>
                  </div>
                  <span class="filename-extension">{{ fileExtension }}</span>
                </div>
              </div>

              <div class="path-row">
                <span>{{ t('metadata.filePath') }}</span>
                <bubbleBoxTrigger tag="div" class="path-value" :title="currentFilePath">
                  <span class="path-text">{{ currentFilePath }}</span>
                </bubbleBoxTrigger>
              </div>

              <div v-if="loading" class="loading">{{ t('metadata.loading') }}</div>
              <div v-else-if="loadError" class="error-block">
                <span>{{ loadError }}</span>
                <button
                  type="button"
                  class="button text-button"
                  @keydown.enter.stop="runDialogShortcut($event, loadMetadata)"
                  @click="loadMetadata"
                >
                  {{ t('common.retry') }}
                </button>
              </div>
              <div v-else class="form-body">
                <div class="section">
                  <div class="section-title">{{ t('metadata.onlineFillTitle') }}</div>
                  <p v-if="filenamePrefillActive" class="cover-hint filename-prefill-hint">
                    {{ t('metadata.filenamePrefillHint') }}
                  </p>
                  <div class="musicbrainz-launch-row">
                    <div class="musicbrainz-hint">{{ t('metadata.onlineFillHint') }}</div>
                    <button
                      type="button"
                      class="button"
                      :disabled="!canEdit && !subDialogOpening"
                      :aria-disabled="!canEdit"
                      @keydown.enter.stop="runDialogShortcut($event, onOpenMusicBrainzDialog)"
                      @click="onOpenMusicBrainzDialog"
                    >
                      {{ t('metadata.musicbrainzOpenDialog') }}
                    </button>
                    <button
                      type="button"
                      class="button"
                      :disabled="!canEdit && !subDialogOpening"
                      :aria-disabled="!canEdit"
                      @keydown.enter.stop="runDialogShortcut($event, onOpenDiscogsDialog)"
                      @click="onOpenDiscogsDialog"
                    >
                      {{ t('metadata.discogsOpenDialog') }}
                    </button>
                  </div>
                </div>

                <div class="section">
                  <div class="section-title">{{ t('metadata.basicInfo') }}</div>
                  <div class="form-grid">
                    <label :for="`${formId}-title`">{{ t('metadata.title') }}</label>
                    <input :id="`${formId}-title`" v-model="form.title" :disabled="!canEdit" />

                    <label :for="`${formId}-artist`">{{ t('metadata.artist') }}</label>
                    <input :id="`${formId}-artist`" v-model="form.artist" :disabled="!canEdit" />

                    <label :for="`${formId}-genre`">{{ t('metadata.genre') }}</label>
                    <input :id="`${formId}-genre`" v-model="form.genre" :disabled="!canEdit" />

                    <label :for="`${formId}-year`">{{ t('metadata.year') }}</label>
                    <input :id="`${formId}-year`" v-model="form.year" :disabled="!canEdit" />
                  </div>
                </div>

                <div class="section">
                  <div class="section-title">{{ t('metadata.albumInfo') }}</div>
                  <div class="form-grid">
                    <label :for="`${formId}-album`">{{ t('metadata.album') }}</label>
                    <input :id="`${formId}-album`" v-model="form.album" :disabled="!canEdit" />

                    <label :for="`${formId}-albumArtist`">{{ t('metadata.albumArtist') }}</label>
                    <input
                      :id="`${formId}-albumArtist`"
                      v-model="form.albumArtist"
                      :disabled="!canEdit"
                    />

                    <template v-for="field in numberFields" :key="field">
                      <label :for="`${formId}-${field}`">{{ t(`metadata.${field}`) }}</label>
                      <div>
                        <input
                          :id="`${formId}-${field}`"
                          v-model="form[field]"
                          inputmode="numeric"
                          :disabled="!canEdit"
                          :aria-invalid="showNumberErrors && invalidNumber(field)"
                          :aria-describedby="
                            showNumberErrors && invalidNumber(field)
                              ? `${formId}-${field}-error`
                              : undefined
                          "
                        />
                        <div
                          v-if="showNumberErrors && invalidNumber(field)"
                          :id="`${formId}-${field}-error`"
                          class="myInputHint"
                        >
                          {{ t(numberErrors[field]) }}
                        </div>
                      </div>
                    </template>
                  </div>
                </div>

                <div class="section">
                  <div class="section-title">{{ t('metadata.peopleInfo') }}</div>
                  <div class="form-grid">
                    <label :for="`${formId}-composer`">{{ t('metadata.composer') }}</label>
                    <input
                      :id="`${formId}-composer`"
                      v-model="form.composer"
                      :disabled="!canEdit"
                    />

                    <label :for="`${formId}-lyricist`">{{ t('metadata.lyricist') }}</label>
                    <input
                      :id="`${formId}-lyricist`"
                      v-model="form.lyricist"
                      :disabled="!canEdit"
                    />

                    <label :for="`${formId}-label`">{{ t('metadata.label') }}</label>
                    <input :id="`${formId}-label`" v-model="form.label" :disabled="!canEdit" />

                    <label :for="`${formId}-catalogNumber`">{{
                      t('metadata.catalogNumber')
                    }}</label>
                    <input
                      :id="`${formId}-catalogNumber`"
                      v-model="form.catalogNumber"
                      :disabled="!canEdit"
                    />

                    <label :for="`${formId}-isrc`">{{ t('metadata.isrc') }}</label>
                    <input :id="`${formId}-isrc`" v-model="form.isrc" :disabled="!canEdit" />
                  </div>
                </div>

                <div class="section">
                  <div class="section-title">{{ t('metadata.otherInfo') }}</div>
                  <div class="form-grid">
                    <label :for="`${formId}-comment`">{{ t('metadata.comment') }}</label>
                    <textarea
                      :id="`${formId}-comment`"
                      v-model="form.comment"
                      rows="2"
                      :disabled="!canEdit"
                    ></textarea>

                    <label :for="`${formId}-lyrics`">{{ t('metadata.lyrics') }}</label>
                    <textarea
                      :id="`${formId}-lyrics`"
                      v-model="form.lyrics"
                      rows="4"
                      :disabled="!canEdit"
                    ></textarea>
                  </div>
                </div>

                <div class="section">
                  <div class="section-title">{{ t('metadata.cover') }}</div>
                  <div class="cover-row">
                    <div class="cover-preview">
                      <img v-if="coverDataUrl" :src="coverDataUrl" :alt="t('metadata.cover')" />
                      <div v-else class="cover-placeholder">{{ t('metadata.noCover') }}</div>
                    </div>
                    <div class="cover-actions">
                      <button
                        ref="chooseCoverBtn"
                        type="button"
                        class="button"
                        :disabled="!canEdit || isWavFile"
                        @keydown.enter.stop="runDialogShortcut($event, onFileButtonClick)"
                        @click="onFileButtonClick"
                      >
                        {{ t('metadata.chooseCover') }}
                      </button>
                      <button
                        ref="removeCoverBtn"
                        type="button"
                        class="button"
                        :disabled="isRemoveDisabled || isWavFile"
                        @keydown.enter.stop="runDialogShortcut($event, handleRemoveCover)"
                        @click="handleRemoveCover"
                      >
                        {{ t('metadata.removeCover') }}
                      </button>
                      <button
                        v-if="showRestoreButton"
                        ref="restoreCoverBtn"
                        type="button"
                        class="button"
                        :disabled="isRestoreDisabled || isWavFile"
                        @keydown.enter.stop="runDialogShortcut($event, handleRestoreCover)"
                        @click="handleRestoreCover"
                      >
                        {{ t('metadata.restoreCover') }}
                      </button>
                    </div>
                  </div>
                  <div class="cover-hint">
                    {{ isWavFile ? t('metadata.coverHintWav') : t('metadata.coverHint') }}
                  </div>
                </div>
              </div>
            </div>
          </OverlayScrollbarsComponent>
        </div>
      </div>

      <div v-if="errorMessage" class="save-status">
        <span ref="saveAlert" role="alert" tabindex="-1">{{ errorMessage }}</span>
        <button v-if="needsReload" type="button" class="button" @click="loadMetadata">
          {{ t('metadata.reloadFromDisk') }}
        </button>
      </div>
      <DialogActionFooter
        :action-label="submitting ? t('metadata.saving') : t('common.save')"
        :action-disabled="!canSave"
        :action-disabled-hint="canEdit && !hasChanges ? t('metadata.noChanges') : ''"
        :cancel-disabled="submitting"
        @confirm="onConfirm"
        @cancel="onCancel"
      />
    </div>

    <input
      ref="fileInputRef"
      class="hidden-input"
      type="file"
      accept="image/*"
      @change="onCoverSelected"
    />
  </div>
</template>

<style scoped lang="scss">
.inner {
  width: 520px;
  height: 520px;
  display: flex;
  flex-direction: column;
  background-color: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
}

.top-block {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.dialog-title {
  font-weight: bold;
}

.body {
  flex: 1;
  min-height: 0;
}

.content {
  padding: 18px 20px 24px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  font-size: 14px;
}

.path-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  color: var(--text-secondary, #888);
}

.filename-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.filename-extension {
  font-size: 14px;
  color: var(--text-secondary, #888);
  min-width: 60px;
}

.filename-input-wrapper {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.myInput {
  width: 100%;
  min-height: 26px;
  background-color: var(--vscode-input-bg, var(--bg-elev));
  border: 1px solid var(--vscode-input-border, var(--border));
  outline: none;
  color: var(--text);
  padding: 4px 8px;
  border-radius: 3px;
  font-size: 13px;
  box-sizing: border-box;
}

.myInput:focus {
  border-color: var(--accent);
}

.myInputHint {
  margin-top: 4px;
  font-size: 12px;
  color: var(--danger-text);
}

.path-value {
  background-color: var(--bg);
  padding: 8px;
  border-radius: 4px;
  border: 1px solid var(--border);
}

.path-text {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
  user-select: text;
}

.loading {
  font-size: 14px;
}

.error-block {
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--danger-text);
}

.error-block span {
  user-select: text;
}

.error-block .text-button {
  padding: 0 12px;
  min-width: 80px;
}

.content .button:focus-visible,
.save-status .button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.form-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.section-title {
  font-weight: bold;
  font-size: 14px;
}

.form-grid {
  display: grid;
  grid-template-columns: min(120px, 32%) minmax(0, 1fr);
  gap: 8px 12px;
  align-items: center;
}

.form-grid label {
  font-size: 13px;
  color: var(--text-secondary, #aaa);
}

.form-grid input,
.form-grid textarea {
  width: 100%;
  box-sizing: border-box;
  min-height: 26px;
  padding: 4px 8px;
  border: 1px solid var(--vscode-input-border, var(--border));
  border-radius: 3px;
  background-color: var(--vscode-input-bg, var(--bg-elev));
  color: var(--text);
  font-size: 13px;
  outline: none;

  &:focus {
    border-color: var(--accent);
  }
}

.myInput[aria-invalid='true'],
.form-grid input[aria-invalid='true'] {
  border-color: var(--danger-text);

  &:focus {
    border-color: var(--danger-text);
  }
}

.form-grid textarea {
  resize: vertical;
  min-height: 60px;
}

.cover-row {
  display: flex;
  gap: 16px;
  align-items: center;
}

.cover-preview {
  flex: 0 0 min(140px, 42%);
  aspect-ratio: 1;
  border: 1px solid var(--border);
  border-radius: 4px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: var(--bg);
}

.cover-preview img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.cover-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: var(--text-secondary, #888);
}

.cover-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.save-status {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 18px;
  max-height: 25vh;
  overflow: auto;
  color: var(--danger-text);
  font-size: 13px;
  overflow-wrap: anywhere;

  span {
    user-select: text;
  }

  .button {
    flex-shrink: 0;
  }
}

.hidden-input {
  display: none;
}

.cover-hint {
  margin-top: 10px;
  font-size: 12px;
  color: var(--text-secondary, #888);
}

.filename-prefill-hint {
  margin-top: 0;
  line-height: 1.4;
}

.musicbrainz-launch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.musicbrainz-hint {
  font-size: 12px;
  color: var(--text-secondary, #888);
  flex: 1;
}
@media (max-width: 420px) {
  .musicbrainz-launch-row,
  .save-status {
    align-items: flex-start;
    flex-direction: column;
  }
  .filename-extension {
    min-width: auto;
  }
}
</style>
