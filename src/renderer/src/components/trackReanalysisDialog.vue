<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import singleRadioGroup from '@renderer/components/singleRadioGroup.vue'
import type { TrackAnalysisDialogPurpose, TrackAnalysisDialogResult } from './trackReanalysisDialog'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { buildAnalysisBpmRangeOptions } from '@renderer/utils/analysisBpmRangeUi'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import { t } from '@renderer/utils/translate'
import type { AnalysisDevicePreview } from '@shared/analysisDevice'
import { deviceDetail, previewAnalysisDevice } from '@renderer/utils/analysisDeviceUi'
import {
  normalizeAnalysisBpmRangeId,
  type AnalysisBpmRangePresetId
} from '@shared/analysisBpmRange'
import {
  normalizeAnalysisConcurrencyMode,
  SMOOTH_ANALYSIS_LIMIT,
  type AnalysisConcurrencyMode
} from '@shared/analysisConcurrencyMode'
import {
  isDynamicAnalysisGridAvailable,
  normalizeAnalysisGridMode,
  type AnalysisGridMode
} from '@shared/analysisGridMode'
import {
  ANALYSIS_GRID_MODE_HINT_KEYS,
  buildAnalysisGridModeOptions,
  isAnalysisGridSubmitBlocked
} from '@renderer/utils/analysisGridModeUi'
import { normalizeKeyDetectorMode, type KeyDetectorMode } from '@shared/keyDetectorMode'
import {
  KEY_DETECTOR_MODE_HINT_KEYS,
  buildKeyDetectorModeOptions
} from '@renderer/utils/keyDetectorModeUi'
import {
  applyTrackReanalysisSelectionDependencies,
  hasAnyTrackReanalysisUserSelection,
  isTrackReanalysisBeatGridLocked,
  normalizeTrackReanalysisSelection,
  type TrackReanalysisUserSelection
} from '@shared/trackReanalysisSelection'
import { ensureAnalysisRuntimeForTrackReanalysis } from '@renderer/utils/trackReanalysisRuntimeGate'

const props = defineProps<{
  count: number
  lockedCount?: number
  initialSelection: TrackReanalysisUserSelection
  canSelectStructureAlone: boolean
  purpose?: TrackAnalysisDialogPurpose
  initialBpmRangeId?: AnalysisBpmRangePresetId
  initialConcurrencyMode?: AnalysisConcurrencyMode
  initialGridMode?: AnalysisGridMode
  initialKeyDetectorMode?: KeyDetectorMode
  confirmCallback?: (value: TrackAnalysisDialogResult) => void
  cancelCallback?: () => void
}>()

