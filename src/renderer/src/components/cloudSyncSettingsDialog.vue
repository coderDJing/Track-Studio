<script setup lang="ts">
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import hotkeys from 'hotkeys-js'
import { t } from '@renderer/utils/translate'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import hintIconAsset from '@renderer/assets/hint.svg?asset'
import { CONTACT_EMAIL } from '../constants/app'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import confirm from '@renderer/components/confirmDialog'
import dangerConfirmWithInput from '@renderer/components/dangerConfirmWithInputDialog'
import SetLibrarySyncSettings from './settingDialog/SetLibrarySyncSettings.vue'
import CuratedLibrarySyncSettings from '@renderer/components/settingDialog/CuratedLibrarySyncSettings.vue'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useRuntimeStore } from '@renderer/stores/runtime'
import {
  CLOUD_SYNC_AUTO_INTERVAL_MS,
  normalizeCloudSyncAutoEnabled,
  normalizeCloudSyncAutoIntervalMs
} from '@shared/cloudSyncAuto'

const hintIcon = hintIconAsset
const emits = defineEmits(['cancel'])
const runtime = useRuntimeStore()
const shell = useTemplateRef<HTMLElement>('shell')
const curatedSettingsRef = useTemplateRef<{ refreshOverview: () => Promise<void> }>(
  'curatedSettingsRef'
)

const userKey = ref('')
const loadingConfig = ref(true)
const testing = ref(false)
const saving = ref(false)
const closing = ref(false)
const resettingCloudLibrary = ref(false)
const resetFlowActive = ref(false)
const copyEmailStatus = ref<'idle' | 'copied' | 'failed'>('idle')
let copyEmailTimer: ReturnType<typeof setTimeout> | null = null
let disposed = false
const { dialogVisible, closeWithAnimation } = useDialogTransition()
useConfirmDialogPresence()
const closeDialog = () => {
  if (closing.value) return
  closing.value = true
  closeWithAnimation(() => emits('cancel'))
}
const cancel = () => {
  if (
    saving.value ||
    testing.value ||
    resettingCloudLibrary.value ||
    resetFlowActive.value ||
    closing.value
  )
    return
  closeDialog()
}
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, cancel)

const dialogScrollOptions = {
  scrollbars: {
    autoHide: 'leave' as const,
    autoHideDelay: 50,
    clickScroll: true
  },
  overflow: {
    x: 'hidden' as const,
    y: 'scroll' as const
  }
}

const persistSetting = async (rollback?: { enabled?: boolean; intervalMs?: number }) => {
  try {
    await window.electron.ipcRenderer.invoke(
      'setSetting',
      JSON.parse(JSON.stringify(runtime.setting))
    )
  } catch (error) {
    if (rollback?.enabled !== undefined) runtime.setting.cloudSyncAutoEnabled = rollback.enabled
    if (rollback?.intervalMs !== undefined)
      runtime.setting.cloudSyncAutoIntervalMs = rollback.intervalMs
    console.error('[cloudSyncSettings] persistSetting failed', error)
    if (disposed) return
    await confirm({
      title: t('common.error'),
      content: [error instanceof Error && error.message ? error.message : t('common.error')],
      confirmShow: false
    })
  }
}

const cloudSyncAutoEnabledModel = computed<boolean>({
  get: () => normalizeCloudSyncAutoEnabled(runtime.setting.cloudSyncAutoEnabled),
  set: (value) => {
    const prevEnabled = normalizeCloudSyncAutoEnabled(runtime.setting.cloudSyncAutoEnabled)
    const prevInterval = normalizeCloudSyncAutoIntervalMs(runtime.setting.cloudSyncAutoIntervalMs)
    runtime.setting.cloudSyncAutoEnabled = value
    if (value) {
      runtime.setting.cloudSyncAutoIntervalMs = normalizeCloudSyncAutoIntervalMs(
        runtime.setting.cloudSyncAutoIntervalMs
      )
    }
    void persistSetting({ enabled: prevEnabled, intervalMs: prevInterval })
  }
})

const cloudSyncAutoIntervalModel = computed<number>({
  get: () => normalizeCloudSyncAutoIntervalMs(runtime.setting.cloudSyncAutoIntervalMs),
  set: (value) => {
    const prevInterval = normalizeCloudSyncAutoIntervalMs(runtime.setting.cloudSyncAutoIntervalMs)
    runtime.setting.cloudSyncAutoIntervalMs = normalizeCloudSyncAutoIntervalMs(value)
    void persistSetting({ intervalMs: prevInterval })
  }
})

