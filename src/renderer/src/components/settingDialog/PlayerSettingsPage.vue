<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, reactive } from 'vue'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import {
  PLAYBACK_RANGE_SECTION_KINDS,
  PLAYBACK_RANGE_SECTION_OPTIONS,
  PLAYBACK_RANGE_SECTION_PRE_ROLL_BARS,
  normalizePlaybackRangeSectionKinds,
  normalizePlaybackRangeSectionPreRollBars,
  type PlaybackRangeMode,
  type PlaybackRangeSectionMatchMode,
  type PlaybackRangeSectionPreRollBars
} from '@shared/playbackRange'
import type { SongStructureSectionKind } from '@shared/songStructure'
import { settingDialogContextKey, type SettingDialogContext } from './context'
import { useAudioOutputDevices } from './useAudioOutputDevices'
import SettingsPage from './SettingsPage.vue'
import SettingsGroup from './SettingsGroup.vue'
import SettingRow from './SettingRow.vue'
import BooleanSettingRow from './BooleanSettingRow.vue'

const ctx = inject<SettingDialogContext>(settingDialogContextKey)
if (!ctx) throw new Error('settingDialogContext is missing')

const { runtime, setSetting, registerBeforeLeaveGuard } = ctx

type SeekTimeKey = 'fastForwardTime' | 'fastBackwardTime'
const seekTimeDraft = reactive<Record<SeekTimeKey, number | string>>({
  fastForwardTime: runtime.setting.fastForwardTime,
  fastBackwardTime: runtime.setting.fastBackwardTime
})

function commitSeekTime(key: SeekTimeKey) {
  const draft = seekTimeDraft[key]
  const rawSeconds =
    typeof draft === 'number' && Number.isFinite(draft) ? Math.trunc(draft) : runtime.setting[key]
  const value =
    key === 'fastForwardTime'
      ? Math.max(1, Math.abs(rawSeconds) || 1)
      : Math.min(-1, rawSeconds > 0 ? -rawSeconds : rawSeconds)
  seekTimeDraft[key] = value
  if (runtime.setting[key] === value) return
  runtime.setting[key] = value
  void setSetting(key)
}

function handleSeekTimeEnter(key: SeekTimeKey, event: KeyboardEvent) {
  if (
    event.isComposing ||
    event.keyCode === 229 ||
    event.repeat ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return
  }
  event.preventDefault()
  commitSeekTime(key)
}

const flushSeekTimes = () => {
  commitSeekTime('fastForwardTime')
  commitSeekTime('fastBackwardTime')
}

const unregisterLeaveGuard = registerBeforeLeaveGuard(() => {
  flushSeekTimes()
  return true
})
onBeforeUnmount(() => {
  unregisterLeaveGuard()
  flushSeekTimes()
})

const {
  audioOutputError,
  audioOutputSupported,
  audioOutputSelectOptions,
  selectedAudioOutputId,
  isEnumeratingAudioOutputs,
  refreshAudioOutputDevices,
  handleAudioOutputChange
} = useAudioOutputDevices(runtime)

const rekordboxWaveformOptions = computed(() => [
  { label: t('player.waveformFollowUsb'), value: 'usb' },
  { label: 'BLUE', value: 'blue' },
  { label: 'RGB', value: 'rgb' },
  { label: '3Band', value: 'threeBand' }
])

const waveformModeOptions = computed(() => [
  { label: t('player.waveformModeHalf'), value: 'half' },
  { label: t('player.waveformModeFull'), value: 'full' }
])

const keyDisplayStyleOptions = computed(() => [
  { label: t('player.keyDisplayStyleClassic'), value: 'Classic' },
  { label: t('player.keyDisplayStyleCamelot'), value: 'Camelot' }
])

const showTitleAudioVisualizerModel = computed<boolean>({
  get: () => runtime.setting.showTitleAudioVisualizer !== false,
  set: (value) => {
    runtime.setting.showTitleAudioVisualizer = value
  }
})

const playbackRangeModeModel = computed<PlaybackRangeMode>({
  get: () => (runtime.setting.playbackRangeMode === 'section' ? 'section' : 'custom'),
  set: (value) => {
    runtime.setting.playbackRangeMode = value
  }
})

const playbackRangeSectionMatchModeModel = computed<PlaybackRangeSectionMatchMode>({
  get: () => {
    const value = runtime.setting.playbackRangeSectionMatchMode
    return value === 'first' || value === 'last' ? value : 'all'
  },
  set: (value) => {
    runtime.setting.playbackRangeSectionMatchMode = value
  }
})

const preRollBars = computed<PlaybackRangeSectionPreRollBars>({
  get: () =>
    normalizePlaybackRangeSectionPreRollBars(runtime.setting.playbackRangeSectionPreRollBars),
  set: (value) => {
    runtime.setting.playbackRangeSectionPreRollBars = value
  }
})

