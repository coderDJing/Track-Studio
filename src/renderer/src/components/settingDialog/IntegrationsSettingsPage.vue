<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import { settingDialogContextKey, type SettingDialogContext } from './context'
import { useNeteaseSettings } from './useNeteaseSettings'
import IcloudLibrarySettings from './IcloudLibrarySettings.vue'
import { useAcoustIdKey } from './useAcoustIdKey'
import { djStorageDirs, useDjStorageDirs } from './useDjStorageDirs'
import SettingsPage from './SettingsPage.vue'
import SettingsGroup from './SettingsGroup.vue'
import SettingRow from './SettingRow.vue'
import BooleanSettingRow from './BooleanSettingRow.vue'

const ctx = inject<SettingDialogContext>(settingDialogContextKey)
if (!ctx) throw new Error('settingDialogContext is missing')

const { runtime, setSetting, isSettingVisible, isWindowsPlatform } = ctx

const {
  neteaseQualityOptions,
  neteaseLevelModel,
  neteaseRemovePlaylistLocalFilesOptions,
  neteaseRemovePlaylistLocalFilesModel,
  showNeteaseLibraryIconModel,
  neteaseCacheOptions,
  neteaseCacheModel,
  neteaseCacheUsage,
  neteaseCacheUsageText,
  handleNeteaseCacheLimitChange,
  clearNeteasePreviewCache
} = useNeteaseSettings(runtime, setSetting)

const {
  acoustIdKeyValidating,
  acoustIdKeyErrorText,
  acoustIdHasAppKey,
  openAcoustIdSite,
  handleAcoustIdKeyBlur
} = useAcoustIdKey(runtime, setSetting)
const acoustIdStepsOpen = ref(false)

const { chooseDirectory } = useDjStorageDirs(runtime, setSetting)

const enableExplorerContextMenuModel = computed<boolean>({
  get: () => runtime.setting.enableExplorerContextMenu === true,
  set: (value) => {
    runtime.setting.enableExplorerContextMenu = value
  }
})
</script>