const cloudSyncAutoIntervalOptions = computed(() => [
  { label: t('cloudSync.autoInterval15m'), value: CLOUD_SYNC_AUTO_INTERVAL_MS.minutes15 },
  { label: t('cloudSync.autoInterval30m'), value: CLOUD_SYNC_AUTO_INTERVAL_MS.minutes30 },
  { label: t('cloudSync.autoInterval1h'), value: CLOUD_SYNC_AUTO_INTERVAL_MS.hours1 },
  { label: t('cloudSync.autoInterval6h'), value: CLOUD_SYNC_AUTO_INTERVAL_MS.hours6 },
  { label: t('cloudSync.autoInterval12h'), value: CLOUD_SYNC_AUTO_INTERVAL_MS.hours12 },
  { label: t('cloudSync.autoInterval24h'), value: CLOUD_SYNC_AUTO_INTERVAL_MS.hours24 }
])

const notifyConnectivity = async (res: {
  success?: boolean
  message?: string
  limit?: unknown
}) => {
  const success = res?.success === true
  const content = [
    t(
      String(
        res?.message || (success ? 'cloudSync.connectivityOk' : 'cloudSync.connectivityFailed')
      )
    )
  ]
  const limitNum = Number(res?.limit)
  if (success && Number.isFinite(limitNum)) {
    content.push(`${t('cloudSync.limit')}: ${limitNum}`)
  }
  await confirm({
    title: success ? t('common.success') : t('common.error'),
    content,
    confirmShow: false,
    innerHeight: 0,
    innerWidth: 360
  })
}

const clickTest = async () => {
  if (testing.value || loadingConfig.value || disposed) return
  testing.value = true
  shell.value?.focus({ preventScroll: true })
  try {
    const res = await window.electron.ipcRenderer.invoke('cloudSync/testConnectivity', {
      userKey: userKey.value
    })
    if (disposed) return
    await notifyConnectivity(res)
  } catch {
    if (disposed) return
    await notifyConnectivity({ success: false, message: 'cloudSync.errors.cannotConnect' })
  } finally {
    if (!disposed) {
      testing.value = false
      shell.value?.focus({ preventScroll: true })
    }
  }
}

const clickSave = async () => {
  if (saving.value || loadingConfig.value || disposed) return
  saving.value = true
  shell.value?.focus({ preventScroll: true })
  try {
    const res = await window.electron.ipcRenderer.invoke('cloudSync/config/save', {
      userKey: userKey.value
    })
    if (disposed) return
    if (res?.success) {
      runtime.setting.cloudSyncUserKey = res.userKey
      closeDialog()
      return
    }
    await notifyConnectivity({
      success: false,
      message: res?.message || 'cloudSync.connectivityFailed'
    })
  } catch (error) {
    console.error('[cloudSyncSettings] save failed', error)
    if (disposed) return
    await notifyConnectivity({ success: false, message: 'cloudSync.errors.cannotConnect' })
  } finally {
    if (!disposed) {
      saving.value = false
      if (!closing.value) shell.value?.focus({ preventScroll: true })
    }
  }
}

const clickCopyEmail = async () => {
  if (copyEmailTimer) {
    clearTimeout(copyEmailTimer)
    copyEmailTimer = null
  }
  try {
    await navigator.clipboard.writeText(CONTACT_EMAIL)
    copyEmailStatus.value = 'copied'
  } catch {
    copyEmailStatus.value = 'failed'
  }
  copyEmailTimer = setTimeout(() => {
    copyEmailStatus.value = 'idle'
    copyEmailTimer = null
  }, 1500)
}

const resetCloudCuratedLibrary = async () => {
  if (resettingCloudLibrary.value || resetFlowActive.value) return
  resetFlowActive.value = true
  try {
    if (runtime.isProgressing) {
      await confirm({
        title: t('common.setting'),
        content: [t('import.waitForTask')],
        confirmShow: false
      })
      return
    }
    let savedUserKey = ''
    try {
      const cfg = await window.electron.ipcRenderer.invoke('cloudSync/config/get')
      if (disposed) return
      savedUserKey = String(cfg?.userKey || '').trim()
    } catch {
      if (disposed) return
      await confirm({
        title: t('common.error'),
        content: [t('cloudSync.errors.loadConfigFailed')],
        confirmShow: false
      })
      return
    }
    if (!savedUserKey) {
      await confirm({
        title: t('cloudSync.settings'),
        content: [t('cloudSync.curatedLibrary.reset.needUserKey')],
        confirmShow: false
      })
      return
    }
    const danger = await dangerConfirmWithInput({
      title: t('cloudSync.curatedLibrary.reset.title'),
      confirmText: t('cloudSync.curatedLibrary.reset.short'),
      description: t('cloudSync.curatedLibrary.reset.description'),
      confirmKeyword: 'DELETE',
      placeholder: 'DELETE',
      innerWidth: 480
    })
    if (disposed || danger === 'cancel') return
    resettingCloudLibrary.value = true
    shell.value?.focus({ preventScroll: true })
    try {
      const res = await window.electron.ipcRenderer.invoke('curatedLibrarySync/resetCloud')
      if (disposed) return
      if (res?.success) {
        await curatedSettingsRef.value?.refreshOverview()
        if (disposed) return
        await confirm({
          title: t('common.success'),
          content: [t('cloudSync.curatedLibrary.reset.success')],
          confirmShow: false
        })
        return
      }
      await confirm({
        title: t('common.error'),
        content: [t(res?.message || 'common.error')],
        confirmShow: false
      })
    } catch {
      if (disposed) return
      await confirm({
        title: t('common.error'),
        content: [t('cloudSync.errors.cannotConnect')],
        confirmShow: false
      })
    } finally {
      if (!disposed) resettingCloudLibrary.value = false
    }
  } finally {
    if (!disposed) resetFlowActive.value = false
  }
}