useConfirmDialogPresence()
const shell = useTemplateRef<HTMLElement>('shell')
let dismissed = false
const purpose = computed(() => props.purpose || 'reanalysis')
const selection = ref(
  applyTrackReanalysisSelectionDependencies(
    normalizeTrackReanalysisSelection(props.initialSelection),
    props.canSelectStructureAlone
  )
)
const selectedBpmRangeId = ref<AnalysisBpmRangePresetId>(
  normalizeAnalysisBpmRangeId(props.initialBpmRangeId)
)
const bpmRangeOptions = computed(() => buildAnalysisBpmRangeOptions(props.initialBpmRangeId))
const selectedGridMode = ref<AnalysisGridMode>(normalizeAnalysisGridMode(props.initialGridMode))
const devicePreview = ref<AnalysisDevicePreview>()
watch(
  () => selection.value.beatGrid,
  async (enabled, _, onCleanup) => {
    if (!enabled) return
    devicePreview.value = undefined
    let current = true
    onCleanup(() => {
      current = false
    })
    const preview = await previewAnalysisDevice()
    if (current) devicePreview.value = preview
  },
  { immediate: true }
)
const deviceText = computed(() => {
  const info = devicePreview.value
  if (!info) return t('tracks.deviceChecking')
  if (info.status === 'ready') return deviceDetail(info.device)
  return t(info.status === 'missing' ? 'tracks.deviceMissing' : 'tracks.deviceCheckFailed')
})
const concurrencyMode = ref(normalizeAnalysisConcurrencyMode(props.initialConcurrencyMode))
const concurrencyOptions = computed(() => [
  { label: t('tracks.analysisSmooth'), value: 'smooth' },
  { label: t('tracks.analysisPerformance'), value: 'performance' }
])
const concurrencyHint = computed(() => {
  if (concurrencyMode.value === 'performance') return t('tracks.analysisPerformanceHint')
  if (selection.value.beatGrid && selectedGridMode.value === 'dynamic') {
    return t('tracks.analysisDynamicConcurrencyHint')
  }
  return t('tracks.analysisSmoothHint', { max: SMOOTH_ANALYSIS_LIMIT })
})
const gateBusy = ref(false)
const gridModeAvailable = isDynamicAnalysisGridAvailable({ isDevelopment: import.meta.env.DEV })
const gridModeOptions = computed(() =>
  buildAnalysisGridModeOptions({ dynamicAvailable: gridModeAvailable })
)
const gridModeHintText = computed(() =>
  gridModeAvailable
    ? t(ANALYSIS_GRID_MODE_HINT_KEYS.dynamicScope)
    : t(ANALYSIS_GRID_MODE_HINT_KEYS.productionDisabled)
)
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const beatGridLocked = computed(() =>
  isTrackReanalysisBeatGridLocked(selection.value, props.canSelectStructureAlone)
)
const selectedKeyDetectorMode = ref<KeyDetectorMode>(
  normalizeKeyDetectorMode(props.initialKeyDetectorMode)
)
const keyDetectorModeOptions = computed(() => buildKeyDetectorModeOptions())
const keyDetectorModeHint = computed(() =>
  selectedKeyDetectorMode.value === 'neural'
    ? t(KEY_DETECTOR_MODE_HINT_KEYS.neuralScope)
    : t(KEY_DETECTOR_MODE_HINT_KEYS.settings)
)
const gridSubmitBlocked = computed(() =>
  isAnalysisGridSubmitBlocked({
    beatGridSelected: selection.value.beatGrid,
    mode: selectedGridMode.value,
    dynamicAvailable: gridModeAvailable
  })
)
const warnGridWithoutStructure = computed(
  () => selection.value.beatGrid && !selection.value.structure
)
const canConfirm = computed(
  () => hasAnyTrackReanalysisUserSelection(selection.value) && !gridSubmitBlocked.value
)
const dialogTitle = computed(() =>
  purpose.value === 'missing' ? t('tracks.analysisDialogTitle') : t('tracks.reanalysisDialogTitle')
)
const gridLockedHint = computed(() => {
  if (!beatGridLocked.value) return ''
  if (selection.value.energy && selection.value.structure && !props.canSelectStructureAlone) {
    return t('tracks.analysisEnergyStructureGridLockedHint')
  }
  return selection.value.energy
    ? t('tracks.analysisEnergyGridLockedHint')
    : t('tracks.analysisGridLockedHint')
})
/** 段落能否单独分析，放在段落的悬停气泡里，不占正文版面。 */
const structureOptionHint = computed(() =>
  props.canSelectStructureAlone
    ? t('tracks.reanalysisStructureAloneHint')
    : t('tracks.reanalysisStructureUnavailableHint')
)
/** 底部提示只在需要用户注意时出现，其余情况不保留空行。 */
const warning = computed(() => {
  if (gridSubmitBlocked.value) return t(ANALYSIS_GRID_MODE_HINT_KEYS.productionDisabled)
  if (warnGridWithoutStructure.value) return t('tracks.analysisGridWithoutStructureHint')
  return ''
})

const confirm = async () => {
  if (dismissed || !canConfirm.value || gridSubmitBlocked.value) return
  // 门禁等待提示框期间，快捷键与连续点击都不能重复提交。
  if (gateBusy.value) return
  const next = applyTrackReanalysisSelectionDependencies(
    selection.value,
    props.canSelectStructureAlone
  )
  if (!hasAnyTrackReanalysisUserSelection(next)) return
  gateBusy.value = true
  if (typeof shell.value?.focus === 'function') {
    shell.value.focus({ preventScroll: true })
  }
  try {
    // 需要分析运行时却没就绪时，在这里就地给出下载中 / 下载确认 / 失败提示，本次不提交。
    const runtimeReady = await ensureAnalysisRuntimeForTrackReanalysis(next)
    if (!runtimeReady || dismissed) {
      if (!dismissed) {
        void nextTick(() => {
          if (typeof shell.value?.focus === 'function') {
            shell.value.focus({ preventScroll: true })
          }
        })
      }
      return
    }
  } finally {
    gateBusy.value = false
  }
  dismissed = true
  closeWithAnimation(() =>
    props.confirmCallback?.({
      selection: next,
      analysisConcurrencyMode: concurrencyMode.value,
      analysisBpmRangeId: next.beatGrid ? selectedBpmRangeId.value : undefined,
      analysisGridMode: next.beatGrid ? selectedGridMode.value : undefined,
      keyDetectorMode: next.key ? selectedKeyDetectorMode.value : undefined
    })
  )
}

