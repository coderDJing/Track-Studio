<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, useTemplateRef } from 'vue'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import { settingDialogContextKey, type SettingDialogContext } from './context'
import { usePreviewCacheUsage } from './usePreviewCacheUsage'
import { useNeteaseSettings } from './useNeteaseSettings'
import IcloudLibrarySettings from './IcloudLibrarySettings.vue'
import { useAcoustIdKey } from './useAcoustIdKey'
import { useDiscogsToken } from './useDiscogsToken'
import { djStorageDirs, useDjStorageDirs } from './useDjStorageDirs'
import SettingsPage from './SettingsPage.vue'
import SettingsGroup from './SettingsGroup.vue'
import SettingRow from './SettingRow.vue'
import BooleanSettingRow from './BooleanSettingRow.vue'

const ctx = inject<SettingDialogContext>(settingDialogContextKey)
if (!ctx) throw new Error('settingDialogContext is missing')

const { runtime, setSetting, isSettingVisible, isWindowsPlatform, registerBeforeLeaveGuard } = ctx

const {
  neteaseQualityOptions,
  neteaseLevelModel,
  neteaseRemovePlaylistLocalFilesOptions,
  neteaseRemovePlaylistLocalFilesModel,
  showNeteaseLibraryIconModel,
  neteaseCacheOptions,
  neteaseCacheModel,
  neteaseCacheError,
  neteaseClearing,
  neteaseCacheUsageText,
  handleNeteaseCacheLimitChange,
  clearNeteasePreviewCache
} = useNeteaseSettings(runtime, setSetting)

const {
  acoustIdKeyDraft,
  acoustIdKeyValidating,
  acoustIdKeyErrorText,
  acoustIdKeySaved,
  acoustIdKeyDirty,
  acoustIdHasAppKey,
  openAcoustIdSite,
  handleAcoustIdKeyBlur,
  revertAcoustIdKeyDraft
} = useAcoustIdKey(runtime, setSetting)
const acoustIdStepsOpen = ref(false)
const acoustIdInputRef = useTemplateRef<HTMLInputElement>('acoustIdInputRef')
const {
  discogsTokenDraft,
  discogsTokenValidating,
  discogsTokenErrorText,
  discogsTokenSaved,
  discogsTokenDirty,
  openDiscogsDeveloperSettings,
  handleDiscogsTokenBlur,
  revertDiscogsTokenDraft
} = useDiscogsToken(runtime, setSetting)
const discogsStepsOpen = ref(false)
const discogsInputRef = useTemplateRef<HTMLInputElement>('discogsInputRef')

const validateAcoustIdKey = async () => {
  const keepFocus = document.activeElement === acoustIdInputRef.value
  const ok = await handleAcoustIdKeyBlur()
  if (keepFocus) {
    await nextTick()
    if (document.activeElement === document.body) {
      acoustIdInputRef.value?.focus({ preventScroll: true })
    }
  }
  return ok
}

const handleAcoustIdKeyEnter = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  void validateAcoustIdKey()
}

const validateDiscogsToken = async () => {
  const keepFocus = document.activeElement === discogsInputRef.value
  const ok = await handleDiscogsTokenBlur()
  if (keepFocus) {
    await nextTick()
    if (document.activeElement === document.body) {
      discogsInputRef.value?.focus({ preventScroll: true })
    }
  }
  return ok
}

const handleDiscogsTokenEnter = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  void validateDiscogsToken()
}

const unregisterLeaveGuard = registerBeforeLeaveGuard(async () => {
  if (acoustIdKeyDirty.value || acoustIdKeyValidating.value) {
    const acoustIdOk = acoustIdKeyErrorText.value ? false : await handleAcoustIdKeyBlur()
    if (!acoustIdOk) revertAcoustIdKeyDraft()
  }
  if (discogsTokenDirty.value || discogsTokenValidating.value) {
    const discogsOk = discogsTokenErrorText.value ? false : await handleDiscogsTokenBlur()
    if (!discogsOk) revertDiscogsTokenDraft()
  }
  return true
})
onBeforeUnmount(unregisterLeaveGuard)

const { chooseDirectory, choosing, errors: directoryErrors } = useDjStorageDirs(runtime, setSetting)