const preRollOptions = computed(() =>
  PLAYBACK_RANGE_SECTION_PRE_ROLL_BARS.map((value) => ({
    value,
    label:
      value === 0
        ? t('player.playbackRangeSectionStart')
        : t('player.playbackRangeSectionEarlier', { count: value })
  }))
)

const playbackRangeModeOptions = computed(() => [
  { label: t('player.playbackRangeModeCustom'), value: 'custom' },
  { label: t('player.playbackRangeModeSection'), value: 'section' }
])

const playbackRangeSectionMatchModeOptions = computed(() => [
  { label: t('player.playbackRangeSectionMatchAll'), value: 'all' },
  { label: t('player.playbackRangeSectionMatchFirst'), value: 'first' },
  { label: t('player.playbackRangeSectionMatchLast'), value: 'last' }
])

const playbackRangeSelectedSectionKinds = computed(
  () => new Set(normalizePlaybackRangeSectionKinds(runtime.setting.playbackRangeSectionKinds))
)

const playbackRangeSectionKindOptions = computed(() => {
  const selected = playbackRangeSelectedSectionKinds.value
  return PLAYBACK_RANGE_SECTION_OPTIONS.map(({ label, kinds }) => {
    const count = kinds.filter((kind) => selected.has(kind)).length
    const checked = count === kinds.length
    const indeterminate = count > 0 && !checked
    const disabled = checked && count === selected.size
    return {
      label,
      kinds,
      checked,
      indeterminate,
      disabled,
      hint: disabled
        ? t('player.playbackRangeLastSection')
        : indeterminate
          ? t('player.playbackRangePartialSection')
          : ''
    }
  })
})

const togglePlaybackRangeSectionKind = (kinds: SongStructureSectionKind[], checked: boolean) => {
  const activeBefore =
    typeof document !== 'undefined' &&
    typeof HTMLElement !== 'undefined' &&
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  const checkboxList = activeBefore?.closest('.settings-checkbox-list') ?? null
  const selected = new Set(playbackRangeSelectedSectionKinds.value)
  for (const kind of kinds) {
    if (checked) selected.add(kind)
    else selected.delete(kind)
  }
  if (!selected.size) return
  runtime.setting.playbackRangeSectionKinds = PLAYBACK_RANGE_SECTION_KINDS.filter((item) =>
    selected.has(item)
  )
  void setSetting('playbackRangeSectionKinds')
  if (checkboxList && typeof document !== 'undefined') {
    void nextTick(() => {
      if (document.activeElement === document.body) {
        checkboxList
          .querySelector<HTMLInputElement>('input[type="checkbox"]:not(:disabled)')
          ?.focus({ preventScroll: true })
      }
    })
  }
}
</script>

