<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onUnmounted, reactive } from 'vue'
import {
  normalizeMetadataFillSourcePreference,
  normalizeMetadataFillThresholds,
  type MetadataFillSource
} from '@shared/metadataFillConfidence'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import singleRadioGroup from '@renderer/components/singleRadioGroup.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import hintIconAsset from '@renderer/assets/hint.svg?asset'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import { buildAnalysisBpmRangeOptions } from '@renderer/utils/analysisBpmRangeUi'
import {
  normalizeAnalysisBpmRangeId,
  type AnalysisBpmRangePresetId
} from '@shared/analysisBpmRange'
import { ANALYSIS_GRID_MODE_HINT_KEYS } from '@renderer/utils/analysisGridModeUi'
import { useAnalysisGridModeSetting } from './useAnalysisGridModeSetting'
import { formatAnalysisRuntimeBytes } from '@renderer/utils/analysisRuntimeDownloadUi'
import { settingDialogContextKey, type SettingDialogContext } from './context'
import { useUltraStemModel } from './useUltraStemModel'
import { useAudioExtSettings } from './useAudioExtSettings'
import SettingsPage from './SettingsPage.vue'
import SettingsGroup from './SettingsGroup.vue'
import SettingRow from './SettingRow.vue'
import BooleanSettingRow from './BooleanSettingRow.vue'

const ctx = inject<SettingDialogContext>(settingDialogContextKey)
if (!ctx) throw new Error('settingDialogContext is missing')

const { runtime, setSetting } = ctx
const hintIcon = hintIconAsset

const analysisBpmRangeModel = computed<AnalysisBpmRangePresetId>({
  get: () => normalizeAnalysisBpmRangeId(runtime.setting.analysisBpmRange),
  set: (value) => {
    runtime.setting.analysisBpmRange = normalizeAnalysisBpmRangeId(value)
  }
})

const analysisBpmRangeOptions = computed(() =>
  buildAnalysisBpmRangeOptions(analysisBpmRangeModel.value)
)

const {
  available: analysisGridModeAvailable,
  model: analysisGridModeModel,
  options: analysisGridModeOptions,
  hint: analysisGridModeHint
} = useAnalysisGridModeSetting(runtime)

const showIdleAnalysisStatusModel = computed<boolean>({
  get: () => runtime.setting.showIdleAnalysisStatus === true,
  set: (value) => {
    runtime.setting.showIdleAnalysisStatus = value
  }
})

const {
  ultraModelInfo,
  ultraModelStatusText,
  ultraModelLoading,
  ultraModelLoadError,
  ultraModelRemoving,
  refreshUltraModelInfo,
  removeUltraModel
} = useUltraStemModel()
const { allFormats, audioExt, isLastSelectedFormat, extChange } = useAudioExtSettings(
  runtime,
  setSetting
)

const autoFillSkipCompletedModel = computed<boolean>({
  get: () => runtime.setting.autoFillSkipCompleted !== false,
  set: (value) => {
    runtime.setting.autoFillSkipCompleted = value
  }
})

const fillThresholdDraft = reactive({
  auto: runtime.setting.metadataFillAutoSimilarity ?? 96,
  confirm: runtime.setting.metadataFillConfirmSimilarity ?? 60
})

function commitFillThresholds() {
  const normalized = normalizeMetadataFillThresholds(
    fillThresholdDraft.auto,
    fillThresholdDraft.confirm
  )
  fillThresholdDraft.auto = normalized.autoPercent
  fillThresholdDraft.confirm = normalized.confirmPercent
  const autoChanged = runtime.setting.metadataFillAutoSimilarity !== normalized.autoPercent
  const confirmChanged = runtime.setting.metadataFillConfirmSimilarity !== normalized.confirmPercent
  if (!autoChanged && !confirmChanged) {
    return
  }
  runtime.setting.metadataFillAutoSimilarity = normalized.autoPercent
  runtime.setting.metadataFillConfirmSimilarity = normalized.confirmPercent
  void setSetting(autoChanged ? 'metadataFillAutoSimilarity' : 'metadataFillConfirmSimilarity')
}

const unregisterFillThresholdGuard = ctx.registerBeforeLeaveGuard(() => {
  commitFillThresholds()
  return true
})
onBeforeUnmount(() => {
  commitFillThresholds()
})
onUnmounted(() => {
  unregisterFillThresholdGuard()
})