const cancel = () => {
  if (dismissed || gateBusy.value) return
  dismissed = true
  closeWithAnimation(() => props.cancelCallback?.())
}

const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, cancel)

const handleShellKeydown = (event: KeyboardEvent) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const key = event.key.toLowerCase()
  if (key === 'e' || event.key === 'Enter') {
    const target = event.target as HTMLElement | null
    if (key === 'enter' && target?.closest?.('button, input, select, textarea, [role="combobox"]'))
      return
    runDialogShortcut(event, () => void confirm())
  }
}

// 只补选依赖网格，避免替换整个 selection 后再次触发同一个监听器。
watch(beatGridLocked, (locked) => {
  if (locked) selection.value.beatGrid = true
})

onUnmounted(() => {
  dismissed = true
})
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
      class="inner track-reanalysis-dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
      @keydown="handleShellKeydown"
    >
      <div :id="titleId" class="dialog-title dialog-header">
        <span>{{ dialogTitle }}</span>
        <span class="analysis-count">· {{ t('tracks.analysisTrackCount', { count }) }}</span>
        <span v-if="lockedCount" class="analysis-count"
          >· {{ t('tracks.analysisLocksSkipped', { count: lockedCount }) }}</span
        >
      </div>

      <div class="analysis-content">
        <div class="analysis-options">
          <div class="analysis-option">
            <bubbleBoxTrigger class="option-checkbox" :title="gridLockedHint">
              <singleCheckbox
                id="reanalysis-option-beat-grid"
                v-model="selection.beatGrid"
                :disabled="beatGridLocked || gateBusy"
              >
                {{ t('tracks.reanalysisOptionBeatGrid') }}
              </singleCheckbox>
            </bubbleBoxTrigger>
            <div class="analysis-fields">
              <div class="analysis-field">
                <span>{{ t('tracks.analysisRangeLabel') }}</span>
                <bubbleBoxTrigger :title="t('settings.analysisBpmRange.dialogHint')">
                  <BaseSelect
                    v-model="selectedBpmRangeId"
                    :aria-label="t('tracks.analysisRangeLabel')"
                    :options="bpmRangeOptions"
                    :disabled="!selection.beatGrid || gateBusy"
                    :show-bubble="false"
                    width="100%"
                    :max-height="280"
                  />
                </bubbleBoxTrigger>
              </div>
              <div class="analysis-field">
                <span>{{ t('tracks.analysisModeLabel') }}</span>
                <bubbleBoxTrigger :title="gridModeHintText">
                  <BaseSelect
                    v-model="selectedGridMode"
                    :aria-label="t('tracks.analysisModeLabel')"
                    :options="gridModeOptions"
                    :disabled="!selection.beatGrid || gateBusy"
                    :show-bubble="false"
                    width="100%"
                    :max-height="200"
                  />
                </bubbleBoxTrigger>
              </div>
            </div>
            <span v-if="gridLockedHint" class="analysis-dependency">{{ gridLockedHint }}</span>
          </div>
          <div class="analysis-option">
            <singleCheckbox id="reanalysis-option-key" v-model="selection.key" :disabled="gateBusy">
              {{ t('tracks.reanalysisOptionKey') }}
            </singleCheckbox>
            <div class="analysis-field">
              <span>{{ t('tracks.analysisAlgorithmLabel') }}</span>
              <bubbleBoxTrigger :title="keyDetectorModeHint">
                <BaseSelect
                  v-model="selectedKeyDetectorMode"
                  :aria-label="t('tracks.analysisAlgorithmLabel')"
                  :options="keyDetectorModeOptions"
                  :disabled="!selection.key || gateBusy"
                  :show-bubble="false"
                  width="100%"
                  :max-height="200"
                />
              </bubbleBoxTrigger>
            </div>
          </div>
          <singleCheckbox
            id="reanalysis-option-waveform"
            v-model="selection.waveform"
            :disabled="gateBusy"
          >
            {{ t('tracks.reanalysisOptionWaveform') }}
          </singleCheckbox>
          <singleCheckbox
            id="reanalysis-option-energy"
            v-model="selection.energy"
            :disabled="gateBusy"
          >
            {{ t('tracks.reanalysisOptionEnergy') }}
          </singleCheckbox>
          <bubbleBoxTrigger tag="div" class="option-checkbox" :title="structureOptionHint">
            <singleCheckbox
              id="reanalysis-option-structure"
              v-model="selection.structure"
              :disabled="gateBusy"
            >
              {{ t('tracks.reanalysisOptionStructure') }}
            </singleCheckbox>
          </bubbleBoxTrigger>
        </div>

        <div class="analysis-concurrency">
          <span>{{ t('tracks.analysisConcurrencyLabel') }}</span>
          <bubbleBoxTrigger :title="t('tracks.analysisConcurrencyHint')" :max-width="340">
            <singleRadioGroup
              v-model="concurrencyMode"
              class="analysis-concurrency-options"
              :aria-label="t('tracks.analysisConcurrencyLabel')"
              :options="concurrencyOptions"
              :disabled="gateBusy"
              :option-font-size="13"
            />
          </bubbleBoxTrigger>
          <div class="analysis-concurrency-hint" aria-live="polite">{{ concurrencyHint }}</div>
          <div v-if="selection.beatGrid" class="analysis-device" role="status">
            <span>{{ t('tracks.devicePreview') }}</span>
            <span
              :class="{
                'device-warning':
                  devicePreview &&
                  (devicePreview.status !== 'ready' || devicePreview.device.backend === 'cpu')
              }"
              >{{ deviceText }}</span
            >
          </div>
        </div>

        <div v-if="warning" class="analysis-warning" role="status">{{ warning }}</div>
      </div>

      <DialogActionFooter
        :action-label="t('tracks.analysisStart')"
        :action-disabled="!canConfirm || gateBusy"
        :cancel-disabled="gateBusy"
        :action-disabled-hint="
          gridSubmitBlocked
            ? t(ANALYSIS_GRID_MODE_HINT_KEYS.productionDisabled)
            : !canConfirm
              ? t('tracks.reanalysisSelectAtLeastOne')
              : ''
        "
        @confirm="confirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.track-reanalysis-dialog {
  width: 440px;
  display: flex;
  flex-direction: column;
  container-type: inline-size;
}

