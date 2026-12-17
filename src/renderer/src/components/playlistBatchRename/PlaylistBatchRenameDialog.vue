<script setup lang="ts">
import PlaylistScanNotice from './PlaylistScanNotice.vue'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'

useConfirmDialogPresence()
import { t } from '@renderer/utils/translate'
import type { BatchRenameSongListTarget } from './index'
import openPresetManagerDialog from './presetManagerDialog'
import { usePlaylistBatchRenameDialog } from './usePlaylistBatchRenameDialog'
import type { IBatchRenamePreviewResult, IBatchRenameTrackInput } from 'src/types/globals'

const props = defineProps<{
  title: string
  songLists: BatchRenameSongListTarget[]
  tracks?: IBatchRenameTrackInput[]
}>()

const emits = defineEmits<{
  (event: 'close'): void
  (event: 'proceed', payload: IBatchRenamePreviewResult): void
}>()

const { dialogVisible, closeWithAnimation } = useDialogTransition()
const closing = ref(false)
const managingPresets = ref(false)
const shell = useTemplateRef<HTMLElement>('shell')
const managePresetsBtn = useTemplateRef<HTMLButtonElement>('managePresetsBtn')
const footer = useTemplateRef<InstanceType<typeof DialogActionFooter>>('footer')
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, () => handleClose())
const {
  draftChanged,
  formulaSummary,
  generatePreview,
  previewDisabledHint,
  previewLoading,
  isTemplateBlank,
  presets,
  reloadPresetState,
  sampleFailed,
  requestSamplePreview,
  resolvePreviewStatusLabel,
  sampleItems,
  sampleLoading,
  sourceTracks,
  scanNow,
  scanTotal,
  failedPlaylists,
  scannedTrackCount,
  scanTracks,
  stopPreviewWork,
  scanning,
  scrollbarOptions,
  selectedPresetId,
  selectedPreset,
  switchPreset
} = usePlaylistBatchRenameDialog({
  songLists: props.songLists,
  tracks: props.tracks || []
})

const presetOptions = computed(() =>
  presets.value.map((preset) => ({
    label: preset.name,
    value: preset.id
  }))
)

watch(
  scanning,
  async (isScanning, wasScanning) => {
    if (wasScanning && !isScanning && !closing.value && !managingPresets.value) {
      await nextTick()
      if (typeof document !== 'undefined' && document.activeElement === document.body) {
        shell.value?.focus({ preventScroll: true })
      }
    }
  },
  { flush: 'post' }
)

const handleClose = () => {
  if (managingPresets.value) return
  stopPreviewWork()
  closing.value = true
  closeWithAnimation(() => emits('close'))
}

const handleManagePresets = async () => {
  if (managingPresets.value || previewLoading.value || closing.value) return
  managingPresets.value = true
  try {
    const nextPresetId = await openPresetManagerDialog({
      title: props.title,
      songLists: props.songLists,
      tracks: props.tracks || [],
      selectedPresetId: selectedPresetId.value,
      initialScannedTracks: scanning.value ? undefined : sourceTracks.value,
      initialFailedPlaylists: scanning.value ? undefined : failedPlaylists.value
    })
    reloadPresetState(nextPresetId ?? selectedPresetId.value)
  } finally {
    managingPresets.value = false
    await nextTick()
    if (!closing.value) managePresetsBtn.value?.focus({ preventScroll: true })
  }
}

const handleGeneratePreview = async () => {
  if (previewLoading.value || previewDisabledHint.value || closing.value) return
  footer.value?.focusCancel()
  const result = await generatePreview()
  if (!dialogVisible.value || !result?.items?.length) return
  stopPreviewWork()
  closing.value = true
  closeWithAnimation(() => emits('proceed', result))
}
</script>

