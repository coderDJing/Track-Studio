<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref } from 'vue'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import ColorPicker from '@renderer/components/ColorPicker.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import singleRadioGroup from '@renderer/components/singleRadioGroup.vue'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import { DEFAULT_ACCENT_COLOR, normalizeAccentColor } from '@renderer/utils/accentColor'
import {
  BROWSER_PLAYER_RIGHT_TRACK_INFO_BPM_KEY,
  BROWSER_PLAYER_RIGHT_TRACK_INFO_COLUMN_KEYS,
  BROWSER_PLAYER_RIGHT_TRACK_INFO_COLUMN_LABEL_KEYS,
  normalizeBrowserPlayerRightTrackInfo,
  type BrowserPlayerRightTrackInfoField
} from '@shared/browserPlayerRightTrackInfo'
import { settingDialogContextKey, type SettingDialogContext } from './context'
import SettingsPage from './SettingsPage.vue'
import SettingsGroup from './SettingsGroup.vue'
import SettingRow from './SettingRow.vue'
import BooleanSettingRow from './BooleanSettingRow.vue'

const ctx = inject<SettingDialogContext>(settingDialogContextKey)
if (!ctx) throw new Error('settingDialogContext is missing')

const { runtime, setSetting, registerBeforeLeaveGuard } = ctx

const accentColorPresets = [
  { color: '#0078d4', label: 'theme.accentPresets.blue' },
  { color: '#7c3aed', label: 'theme.accentPresets.violet' },
  { color: '#c026d3', label: 'theme.accentPresets.magenta' },
  { color: '#dc2626', label: 'theme.accentPresets.red' },
  { color: '#ea580c', label: 'theme.accentPresets.orange' },
  { color: '#ca8a04', label: 'theme.accentPresets.gold' },
  { color: '#16a34a', label: 'theme.accentPresets.green' },
  { color: '#0d9488', label: 'theme.accentPresets.teal' }
]

const currentAccentColor = computed(
  () => normalizeAccentColor(runtime.setting.accentColor) || DEFAULT_ACCENT_COLOR
)

const isCustomAccentColor = computed(() => {
  const color = normalizeAccentColor(runtime.setting.accentColor)
  return !!color && !accentColorPresets.some((preset) => preset.color === color)
})

const selectAccentColor = (color: string) => {
  runtime.setting.accentColor = color === DEFAULT_ACCENT_COLOR ? undefined : color
  void setSetting('accentColor')
}

const onAccentColorPick = (value: string) => {
  const color = normalizeAccentColor(value)
  runtime.setting.accentColor = !color || color === DEFAULT_ACCENT_COLOR ? undefined : color
}

const onAccentColorCommit = () => {
  void setSetting('accentColor')
}

const resetAccentColor = () => {
  runtime.setting.accentColor = undefined
  void setSetting('accentColor')
}

const themeModeOptions = computed(() => [
  { label: t('theme.system'), value: 'system' },
  { label: t('theme.light'), value: 'light' },
  { label: t('theme.dark'), value: 'dark' }
])

const languageOptions = computed(() => [
  { label: '简体中文', value: 'zhCN' },
  { label: 'English', value: 'enUS' }
])

const browserPlayerRightTrackInfoModel = computed<BrowserPlayerRightTrackInfoField>({
  get: () => normalizeBrowserPlayerRightTrackInfo(runtime.setting.browserPlayerRightTrackInfo),
  set: (value) => {
    runtime.setting.browserPlayerRightTrackInfo = normalizeBrowserPlayerRightTrackInfo(value)
  }
})

const browserPlayerRightTrackInfoOptions = computed(() => [
  {
    label: `${t('columns.bpm')}/${t('columns.key')}`,
    value: BROWSER_PLAYER_RIGHT_TRACK_INFO_BPM_KEY
  },
  ...BROWSER_PLAYER_RIGHT_TRACK_INFO_COLUMN_KEYS.map((key) => ({
    label: t(BROWSER_PLAYER_RIGHT_TRACK_INFO_COLUMN_LABEL_KEYS[key]),
    value: key
  }))
])

const userGuideAudience = computed({
  get: () => runtime.setting.userGuideAudience || 'general',
  set: (value: string) => {
    if (value === 'rekordbox' || value === 'general' || value === 'veteran') {
      runtime.setting.userGuideAudience = value
    }
  }
})

const userGuideAudienceOptions = computed(() => [
  { label: t('userGuide.identity.rekordbox'), value: 'rekordbox' },
  { label: t('userGuide.identity.general'), value: 'general' },
  { label: t('userGuide.identity.veteran'), value: 'veteran' }
])

const hideSongCart = computed({
  get: () => runtime.setting.hideSongCart === true,
  set: (value: boolean) => {
    runtime.setting.hideSongCart = value
  }
})

const recentCacheCountDraft = ref<number | string>(
  runtime.setting.recentDialogSelectedSongListMaxCount
)

const handleNumberInputEnter = (event: KeyboardEvent, commit: () => void) => {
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
  commit()
}

let unmounting = false
let inFlightCacheCountSave: { maxCount: number; promise: Promise<void> } | null = null