const {
  bytes: qqCacheSize,
  errorKey: qqCacheError,
  clearing: qqClearing,
  runAndRefresh: updateQqCache,
  clear: clearQqCache
} = usePreviewCacheUsage(
  () => window.electron.ipcRenderer.invoke('qqmusic:cache-usage'),
  () => window.electron.ipcRenderer.invoke('qqmusic:clear-cache')
)
const qqCacheLimit = computed(() => runtime.setting.qqMusicPreviewCacheMiB ?? 32)
async function changeQqCache(limit: unknown) {
  if (typeof limit !== 'number') return
  await updateQqCache(
    () => setSetting('qqMusicCache', { qqMusicPreviewCacheMiB: limit }),
    'netease.settings.cacheLimitFailed'
  )
}
const qqRemovePref = computed({
  get: () => runtime.setting.qqMusicRemoveLocalFiles || 'ask',
  set: (value: 'ask' | 'delete' | 'keep') => {
    runtime.setting.qqMusicRemoveLocalFiles = value
  }
})
const qqMusicIcon = computed({
  get: () => runtime.setting.showQqMusicLibraryIcon !== false,
  set: (value: boolean) => {
    runtime.setting.showQqMusicLibraryIcon = value
  }
})
const qqMusicQuality = computed({
  get: () => runtime.setting.qqMusicQuality || 'best',
  set: (value: 'best' | 'flac' | '320' | '128') => {
    runtime.setting.qqMusicQuality = value
  }
})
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
    <SettingsGroup
      v-if="
        isSettingVisible('qqMusicQuality') ||
        isSettingVisible('qqMusicLibraryIcon') ||
        isSettingVisible('qqMusicCache') ||
        isSettingVisible('qqMusicRemoveLocalFiles')
      "
      title-key="qqMusic.name"
    >
      <BooleanSettingRow id="qqMusicLibraryIcon" control-id="setting-qq-icon">
        <singleCheckbox
          id="setting-qq-icon"
          v-model="qqMusicIcon"
          @change="setSetting('qqMusicLibraryIcon')"
        />
      </BooleanSettingRow>
      <SettingRow id="qqMusicRemoveLocalFiles" inline>
        <BaseSelect
          v-model="qqRemovePref"
          :options="neteaseRemovePlaylistLocalFilesOptions"
          :aria-label="t('netease.settings.removePlaylistLocalFiles')"
          @change="setSetting('qqMusicRemoveLocalFiles')"
        />
      </SettingRow>
      <SettingRow id="qqMusicCache" inline>
        <BaseSelect
          :model-value="qqCacheLimit"
          :options="[0, 32, 64, 128].map((value) => ({ value, label: value + ' MiB' }))"
          :disabled="qqClearing"
          :aria-label="t('netease.settings.cache')"
          @change="changeQqCache"
        />
        <template #details>
          <div v-if="qqCacheSize !== null" class="settings-hint">
            {{
              t('netease.settings.cacheUsage', {
                size: (qqCacheSize / 1048576).toFixed(1) + ' MiB'
              })
            }}
          </div>
          <div v-if="qqCacheError" class="settings-error-text" role="alert">
            {{ t(qqCacheError) }}
          </div>
          <div class="settings-button-row">
            <button
              type="button"
              class="settings-inline-button"
              :disabled="qqClearing"
              @click="clearQqCache"
            >
              {{ t('netease.settings.clearCache') }}
            </button>
          </div>
        </template>
      </SettingRow>
      <SettingRow id="qqMusicQuality" inline>
        <BaseSelect
          v-model="qqMusicQuality"
          :options="[
            { value: 'best', label: t('qqMusic.best') },
            { value: 'flac', label: 'FLAC' },
            { value: '320', label: 'MP3 · 320 kbps' },
            { value: '128', label: 'MP3 · 128 kbps' }
          ]"
          :aria-label="t('qqMusic.quality')"
          @change="setSetting('qqMusicQuality')"
        />
      </SettingRow>
    </SettingsGroup>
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

      <SettingRow id="neteaseCache" inline>
        <BaseSelect
          :model-value="neteaseCacheModel"
          :options="neteaseCacheOptions"
          :width="260"
          :disabled="neteaseClearing"
          @change="handleNeteaseCacheLimitChange"
        />
        <template #details>
          <div class="settings-hint">
            {{ t('netease.settings.cacheHint') }}
            <template v-if="neteaseCacheUsageText">
              {{ t('netease.settings.cacheUsage', { size: neteaseCacheUsageText }) }}
            </template>
          </div>
          <div v-if="neteaseCacheError" class="settings-error-text" role="alert">
            {{ t(neteaseCacheError) }}
          </div>
          <div class="settings-button-row">
            <button
              type="button"
              class="settings-inline-button"
              :disabled="neteaseClearing"
              @click="clearNeteasePreviewCache()"
            >
              {{ t('netease.settings.clearCache') }}
            </button>
          </div>
        </template>
      </SettingRow>

      <SettingRow id="neteaseRemovePlaylistLocalFiles" inline>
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
      <SettingRow id="acoustIdUserKey" control-id="setting-acoustid-key">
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
            id="setting-acoustid-key"
            ref="acoustIdInputRef"
            v-model="acoustIdKeyDraft"
            :aria-describedby="acoustIdKeyErrorText ? 'setting-acoustid-key-error' : undefined"
            @input="acoustIdKeyErrorText = ''"
            class="settings-text-input"
            :class="{ 'settings-text-input--invalid': acoustIdKeyErrorText }"
            :placeholder="t('metadata.acoustidSettingPlaceholder')"
            :disabled="acoustIdKeyValidating"
            @keydown.enter="handleAcoustIdKeyEnter"
            @blur="validateAcoustIdKey"
          />
          <button
            type="button"
            class="settings-inline-button"
            :disabled="acoustIdKeyValidating || !acoustIdKeyDirty"
            @mousedown.prevent
            @click="validateAcoustIdKey"
          >
            {{ t('metadata.verifyAndSave') }}
          </button>
        </div>
        <div v-if="acoustIdKeyValidating" class="settings-hint">
          {{ t('metadata.acoustidKeyValidating') }}
        </div>
        <div
          v-else-if="acoustIdKeyErrorText"
          id="setting-acoustid-key-error"
          class="settings-error-text"
          role="alert"
        >
          {{ acoustIdKeyErrorText }}
        </div>
        <div v-else-if="acoustIdKeySaved" class="settings-hint" role="status">
          {{ t('metadata.credentialSaved') }}
        </div>
        <div v-if="!acoustIdHasAppKey" class="settings-hint">
          {{ t('metadata.acoustidAppKeyMissing') }}
        </div>
        <div class="settings-hint">{{ t('metadata.acoustidSettingRateHint') }}</div>
      </SettingRow>

      <SettingRow id="discogsUserToken" control-id="setting-discogs-token">
        <div class="settings-hint settings-hint--first">
          {{ t('metadata.discogsSettingSummary') }}
        </div>
        <div class="settings-button-row">
          <button
            type="button"
            class="settings-inline-button"
            @click="openDiscogsDeveloperSettings"
          >
            {{ t('metadata.discogsSettingOpenLink') }}
          </button>
          <button
            type="button"
            class="settings-inline-button"
            @click="discogsStepsOpen = !discogsStepsOpen"
          >
            {{
              discogsStepsOpen
                ? t('metadata.discogsSettingStepsHide')
                : t('metadata.discogsSettingSteps')
            }}
          </button>
        </div>
        <template v-if="discogsStepsOpen">
          <div class="settings-hint">{{ t('metadata.discogsSettingDesc1') }}</div>
          <div class="settings-hint">{{ t('metadata.discogsSettingDesc2') }}</div>
          <div class="settings-hint">{{ t('metadata.discogsSettingDesc3') }}</div>
        </template>
        <div class="settings-acoustid-row">
          <input
            id="setting-discogs-token"
            ref="discogsInputRef"
            v-model="discogsTokenDraft"
            :aria-describedby="discogsTokenErrorText ? 'setting-discogs-token-error' : undefined"
            @input="discogsTokenErrorText = ''"
            class="settings-text-input"
            :class="{ 'settings-text-input--invalid': discogsTokenErrorText }"
            :placeholder="t('metadata.discogsSettingPlaceholder')"
            :disabled="discogsTokenValidating"
            @keydown.enter="handleDiscogsTokenEnter"
            @blur="validateDiscogsToken"
          />
          <button
            type="button"
            class="settings-inline-button"
            :disabled="discogsTokenValidating || !discogsTokenDirty"
            @mousedown.prevent
            @click="validateDiscogsToken"
          >
            {{ t('metadata.verifyAndSave') }}
          </button>
        </div>
        <div v-if="discogsTokenValidating" class="settings-hint">
          {{ t('metadata.discogsTokenValidating') }}
        </div>
        <div
          v-else-if="discogsTokenErrorText"
          id="setting-discogs-token-error"
          class="settings-error-text"
          role="alert"
        >
          {{ discogsTokenErrorText }}
        </div>
        <div v-else-if="discogsTokenSaved" class="settings-hint" role="status">
          {{ t('metadata.credentialSaved') }}
        </div>
        <div class="settings-hint">{{ t('metadata.discogsSettingRateHint') }}</div>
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
            :aria-disabled="choosing"
            @click="chooseDirectory(dir.id)"
          >
            {{ t(`settings.${dir.id}.chooseButton`) }}
          </button>
          <div
            v-if="directoryErrors[dir.id]"
            class="dj-directory-error settings-error-text"
            role="alert"
          >
            {{ t(directoryErrors[dir.id]!) }}
          </div>
        </SettingRow>
      </div>
    </SettingsGroup>

    <SettingsGroup v-if="isWindowsPlatform" title-key="settings.groups.systemIntegration">
      <BooleanSettingRow
        id="enableExplorerContextMenu"
        control-id="setting-checkbox-enableExplorerContextMenu"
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
  border-radius: inherit;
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

.dj-directory-error {
  grid-column: 1 / -1;
  margin-top: 0;
}

.dj-directory-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-size: 13px;
  user-select: text;

  &.is-empty {
    color: var(--text-weak);
  }
}
</style>