.analysis-count {
  margin-left: 5px;
  color: var(--text-secondary);
  font-weight: 400;
}
.analysis-content {
  min-height: 0;
  overflow: auto;
  padding: 6px 16px 12px;
  font-size: 13px;
}
.analysis-options {
  display: grid;
  gap: 4px;
}
.analysis-option {
  display: grid;
  grid-template-columns: minmax(122px, 1fr) minmax(0, 2fr);
  align-items: start;
  gap: 4px 12px;
  padding: 6px 0 8px;
  border-bottom: 1px solid var(--border);
}
.option-checkbox,
.analysis-options :deep(.checkBoxContainer) {
  display: inline-flex;
  align-items: center;
  min-height: 28px;
  justify-self: start;
}
.analysis-fields {
  display: grid;
  gap: 4px;
}
.analysis-field {
  display: grid;
  grid-template-columns: 68px minmax(0, 1fr);
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
}
.analysis-field :deep(.base-select) {
  box-sizing: border-box;
}
.analysis-dependency {
  grid-column: 1 / -1;
  padding-left: 28px;
  color: var(--text-secondary);
  font-size: 12px;
}
.analysis-concurrency {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 12px;
  margin-top: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--border);
}
.analysis-concurrency .analysis-concurrency-options {
  flex-direction: row;
  flex-wrap: wrap;
}
.analysis-concurrency-hint {
  flex-basis: 100%;
  color: var(--text-secondary);
  font-size: 12px;
}
.analysis-warning {
  margin-top: 8px;
  color: var(--warning-text);
  font-size: 12px;
}
.analysis-device {
  display: flex;
  gap: 8px;
  flex-basis: 100%;
  align-items: baseline;
  padding-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  > span:first-child {
    color: var(--text-secondary);
    flex-shrink: 0;
  }
  .device-warning {
    color: var(--warning-text);
  }
}
@container (max-width: 340px) {
  .analysis-option {
    grid-template-columns: 1fr;
  }
  .analysis-fields,
  .analysis-option > .analysis-field {
    margin-left: 28px;
  }
}
</style>