// 更新“最近使用歌单缓存数量”并按需截断本地缓存
const updateRecentDialogCacheMaxCount = async () => {
  const previous = runtime.setting.recentDialogSelectedSongListMaxCount
  const draft = recentCacheCountDraft.value
  const maxCount =
    typeof draft === 'number' && Number.isFinite(draft) ? Math.max(0, Math.floor(draft)) : previous
  recentCacheCountDraft.value = maxCount
  if (maxCount === previous) return
  if (inFlightCacheCountSave && inFlightCacheCountSave.maxCount === maxCount) {
    await inFlightCacheCountSave.promise
    return
  }
  const task = (async () => {
    try {
      await setSetting('recentDialogSelectedSongListMaxCount', {
        recentDialogSelectedSongListMaxCount: maxCount
      })
    } catch (error) {
      console.error('[settings] failed to save recentDialogSelectedSongListMaxCount', error)
      recentCacheCountDraft.value = previous
      if (!unmounting) {
        const message =
          error instanceof Error && error.message.trim() ? error.message : t('common.unknownError')
        await confirm({
          title: t('common.error'),
          content: [message],
          confirmShow: false
        })
      }
      return
    }
    const keys = [
      'FilterLibrary',
      'CuratedLibrary',
      'MixtapeLibrary',
      'SetLibrary',
      'RekordboxDesktopLibrary'
    ]
    for (const name of keys) {
      const key = 'recentDialogSelectedSongListUUID' + name
      const raw = localStorage.getItem(key)
      if (!raw) continue
      try {
        let arr: string[] = JSON.parse(raw)
        if (Array.isArray(arr) && arr.length > maxCount) {
          arr = arr.slice(0, maxCount)
          localStorage.setItem(key, JSON.stringify(arr))
        }
      } catch {
        // ignore broken cache
      }
    }
  })()
  const entry = { maxCount, promise: task }
  inFlightCacheCountSave = entry
  try {
    await task
  } finally {
    if (inFlightCacheCountSave === entry) inFlightCacheCountSave = null
  }
}

const unregisterLeaveGuard = registerBeforeLeaveGuard(async () => {
  await updateRecentDialogCacheMaxCount()
  return true
})
onBeforeUnmount(() => {
  unmounting = true
  unregisterLeaveGuard()
  void updateRecentDialogCacheMaxCount()
})
</script>

<template>
  <SettingsPage page="general">
    <SettingsGroup title-key="settings.groups.appearance" paired>
      <SettingRow id="themeMode" control-id="setting-select-themeMode" inline>
        <BaseSelect
          id="setting-select-themeMode"
          v-model="runtime.setting.themeMode"
          :options="themeModeOptions"
          width="var(--settings-select-width, 220px)"
          @change="setSetting('themeMode')"
        />
      </SettingRow>

      <SettingRow id="accentColor" inline>
        <div class="settings-accent-control">
          <div class="settings-accent-swatches">
            <button
              v-for="preset in accentColorPresets"
              :key="preset.color"
              type="button"
              class="settings-accent-swatch"
              :class="{ 'settings-accent-swatch--active': currentAccentColor === preset.color }"
              :aria-label="t(preset.label)"
              :aria-pressed="currentAccentColor === preset.color"
              :style="{ backgroundColor: preset.color }"
              @click="selectAccentColor(preset.color)"
            />
            <ColorPicker
              :model-value="currentAccentColor"
              :active="isCustomAccentColor"
              @update:model-value="onAccentColorPick"
              @change="onAccentColorCommit"
            />
          </div>
          <button type="button" class="settings-link-button" @click="resetAccentColor">
            {{ t('theme.accentDefault') }}
          </button>
        </div>
      </SettingRow>
    </SettingsGroup>

    <SettingsGroup title-key="settings.groups.interface" paired>
      <SettingRow id="language" inline>
        <BaseSelect
          v-model="runtime.setting.language"
          :options="languageOptions"
          width="var(--settings-select-width, 220px)"
          @change="setSetting('language')"
        />
      </SettingRow>

      <SettingRow id="browserPlayerRightTrackInfo" inline>
        <BaseSelect
          v-model="browserPlayerRightTrackInfoModel"
          :options="browserPlayerRightTrackInfoOptions"
          width="var(--settings-select-width, 220px)"
          :max-height="280"
          @change="setSetting('browserPlayerRightTrackInfo')"
        />
      </SettingRow>

      <SettingRow
        id="recentDialogSelectedSongListMaxCount"
        control-id="setting-input-recentSongListCache"
        inline
      >
        <input
          id="setting-input-recentSongListCache"
          v-model.number="recentCacheCountDraft"
          class="settings-number-input"
          type="number"
          min="0"
          step="1"
          @change="updateRecentDialogCacheMaxCount()"
          @keydown.enter="handleNumberInputEnter($event, updateRecentDialogCacheMaxCount)"
          @blur="updateRecentDialogCacheMaxCount()"
        />
      </SettingRow>

      <BooleanSettingRow id="hideSongCart" control-id="setting-checkbox-hideSongCart">
        <singleCheckbox
          id="setting-checkbox-hideSongCart"
          v-model="hideSongCart"
          @change="setSetting('hideSongCart')"
        />
      </BooleanSettingRow>
    </SettingsGroup>

    <SettingsGroup title-key="settings.groups.userGuide">
      <SettingRow id="userGuideAudience">
        <singleRadioGroup
          v-model="userGuideAudience"
          name="userGuideIdentity"
          class="settings-guide-options"
          :options="userGuideAudienceOptions"
          :option-font-size="12"
          @change="setSetting('userGuideAudience')"
        />
        <div class="settings-hint">{{ t('userGuide.settingHint') }}</div>
      </SettingRow>
    </SettingsGroup>
  </SettingsPage>
</template>