<template>
  <SettingsPage page="player">
    <SettingsGroup title-key="settings.groups.playerBehavior" paired>
      <BooleanSettingRow id="autoPlayNextSong" control-id="setting-checkbox-autoPlayNext">
        <singleCheckbox
          id="setting-checkbox-autoPlayNext"
          v-model="runtime.setting.autoPlayNextSong"
          @change="setSetting('autoPlayNextSong')"
        />
      </BooleanSettingRow>

      <SettingRow id="audioOutputDeviceId" control-id="setting-audio-output-device" inline>
        <BaseSelect
          id="setting-audio-output-device"
          :aria-label="t('player.audioOutputDevice')"
          :model-value="selectedAudioOutputId"
          :options="audioOutputSelectOptions"
          width="var(--settings-select-width, 240px)"
          :disabled="!audioOutputSupported"
          @change="handleAudioOutputChange"
        />
        <template #details>
          <div v-if="audioOutputError" class="settings-error-text" role="alert">
            {{ audioOutputError }}
          </div>
          <div v-if="audioOutputError && audioOutputSupported" class="settings-button-row">
            <button
              type="button"
              class="settings-inline-button"
              :disabled="isEnumeratingAudioOutputs"
              @click="void refreshAudioOutputDevices()"
            >
              {{ t('common.retry') }}
            </button>
          </div>
          <div v-else-if="isEnumeratingAudioOutputs" class="settings-hint" role="status">
            {{ t('player.audioOutputRefreshing') }}
          </div>
        </template>
      </SettingRow>

      <SettingRow id="fastForwardTime" control-id="setting-input-fastForward" inline>
        <div class="settings-number-row">
          <input
            id="setting-input-fastForward"
            v-model.number="seekTimeDraft.fastForwardTime"
            class="settings-number-input"
            type="number"
            min="1"
            step="1"
            @change="commitSeekTime('fastForwardTime')"
            @keydown.enter="handleSeekTimeEnter('fastForwardTime', $event)"
            @blur="commitSeekTime('fastForwardTime')"
          />
          <span class="settings-unit">{{ t('player.seconds') }}</span>
        </div>
      </SettingRow>

      <SettingRow id="fastBackwardTime" control-id="setting-input-fastBackward" inline>
        <div class="settings-number-row">
          <input
            id="setting-input-fastBackward"
            v-model.number="seekTimeDraft.fastBackwardTime"
            class="settings-number-input"
            type="number"
            max="-1"
            step="1"
            @change="commitSeekTime('fastBackwardTime')"
            @keydown.enter="handleSeekTimeEnter('fastBackwardTime', $event)"
            @blur="commitSeekTime('fastBackwardTime')"
          />
          <span class="settings-unit">{{ t('player.seconds') }}</span>
        </div>
      </SettingRow>
    </SettingsGroup>

    <SettingsGroup title-key="settings.groups.playerDisplay" paired>
      <SettingRow id="waveformMode" inline>
        <BaseSelect
          v-model="runtime.setting.waveformMode"
          :options="waveformModeOptions"
          width="var(--settings-select-width, 220px)"
          @change="setSetting('waveformMode')"
        />
      </SettingRow>

      <SettingRow id="rekordboxWaveformStyle" inline>
        <BaseSelect
          v-model="runtime.setting.rekordboxWaveformStyle"
          :options="rekordboxWaveformOptions"
          width="var(--settings-select-width, 220px)"
          @change="setSetting('rekordboxWaveformStyle')"
        />
      </SettingRow>

      <SettingRow id="keyDisplayStyle" inline>
        <BaseSelect
          v-model="runtime.setting.keyDisplayStyle"
          :options="keyDisplayStyleOptions"
          width="var(--settings-select-width, 220px)"
          @change="setSetting('keyDisplayStyle')"
        />
      </SettingRow>

      <BooleanSettingRow
        id="hiddenPlayControlArea"
        control-id="setting-checkbox-hideControlsShowWaveform"
      >
        <singleCheckbox
          id="setting-checkbox-hideControlsShowWaveform"
          v-model="runtime.setting.hiddenPlayControlArea"
          @change="setSetting('hiddenPlayControlArea')"
        />
      </BooleanSettingRow>

      <BooleanSettingRow
        id="showTitleAudioVisualizer"
        control-id="setting-checkbox-showTitleAudioVisualizer"
      >
        <singleCheckbox
          id="setting-checkbox-showTitleAudioVisualizer"
          v-model="showTitleAudioVisualizerModel"
          @change="setSetting('showTitleAudioVisualizer')"
        />
      </BooleanSettingRow>
    </SettingsGroup>

    <SettingsGroup title-key="settings.groups.playbackRange">
      <BooleanSettingRow id="enablePlaybackRange" control-id="setting-checkbox-enablePlaybackRange">
        <bubbleBoxTrigger :title="t('horizontalBrowse.playbackRangeKeyboardHint')" shortcut="R">
          <singleCheckbox
            id="setting-checkbox-enablePlaybackRange"
            v-model="runtime.setting.enablePlaybackRange"
            @change="setSetting('enablePlaybackRange')"
          />
        </bubbleBoxTrigger>
      </BooleanSettingRow>

      <template v-if="runtime.setting.enablePlaybackRange">
        <SettingRow id="playbackRangeMode" inline>
          <BaseSelect
            v-model="playbackRangeModeModel"
            :options="playbackRangeModeOptions"
            width="var(--settings-select-width, 220px)"
            @change="setSetting('playbackRangeMode')"
          />
        </SettingRow>

        <template v-if="playbackRangeModeModel === 'section'">
          <SettingRow id="playbackRangeSectionKinds">
            <div class="settings-checkbox-list">
              <bubbleBoxTrigger
                v-for="option in playbackRangeSectionKindOptions"
                :key="option.label"
                :title="option.hint"
              >
                <singleCheckbox
                  :id="`setting-checkbox-playbackRangeSection-${option.kinds[0]}`"
                  :model-value="option.checked"
                  :indeterminate="option.indeterminate"
                  :disabled="option.disabled"
                  @change="(checked) => togglePlaybackRangeSectionKind(option.kinds, checked)"
                >
                  {{ option.label }}
                </singleCheckbox>
              </bubbleBoxTrigger>
            </div>
          </SettingRow>

          <SettingRow id="playbackRangeSectionMatchMode" inline>
            <BaseSelect
              v-model="playbackRangeSectionMatchModeModel"
              :options="playbackRangeSectionMatchModeOptions"
              width="var(--settings-select-width, 220px)"
              @change="setSetting('playbackRangeSectionMatchMode')"
            />
          </SettingRow>
          <SettingRow id="playbackRangeSectionPreRollBars" inline>
            <BaseSelect
              v-model="preRollBars"
              :options="preRollOptions"
              width="var(--settings-select-width, 220px)"
              @change="setSetting('playbackRangeSectionPreRollBars')"
            />
          </SettingRow>
        </template>
      </template>
    </SettingsGroup>
  </SettingsPage>
</template>