<template>
  <SettingsPage page="integrations">
    <IcloudLibrarySettings v-if="isSettingVisible('icloudLibraryIcon')" />
    <SettingsGroup title-key="settings.groups.netease">
      <BooleanSettingRow
        id="neteaseLibraryIcon"
        control-id="setting-checkbox-showNeteaseLibraryIcon"
      >
        <singleCheckbox
          id="setting-checkbox-showNeteaseLibraryIcon"
          v-model="showNeteaseLibraryIconModel"
          @change="setSetting('neteaseLibraryIcon')"
        />
        <template #details>
          <div class="settings-hint">{{ t('netease.settings.showLibraryIconHint') }}</div>
        </template>
      </BooleanSettingRow>

      <SettingRow id="neteaseQuality" inline>
        <BaseSelect
          v-model="neteaseLevelModel"
          :options="neteaseQualityOptions"
          :width="260"
          @change="setSetting('neteaseQuality')"
        />
        <template #details>
          <div class="settings-hint">{{ t('netease.settings.qualityHint') }}</div>
        </template>
      </SettingRow>

      <SettingRow id="neteaseCache" inline stacked>
        <BaseSelect
          v-model="neteaseCacheModel"
          :options="neteaseCacheOptions"
          :width="260"
          @change="handleNeteaseCacheLimitChange()"
        />
        <template #details>
          <div class="settings-hint">
            {{ t('netease.settings.cacheHint') }}
            <template v-if="neteaseCacheUsage">
              {{ t('netease.settings.cacheUsage', { size: neteaseCacheUsageText }) }}
            </template>
          </div>
          <div class="settings-button-row">
            <button
              type="button"
              class="settings-inline-button"
              @click="clearNeteasePreviewCache()"
            >
              {{ t('netease.settings.clearCache') }}
            </button>
          </div>
        </template>
      </SettingRow>

      <SettingRow id="neteaseRemovePlaylistLocalFiles" inline stacked>
        <BaseSelect
          v-model="neteaseRemovePlaylistLocalFilesModel"
          :options="neteaseRemovePlaylistLocalFilesOptions"
          :width="150"
          @change="setSetting('neteaseRemovePlaylistLocalFiles')"
        />
        <template #details>
          <div class="settings-hint">{{ t('netease.settings.removePlaylistLocalFilesHint') }}</div>
        </template>
      </SettingRow>
    </SettingsGroup>

    <SettingsGroup title-key="settings.groups.metadataRecognition">
      <SettingRow id="acoustIdUserKey" stacked>
        <div class="settings-hint settings-hint--first">
          {{ t('metadata.acoustidSettingSummary') }}
        </div>
        <div class="settings-button-row">
          <button type="button" class="settings-inline-button" @click="openAcoustIdSite">
            {{ t('metadata.acoustidSettingOpenLink') }}
          </button>
          <button
            type="button"
            class="settings-inline-button"
            @click="acoustIdStepsOpen = !acoustIdStepsOpen"
          >
            {{
              acoustIdStepsOpen
                ? t('metadata.acoustidSettingStepsHide')
                : t('metadata.acoustidSettingSteps')
            }}
          </button>
        </div>
        <template v-if="acoustIdStepsOpen">
          <div class="settings-hint">{{ t('metadata.acoustidSettingDesc1') }}</div>
          <div class="settings-hint">{{ t('metadata.acoustidSettingDesc2') }}</div>
          <div class="settings-hint">{{ t('metadata.acoustidSettingDesc3') }}</div>
        </template>
        <div class="settings-acoustid-row">
          <input
            v-model="runtime.setting.acoustIdUserKey"
            class="settings-text-input"
            :class="{ 'settings-text-input--invalid': acoustIdKeyErrorText }"
            :placeholder="t('metadata.acoustidSettingPlaceholder')"
            :disabled="acoustIdKeyValidating"
            @blur="handleAcoustIdKeyBlur"
          />
        </div>
        <div v-if="acoustIdKeyValidating" class="settings-hint">
          {{ t('metadata.acoustidKeyValidating') }}
        </div>
        <div v-else-if="acoustIdKeyErrorText" class="settings-error-text">
          {{ acoustIdKeyErrorText }}
        </div>
        <div v-if="!acoustIdHasAppKey" class="settings-hint">
          {{ t('metadata.acoustidAppKeyMissing') }}
        </div>
        <div class="settings-hint">{{ t('metadata.acoustidSettingRateHint') }}</div>
      </SettingRow>
    </SettingsGroup>

    <SettingsGroup title-key="settings.groups.djLibraries" desc-key="settings.djDirectoryHint">
      <div class="dj-directory-list">
        <SettingRow
          v-for="dir in djStorageDirs"
          :id="dir.id"
          :key="dir.id"
          class="dj-directory-row"
          :label="dir.name"
          :control-id="dir.id"
        >
          <bubbleBoxTrigger
            class="dj-directory-path"
            :class="{ 'is-empty': !runtime.setting[dir.id] }"
            :title="runtime.setting[dir.id]"
            only-when-overflow
          >
            {{ runtime.setting[dir.id] || t(`settings.${dir.id}.notConfigured`) }}
          </bubbleBoxTrigger>
          <button
            :id="dir.id"
            type="button"
            class="settings-inline-button"
            :aria-label="`${dir.name} · ${t(`settings.${dir.id}.chooseButton`)}`"
            @click="chooseDirectory(dir.id)"
          >
            {{ t(`settings.${dir.id}.chooseButton`) }}
          </button>
        </SettingRow>
      </div>
    </SettingsGroup>

    <SettingsGroup v-if="isWindowsPlatform" title-key="settings.groups.systemIntegration">
      <BooleanSettingRow
        id="enableExplorerContextMenu"
        control-id="setting-checkbox-enableExplorerContextMenu"
        stacked
      >
        <singleCheckbox
          id="setting-checkbox-enableExplorerContextMenu"
          v-model="enableExplorerContextMenuModel"
          @change="setSetting('enableExplorerContextMenu')"
        />
      </BooleanSettingRow>
    </SettingsGroup>
  </SettingsPage>
</template>

<style scoped lang="scss">
.dj-directory-list {
  grid-column: 1 / -1;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
}

.dj-directory-list .dj-directory-row {
  display: grid;
  grid-template-columns: 6em minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  border: 0;
  border-radius: 0;

  & + .dj-directory-row {
    border-top: 1px solid var(--border);
  }

  :deep(.settings-row__control) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 12px;
    align-items: center;
  }
}

.dj-directory-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-size: 13px;

  &.is-empty {
    color: var(--text-weak);
  }
}
</style>