const emailHintIconRef = useTemplateRef<HTMLImageElement>('emailHintIconRef')
const isInteractiveShortcutTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  Boolean(
    target.closest(
      'button, a, input, textarea, select, [role="button"], [role="combobox"], [role="listbox"], [role="checkbox"], [role="radio"], [contenteditable]:not([contenteditable="false"])'
    )
  )

onMounted(async () => {
  hotkeys('E,Enter', titleId, (event) => {
    if (event.repeat || event.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter' && isInteractiveShortcutTarget(event.target)) return
    void clickSave()
    return false
  })
  hotkeys('T', titleId, (event) => {
    if (event.repeat || event.isComposing || event.keyCode === 229) return
    void clickTest()
    return false
  })
  hotkeys('Esc', titleId, (event) => {
    if (event.repeat || event.isComposing || event.keyCode === 229) return
    cancel()
    return false
  })
  try {
    const cfg = await window.electron.ipcRenderer.invoke('cloudSync/config/get')
    if (disposed) return
    userKey.value = cfg?.userKey || ''
    runtime.setting.cloudSyncUserKey = userKey.value
  } catch (error) {
    console.error('[cloudSyncSettings] load config failed', error)
  } finally {
    if (!disposed) loadingConfig.value = false
  }
})
onUnmounted(() => {
  disposed = true
  if (copyEmailTimer) {
    clearTimeout(copyEmailTimer)
    copyEmailTimer = null
  }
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
      class="inner"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="title dialog-title dialog-header">
        {{ t('cloudSync.settings') }}
      </div>
      <OverlayScrollbarsComponent
        :options="dialogScrollOptions"
        element="div"
        class="dialog-scroll"
        defer
      >
        <div class="dialog-content">
          <section class="settings-section">
            <div class="section-title">{{ t('cloudSync.sectionAccount') }}</div>
            <div class="setting-block">{{ t('cloudSync.userKey') }}</div>
            <div class="setting-control">
              <input
                v-model="userKey"
                class="input"
                placeholder="uuid-v4"
                :disabled="loadingConfig || saving"
                @keydown.enter.stop="runDialogShortcut($event, () => void clickSave())"
              />
            </div>

            <div class="setting-block email-row">{{ t('cloudSync.applyEmailHint') }}</div>
            <div class="setting-control email-value">
              <span>{{ CONTACT_EMAIL }}</span>
              <button
                type="button"
                class="link-button"
                :class="{ 'is-failed': copyEmailStatus === 'failed' }"
                @keydown.enter.stop
                @click="clickCopyEmail"
              >
                {{
                  copyEmailStatus === 'copied'
                    ? t('cloudSync.emailCopied')
                    : copyEmailStatus === 'failed'
                      ? t('cloudSync.copyEmailFailed')
                      : t('cloudSync.copyEmail')
                }}
              </button>
              <img
                ref="emailHintIconRef"
                :src="hintIcon"
                class="hint-icon theme-icon"
                :draggable="false"
              />
              <bubbleBox
                :dom="emailHintIconRef || undefined"
                :title="t('cloudSync.applyEmailInstruction')"
                :max-width="320"
              />
            </div>
          </section>

          <section class="settings-section">
            <div class="section-title">{{ t('cloudSync.sectionSchedule') }}</div>
            <label class="setting-block" for="cloud-sync-auto-enabled">
              {{ t('cloudSync.autoEnabled') }}
            </label>
            <div class="setting-control">
              <singleCheckbox id="cloud-sync-auto-enabled" v-model="cloudSyncAutoEnabledModel" />
              <div class="hint">{{ t('cloudSync.autoEnabledHint') }}</div>
              <div class="hint">{{ t('cloudSync.autoNeedUserKeyHint') }}</div>
            </div>

            <div class="setting-block">{{ t('cloudSync.autoInterval') }}</div>
            <div class="setting-control">
              <BaseSelect
                v-model="cloudSyncAutoIntervalModel"
                :options="cloudSyncAutoIntervalOptions"
                :width="220"
                :disabled="!cloudSyncAutoEnabledModel"
              />
            </div>
          </section>

          <section class="settings-section">
            <div class="section-title">{{ t('cloudSync.sectionLibrary') }}</div>
            <CuratedLibrarySyncSettings ref="curatedSettingsRef" />
          </section>
          <section class="settings-section">
            <div class="section-title">{{ t('cloudSync.setLibrary.section') }}</div>
            <SetLibrarySyncSettings />
          </section>

          <section class="settings-section settings-section--danger">
            <div class="section-title">{{ t('cloudSync.sectionDanger') }}</div>
            <div class="setting-block">{{ t('cloudSync.curatedLibrary.reset.sectionTitle') }}</div>
            <div class="setting-control">
              <div class="hint">{{ t('cloudSync.curatedLibrary.reset.hint') }}</div>
              <div class="action-row">
                <button
                  type="button"
                  class="danger-button"
                  :disabled="resettingCloudLibrary || resetFlowActive || loadingConfig"
                  @keydown.enter.stop
                  @click="void resetCloudCuratedLibrary()"
                >
                  {{ t('cloudSync.curatedLibrary.reset.short') }}
                </button>
              </div>
            </div>
          </section>
        </div>
      </OverlayScrollbarsComponent>
      <DialogActionFooter
        :action-label="saving ? t('cloudSync.saving') : t('common.save')"
        :action-disabled="saving || loadingConfig"
        :action-disabled-hint="loadingConfig ? t('common.loading') : ''"
        :cancel-disabled="saving || testing || resettingCloudLibrary || resetFlowActive"
        :aria-busy="saving || loadingConfig"
        @confirm="clickSave"
        @cancel="cancel"
        ><template #secondary
          ><button
            type="button"
            class="button"
            :disabled="testing || loadingConfig"
            :aria-busy="testing"
            @keydown.enter.stop="runDialogShortcut($event, () => void clickTest())"
            @click="clickTest"
          >
            {{ testing ? t('common.loading') : t('cloudSync.testConnectivity') }}
            <kbd v-if="!testing" aria-hidden="true">T</kbd>
          </button></template
        ></DialogActionFooter
      >
    </div>
  </div>
</template>

<style scoped lang="scss">
.inner {
  width: 560px;
  max-width: calc(100vw - 24px);
  height: min(80vh, 720px);
  max-height: 80vh;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.title {
  color: var(--text);
  flex-shrink: 0;
}

.dialog-scroll {
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
  width: 100%;
}

.dialog-content {
  padding: 16px 24px 20px 20px;
}

.dialog-footer {
  flex-shrink: 0;
}

.settings-section {
  padding-top: 2px;
  margin-top: 28px;
}

.settings-section:first-child {
  margin-top: 0;
}

.settings-section--danger {
  margin-top: 32px;
}

.section-title {
  position: relative;
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
  padding-left: 12px;
  margin-bottom: 4px;
  text-align: left;
}

.section-title::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  width: 4px;
  height: 14px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 52%, transparent);
  transform: translateY(-50%);
}

.settings-section--danger .section-title::before {
  background: color-mix(in srgb, var(--danger-text) 50%, transparent);
}

.setting-block {
  margin-top: 18px;
  font-size: 13px;
  color: var(--text);
  text-align: left;
  line-height: 1.4;
}

label.setting-block {
  display: block;
  user-select: none;
}

.setting-control {
  margin-top: 10px;
  max-width: 100%;
}

.hint {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
  text-align: left;
  margin-top: 8px;
}

.input {
  width: 100%;
  box-sizing: border-box;
  background: var(--bg);
  border: 1px solid var(--border);
  color: var(--text);
  padding: 6px 8px;
  border-radius: 4px;
}

.input::placeholder {
  color: var(--text-weak);
}

.input:focus {
  outline: none;
  border-color: var(--accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 25%, transparent);
}

.email-row {
  position: relative;
}

.email-value {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  color: var(--text);
}

.hint-icon {
  width: 14px;
  height: 14px;
}

.link-button {
  padding: 0 2px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--accent);
  font: inherit;
  cursor: pointer;

  &:hover {
    text-decoration: underline;
  }

  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  &.is-failed {
    color: var(--danger-text);
  }
}

.action-row {
  margin-top: 10px;
}

.danger-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: fit-content;
  min-width: 110px;
  min-height: 27px;
  padding: 0 10px;
  border-radius: 5px;
  text-align: center;
  background-color: var(--hover);
  border: 1px solid var(--border);
  font-size: 14px;
  color: var(--text);
  cursor: pointer;

  &:hover:not(:disabled) {
    color: #ffffff;
    background-color: var(--danger-text);
    border-color: var(--danger-text);
  }

  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
}
</style>