<template>
  <div
    class="dialog unselectable"
    :inert="closing || managingPresets"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      v-dialog-drag="'.dialog-title'"
      class="inner"
      ref="shell"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ title }}</div>

      <div class="content">
        <div v-if="scanning" class="scan-panel">
          <div class="scan-title">{{ t('batchRename.scanningTitle') }}</div>
          <div class="scan-desc">
            {{ t('batchRename.scanningDescription', { now: scanNow, total: scanTotal }) }}
          </div>
        </div>

        <OverlayScrollbarsComponent
          v-else
          class="body-scroll"
          :options="scrollbarOptions"
          element="div"
          defer
        >
          <div class="body">
            <PlaylistScanNotice
              v-if="failedPlaylists.length"
              :failed="failedPlaylists"
              :track-count="scannedTrackCount"
              :disabled="previewLoading || managingPresets || closing"
              @retry="scanTracks"
            />
            <div class="toolbar">
              <BaseSelect
                :model-value="selectedPresetId"
                :options="presetOptions"
                width="min(220px, 100%)"
                :disabled="previewLoading || managingPresets"
                :aria-label="t('batchRename.presetListTitle')"
                @change="(value) => (typeof value === 'string' ? switchPreset(value) : null)"
              />
              <button
                ref="managePresetsBtn"
                type="button"
                class="button manage-presets"
                :disabled="previewLoading || managingPresets"
                @click="handleManagePresets"
              >
                {{ t('batchRename.managePresets') }}
              </button>
              <span v-if="draftChanged" class="status-line">{{ t('batchRename.unsaved') }}</span>
            </div>

            <div class="formula-box">
              <div class="formula-name">{{ selectedPreset?.name || '' }}</div>
              <bubbleBoxTrigger tag="div" class="formula-text" :title="formulaSummary || ''">
                {{ formulaSummary || t('batchRename.sampleEmptyTemplate') }}
              </bubbleBoxTrigger>
            </div>

            <div class="sample-box">
              <div class="sample-title">{{ t('batchRename.sampleTitle') }}</div>
              <div v-if="sampleLoading" class="sample-empty">
                {{ t('batchRename.sampleLoading') }}
              </div>
              <div v-else-if="sampleFailed" class="sample-empty" role="status">
                {{ t('batchRename.sampleFailed') }}
                <button type="button" class="button" @click="requestSamplePreview">
                  {{ t('common.retry') }}
                </button>
              </div>
              <div v-else-if="sampleItems.length === 0" class="sample-empty">
                {{
                  isTemplateBlank
                    ? t('batchRename.sampleEmptyTemplate')
                    : t('batchRename.sampleEmpty')
                }}
              </div>
              <div v-else class="sample-list">
                <div v-for="item in sampleItems" :key="item.id" class="sample-row">
                  <div class="sample-line sample-line-source">
                    <span class="sample-label">{{ t('batchRename.sampleOriginalLabel') }}</span>
                    <bubbleBoxTrigger
                      tag="span"
                      class="sample-source"
                      :title="item.originalFileName"
                    >
                      {{ item.originalFileName }}
                    </bubbleBoxTrigger>
                  </div>
                  <div class="sample-line sample-line-target">
                    <span class="sample-label">{{ t('batchRename.sampleTargetLabel') }}</span>
                    <bubbleBoxTrigger
                      tag="span"
                      class="sample-target"
                      :title="item.targetFileName || resolvePreviewStatusLabel(item.status)"
                    >
                      {{ item.targetFileName || resolvePreviewStatusLabel(item.status) }}
                    </bubbleBoxTrigger>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </OverlayScrollbarsComponent>
      </div>

      <DialogActionFooter
        ref="footer"
        :action-label="
          t(previewLoading ? 'batchRename.previewGenerating' : 'batchRename.generatePreview')
        "
        :action-disabled="previewLoading || managingPresets || !!previewDisabledHint"
        :action-disabled-hint="previewDisabledHint"
        :cancel-disabled="managingPresets"
        hide-shortcuts
        :cancel-label="t('common.close')"
        @confirm="handleGeneratePreview"
        @cancel="handleClose"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.inner {
  width: min(900px, calc(100vw - 40px));
  max-width: calc(100vw - 20px);
  height: min(620px, calc(100vh - 40px));
  max-height: calc(100vh - 20px);
  min-height: min(540px, var(--dialog-available-height));
  padding: 0;
  display: flex;
  flex-direction: column;
}

.content {
  flex: 1;
  min-height: 0;
  padding: 16px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.scan-panel {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

.scan-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--text);
}

.scan-desc,
.status-line,
.sample-empty {
  font-size: 12px;
  color: var(--text-weak);
}

.body-scroll {
  flex: 1;
  min-height: 0;
}

.body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-right: 2px;
}

.toolbar {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  align-items: center;
  min-width: 0;
}

.manage-presets:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.formula-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 6px;
}

.formula-name {
  overflow-wrap: anywhere;
  font-size: 12px;
  color: var(--text-weak);
}

.formula-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  color: var(--text);
}

.sample-title {
  font-size: 12px;
  color: var(--text-weak);
  margin-bottom: 6px;
}

.sample-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sample-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 0;
  border-bottom: 1px solid var(--border);
}

.sample-line {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
}

.sample-label,
.sample-source,
.sample-target {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}

.sample-label {
  color: var(--text-weak);
}

.sample-source,
.sample-target {
  color: var(--text);
}

.sample-target {
  color: var(--text-weak);
}

@media (max-width: 480px) {
  .sample-line {
    grid-template-columns: 1fr;
    gap: 4px;
  }
}
</style>
