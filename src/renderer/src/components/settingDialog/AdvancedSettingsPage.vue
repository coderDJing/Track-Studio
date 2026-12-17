<script setup lang="ts">
import { inject, nextTick, onUnmounted, ref } from 'vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import confirm from '@renderer/components/confirmDialog'
import dangerConfirmWithInput from '@renderer/components/dangerConfirmWithInputDialog'
import { t } from '@renderer/utils/translate'
import { settingDialogContextKey, type SettingDialogContext } from './context'
import { useFingerprintLibrary } from './useFingerprintLibrary'
import { useMaintenanceActions } from './useMaintenanceActions'
import SettingsPage from './SettingsPage.vue'
import SettingsGroup from './SettingsGroup.vue'
import SettingRow from './SettingRow.vue'
import BooleanSettingRow from './BooleanSettingRow.vue'

const ctx = inject<SettingDialogContext>(settingDialogContextKey)
if (!ctx) throw new Error('settingDialogContext is missing')

const { runtime, setSetting, closeImmediately, isDevOrPrerelease } = ctx
const { songFingerprintListLength, clearingFingerprintLibrary, clearTracksFingerprintLibrary } =
  useFingerprintLibrary(runtime)
const { clearingDirtyData, clearingAnalysisRuntime, clearLibraryDirtyData, clearAnalysisRuntime } =
  useMaintenanceActions(runtime)
const resettingCloudData = ref(false)
let resettingCloudPending = false
let mounted = true

onUnmounted(() => {
  mounted = false
})

const openCloudSyncSettings = () => {
  closeImmediately()
  window.dispatchEvent(new CustomEvent('openDialogFromChild', { detail: 'cloudSync.settings' }))
}

const clearCloudFingerprints = async () => {
  if (resettingCloudData.value || resettingCloudPending) return
  const opener =
    typeof document !== 'undefined' &&
    typeof HTMLElement !== 'undefined' &&
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  resettingCloudPending = true
  try {
    if (runtime.isProgressing) {
      await confirm({
        title: t('common.setting'),
        content: [t('import.waitForTask')],
        confirmShow: false
      })
      return
    }

    const config = await window.electron.ipcRenderer.invoke('cloudSync/config/get')
    if (!mounted) return
    const userKey = config?.userKey || ''
    if (!userKey) {
      await confirm({
        title: t('cloudSync.settings'),
        content: [t('cloudSync.needUserKeyBeforeDanger')],
        confirmShow: false
      })
      if (mounted) openCloudSyncSettings()
      return
    }

    const danger = await dangerConfirmWithInput({
      title: t('cloudSync.reset.title'),
      confirmText: t('cloudSync.reset.short'),
      description: t('cloudSync.reset.description'),
      confirmKeyword: 'DELETE',
      placeholder: 'DELETE'
    })
    if (danger === 'cancel' || !mounted) return
    if (runtime.isProgressing) {
      await confirm({
        title: t('common.setting'),
        content: [t('import.waitForTask')],
        confirmShow: false
      })
      return
    }

    resettingCloudData.value = true
    let response: { success?: boolean; message?: string } | undefined
    runtime.isProgressing = true
    try {
      response = await window.electron.ipcRenderer.invoke('cloudSync/resetUserData', {
        notes: 'reset from client'
      })
    } finally {
      runtime.isProgressing = false
      resettingCloudData.value = false
    }
    if (!mounted) return
    if (response?.success) {
      await confirm({
        title: t('common.success'),
        content: [t('cloudSync.reset.success')],
        confirmShow: false
      })
    } else {
      const messageKey = response?.message || 'common.error'
      await confirm({ title: t('common.error'), content: [t(messageKey)], confirmShow: false })
    }
  } catch {
    resettingCloudData.value = false
    if (mounted) {
      await confirm({
        title: t('common.error'),
        content: [t('cloudSync.errors.cannotConnect')],
        confirmShow: false
      })
    }
  } finally {
    resettingCloudPending = false
    resettingCloudData.value = false
    if (mounted && opener && typeof document !== 'undefined') {
      await nextTick()
      if (
        mounted &&
        document.activeElement === document.body &&
        opener.isConnected &&
        !opener.matches(':disabled')
      ) {
        opener.focus({ preventScroll: true })
      }
    }
  }
}
</script>

<template>
  <SettingsPage page="advanced">
    <SettingsGroup title-key="settings.groups.privacyDiagnostics">
      <BooleanSettingRow id="enableErrorReport" control-id="setting-checkbox-enableErrorReport">
        <singleCheckbox
          id="setting-checkbox-enableErrorReport"
          v-model="runtime.setting.enableErrorReport"
          @change="setSetting('enableErrorReport')"
        />
        <template #details>
          <div class="settings-hint">{{ t('errorReport.hint') }}</div>
        </template>
      </BooleanSettingRow>
    </SettingsGroup>

    <SettingsGroup title-key="settings.groups.dangerZone" paired class="settings-group--danger">
      <SettingRow id="clearFingerprintLibrary">
        <div class="settings-hint settings-hint--first">
          {{ t('fingerprints.currentCount', { count: songFingerprintListLength }) }}
        </div>
        <div class="settings-button-row">
          <button
            type="button"
            class="settings-inline-button settings-inline-button--danger"
            :disabled="clearingFingerprintLibrary"
            :aria-busy="clearingFingerprintLibrary"
            @click="clearTracksFingerprintLibrary()"
          >
            {{ t('fingerprints.clearShort') }}
          </button>
        </div>
      </SettingRow>

      <SettingRow id="clearCloudData">
        <div class="settings-hint settings-hint--first">{{ t('cloudSync.reset.description') }}</div>
        <div class="settings-button-row">
          <button
            type="button"
            class="settings-inline-button settings-inline-button--danger"
            :disabled="resettingCloudData"
            :aria-busy="resettingCloudData"
            @click="clearCloudFingerprints()"
          >
            {{ t('cloudSync.reset.short') }}
          </button>
        </div>
      </SettingRow>
    </SettingsGroup>

    <SettingsGroup
      v-if="isDevOrPrerelease"
      title-key="settings.groups.developerTools"
      paired
      class="settings-group--danger"
    >
      <SettingRow id="clearLibraryDirtyData">
        <div class="settings-hint settings-hint--first">
          {{ t('settings.clearDirtyData.desc') }}
        </div>
        <div class="settings-button-row">
          <button
            type="button"
            class="settings-inline-button settings-inline-button--danger"
            :disabled="clearingDirtyData"
            :aria-busy="clearingDirtyData"
            @click="clearLibraryDirtyData()"
          >
            {{ t('settings.clearDirtyData.button') }}
          </button>
        </div>
      </SettingRow>

      <SettingRow id="clearAnalysisRuntime">
        <div class="settings-hint settings-hint--first">
          {{ t('settings.clearAnalysisRuntime.desc') }}
        </div>
        <div class="settings-button-row">
          <button
            type="button"
            class="settings-inline-button settings-inline-button--danger"
            :disabled="clearingAnalysisRuntime"
            :aria-busy="clearingAnalysisRuntime"
            @click="clearAnalysisRuntime()"
          >
            {{ t('settings.clearAnalysisRuntime.button') }}
          </button>
        </div>
      </SettingRow>
    </SettingsGroup>
  </SettingsPage>
</template>