const sourcePreferenceModel = computed<MetadataFillSource>({
  get: () => normalizeMetadataFillSourcePreference(runtime.setting.metadataFillSourcePreference),
  set: (value) => {
    runtime.setting.metadataFillSourcePreference = value
  }
})

const sourcePreferenceOptions = computed(() => [
  { label: t('metadata.autoFillSourceFingerprint'), value: 'acoustid' as const },
  { label: t('metadata.autoFillSourceMusicBrainz'), value: 'musicbrainz' as const },
  { label: t('metadata.autoFillSourceDiscogs'), value: 'discogs' as const }
])

const fingerprintMode = computed<'pcm' | 'file'>(() => runtime.setting.fingerprintMode || 'pcm')

const onFingerprintModeSelect = async (nextValue: string) => {
  const mode = nextValue === 'file' ? 'file' : 'pcm'
  if (mode === fingerprintMode.value) return
  const res = await confirm({
    title: t('fingerprints.mode'),
    content: [t('fingerprints.modeIncompatibleWarning')],
    confirmShow: true,
    confirmText: t('common.confirm')
  })
  if (res !== 'confirm') return
  runtime.setting.fingerprintMode = mode
  await setSetting('fingerprintMode')
}
</script>

<template>
  <SettingsPage page="analysis">
    <SettingsGroup title-key="settings.groups.analysis">
      <SettingRow id="analysisBpmRange" inline>
        <BaseSelect
          v-model="analysisBpmRangeModel"
          :options="analysisBpmRangeOptions"
          :width="220"
          :max-height="280"
          @change="setSetting('analysisBpmRange')"
        />
        <template #details>
          <div class="settings-hint">{{ t('settings.analysisBpmRange.settingsHint') }}</div>
          <div class="settings-hint">{{ t('settings.analysisBpmRange.settingsScopeHint') }}</div>
        </template>
      </SettingRow>

      <SettingRow id="analysisGridMode" inline>
        <bubbleBoxTrigger
          tag="div"
          class="settings-inline-select"
          :title="
            analysisGridModeAvailable ? '' : t(ANALYSIS_GRID_MODE_HINT_KEYS.productionDisabled)
          "
        >
          <BaseSelect
            v-model="analysisGridModeModel"
            :options="analysisGridModeOptions"
            :width="220"
            :max-height="200"
            @change="setSetting('analysisGridMode')"
          />
        </bubbleBoxTrigger>
        <template #details>
          <div class="settings-hint">{{ analysisGridModeHint }}</div>
          <div v-if="!analysisGridModeAvailable" class="settings-hint settings-hint--warning">
            {{ t(ANALYSIS_GRID_MODE_HINT_KEYS.productionDisabled) }}
          </div>
        </template>
      </SettingRow>

      <BooleanSettingRow
        id="showIdleAnalysisStatus"
        control-id="setting-checkbox-showIdleAnalysisStatus"
      >
        <singleCheckbox
          id="setting-checkbox-showIdleAnalysisStatus"
          v-model="showIdleAnalysisStatusModel"
          @change="setSetting('showIdleAnalysisStatus')"
        />
      </BooleanSettingRow>
    </SettingsGroup>

    <SettingsGroup title-key="settings.groups.stemModel">
      <SettingRow id="ultraStemModel">
        <div class="settings-hint settings-hint--first">
          {{ t('settings.ultraStemModel.desc') }}
        </div>
        <div class="settings-model-status">
          <span>{{ ultraModelStatusText }}</span>
          <span v-if="ultraModelInfo?.alreadyAvailable">
            {{
              t('settings.ultraStemModel.diskUsage', {
                size: formatAnalysisRuntimeBytes(ultraModelInfo.installedSize)
              })
            }}
          </span>
        </div>
        <div
          v-if="ultraModelInfo?.alreadyAvailable || ultraModelLoadError"
          class="settings-button-row"
        >
          <button
            v-if="ultraModelLoadError"
            type="button"
            class="settings-inline-button"
            :disabled="ultraModelLoading"
            @click="refreshUltraModelInfo()"
          >
            {{ t('common.retry') }}
          </button>
          <button
            v-if="ultraModelInfo?.alreadyAvailable"
            type="button"
            class="settings-inline-button settings-inline-button--danger"
            :disabled="ultraModelRemoving"
            :aria-busy="ultraModelRemoving"
            @click="removeUltraModel()"
          >
            {{ t('settings.ultraStemModel.removeButton') }}
          </button>
        </div>
      </SettingRow>
    </SettingsGroup>

    <SettingsGroup title-key="settings.groups.metadata">
      <BooleanSettingRow
        id="autoFillSkipCompleted"
        control-id="setting-checkbox-autoFillSkipCompleted"
      >
        <singleCheckbox
          id="setting-checkbox-autoFillSkipCompleted"
          v-model="autoFillSkipCompletedModel"
          @change="setSetting('autoFillSkipCompleted')"
        />
        <template #details>
          <div class="settings-hint">{{ t('metadata.autoFillSkipCompletedHint') }}</div>
        </template>
      </BooleanSettingRow>

      <SettingRow id="metadataFillAutoSimilarity" control-id="setting-input-metadataFillAuto">
        <div class="settings-number-row">
          <input
            id="setting-input-metadataFillAuto"
            v-model.number="fillThresholdDraft.auto"
            class="settings-number-input"
            type="number"
            min="1"
            max="100"
            step="1"
            @blur="commitFillThresholds"
            @change="commitFillThresholds"
            @keydown.enter="commitFillThresholds"
          />
          <span class="settings-unit">%</span>
        </div>
        <template #details>
          <div class="settings-hint">{{ t('metadata.autoFillAutoSimilarityHint') }}</div>
        </template>
      </SettingRow>

      <SettingRow id="metadataFillConfirmSimilarity" control-id="setting-input-metadataFillConfirm">
        <div class="settings-number-row">
          <input
            id="setting-input-metadataFillConfirm"
            v-model.number="fillThresholdDraft.confirm"
            class="settings-number-input"
            type="number"
            min="0"
            max="99"
            step="1"
            @blur="commitFillThresholds"
            @change="commitFillThresholds"
            @keydown.enter="commitFillThresholds"
          />
          <span class="settings-unit">%</span>
        </div>
        <template #details>
          <div class="settings-hint">{{ t('metadata.autoFillConfirmSimilarityHint') }}</div>
        </template>
      </SettingRow>

      <SettingRow id="metadataFillSourcePreference" inline>
        <BaseSelect
          v-model="sourcePreferenceModel"
          :options="sourcePreferenceOptions"
          :width="220"
          :max-height="200"
          @change="setSetting('metadataFillSourcePreference')"
        />
        <template #details>
          <div class="settings-hint">{{ t('metadata.autoFillSourcePreferenceHint') }}</div>
        </template>
      </SettingRow>

      <SettingRow id="fingerprintMode">
        <singleRadioGroup
          :model-value="fingerprintMode"
          name="fpMode"
          :options="[
            { label: t('fingerprints.modePCM'), value: 'pcm' },
            { label: t('fingerprints.modeFile'), value: 'file' }
          ]"
          @update:model-value="onFingerprintModeSelect"
        >
          <template #option="{ opt }">
            <span class="label">{{ opt.label }}</span>
            <bubbleBoxTrigger
              tag="button"
              type="button"
              class="settings-hint-button"
              :title="
                opt.value === 'pcm' ? t('fingerprints.modePCMHint') : t('fingerprints.modeFileHint')
              "
              :aria-label="
                opt.value === 'pcm' ? t('fingerprints.modePCMHint') : t('fingerprints.modeFileHint')
              "
              :max-width="360"
              @mousedown.stop.prevent
              @click.stop.prevent
            >
              <img
                :src="hintIcon"
                alt=""
                class="settings-hint-icon theme-icon"
                :draggable="false"
              />
            </bubbleBoxTrigger>
          </template>
        </singleRadioGroup>
        <div class="settings-hint">{{ t('fingerprints.modeIncompatibleWarning') }}</div>
      </SettingRow>

      <SettingRow id="scanFormats">
        <div class="settings-format-list">
          <div v-for="format in allFormats" :key="format" class="settings-format-item">
            <label :for="'setting-checkbox-ext-' + format">.{{ format }}</label>
            <singleCheckbox
              :id="'setting-checkbox-ext-' + format"
              v-model="audioExt[format]"
              :disabled="isLastSelectedFormat(format)"
              @change="extChange()"
            />
          </div>
        </div>
      </SettingRow>
    </SettingsGroup>
  </SettingsPage>
</template>
