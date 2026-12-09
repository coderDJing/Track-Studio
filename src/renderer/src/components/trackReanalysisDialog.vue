<script setup lang="ts">
import hotkeys from 'hotkeys-js'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { buildAnalysisBpmRangeOptions } from '@renderer/utils/analysisBpmRangeUi'
import { t } from '@renderer/utils/translate'
import utils from '@renderer/utils/utils'
import {
  normalizeAnalysisBpmRangeId,
  type AnalysisBpmRangePresetId
} from '@shared/analysisBpmRange'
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

type TrackAnalysisDialogPurpose = 'reanalysis' | 'missing'
type TrackAnalysisDialogResult = {
  selection: TrackReanalysisUserSelection
  analysisBpmRangeId?: AnalysisBpmRangePresetId
  analysisGridMode?: AnalysisGridMode
  keyDetectorMode?: KeyDetectorMode
}

const props = defineProps<{
  count: number
  lockedCount?: number
  initialSelection: TrackReanalysisUserSelection
  canSelectStructureAlone: boolean
  purpose?: TrackAnalysisDialogPurpose
  initialBpmRangeId?: AnalysisBpmRangePresetId
  initialGridMode?: AnalysisGridMode
  initialKeyDetectorMode?: KeyDetectorMode
  confirmCallback?: (value: TrackAnalysisDialogResult) => void
  cancelCallback?: () => void
}>()

useConfirmDialogPresence()
const uuid = uuidV4()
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
  if (!canConfirm.value || gridSubmitBlocked.value) return
  // 门禁等待提示框期间，快捷键与连续点击都不能重复提交。
  if (gateBusy.value) return
  const next = applyTrackReanalysisSelectionDependencies(
    selection.value,
    props.canSelectStructureAlone
  )
  if (!hasAnyTrackReanalysisUserSelection(next)) return
  gateBusy.value = true
  try {
    // 需要分析运行时却没就绪时，在这里就地给出下载中 / 下载确认 / 失败提示，本次不提交。
    const runtimeReady = await ensureAnalysisRuntimeForTrackReanalysis(next)
    if (!runtimeReady) return
  } finally {
    gateBusy.value = false
  }
  closeWithAnimation(() =>
    props.confirmCallback?.({
      selection: next,
      analysisBpmRangeId: next.beatGrid ? selectedBpmRangeId.value : undefined,
      analysisGridMode: next.beatGrid ? selectedGridMode.value : undefined,
      keyDetectorMode: next.key ? selectedKeyDetectorMode.value : undefined
    })
  )
}

const cancel = () => {
  closeWithAnimation(() => props.cancelCallback?.())
}

// 只补选依赖网格，避免替换整个 selection 后再次触发同一个监听器。
watch(beatGridLocked, (locked) => {
  if (locked) selection.value.beatGrid = true
})

onMounted(() => {
  // hotkeys 的 handler 不能返回 Promise，门禁等待期间的重复触发由 gateBusy 拦截。
  hotkeys('E,Enter', uuid, () => {
    void confirm()
  })
  hotkeys('Esc', uuid, cancel)
  utils.setHotkeysScpoe(uuid)
})

onUnmounted(() => {
  utils.delHotkeysScope(uuid)
})
</script>

<template>
  <div class="dialog unselectable" :class="{ 'dialog-visible': dialogVisible }">
    <div v-dialog-drag="'.dialog-title'" class="inner track-reanalysis-dialog">
      <div class="dialog-title dialog-header">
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
                :disabled="beatGridLocked"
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
                    :disabled="!selection.beatGrid"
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
                    :disabled="!selection.beatGrid"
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
            <singleCheckbox id="reanalysis-option-key" v-model="selection.key">
              {{ t('tracks.reanalysisOptionKey') }}
            </singleCheckbox>
            <div class="analysis-field">
              <span>{{ t('tracks.analysisAlgorithmLabel') }}</span>
              <bubbleBoxTrigger :title="keyDetectorModeHint">
                <BaseSelect
                  v-model="selectedKeyDetectorMode"
                  :aria-label="t('tracks.analysisAlgorithmLabel')"
                  :options="keyDetectorModeOptions"
                  :disabled="!selection.key"
                  :show-bubble="false"
                  width="100%"
                  :max-height="200"
                />
              </bubbleBoxTrigger>
            </div>
          </div>
          <singleCheckbox id="reanalysis-option-waveform" v-model="selection.waveform">
            {{ t('tracks.reanalysisOptionWaveform') }}
          </singleCheckbox>
          <singleCheckbox id="reanalysis-option-energy" v-model="selection.energy">
            {{ t('tracks.reanalysisOptionEnergy') }}
          </singleCheckbox>
          <bubbleBoxTrigger tag="div" class="option-checkbox" :title="structureOptionHint">
            <singleCheckbox id="reanalysis-option-structure" v-model="selection.structure">
              {{ t('tracks.reanalysisOptionStructure') }}
            </singleCheckbox>
          </bubbleBoxTrigger>
        </div>

        <div v-if="warning" class="analysis-warning" role="status">{{ warning }}</div>
      </div>

      <DialogActionFooter
        :action-label="t('tracks.analysisStart')"
        :action-disabled="!canConfirm || gateBusy"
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
  width: 416px;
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
  grid-template-columns: minmax(110px, 1fr) minmax(0, 1.6fr);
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
  grid-template-columns: minmax(62px, 1fr) minmax(0, 1.65fr);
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
.analysis-warning {
  margin-top: 8px;
  color: var(--warning-text);
  font-size: 12px;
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
