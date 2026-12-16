<script setup lang="ts">
import { computed, inject, nextTick, onUnmounted, ref } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { icloudOpen } from '@renderer/utils/icloudLibrary'
import { setIcloudLibraryIconVisible } from '@renderer/utils/icloudLibraryPreferences'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import { t } from '@renderer/utils/translate'
import { settingDialogContextKey, type SettingDialogContext } from './context'
import BooleanSettingRow from './BooleanSettingRow.vue'
import SettingsGroup from './SettingsGroup.vue'

const runtime = useRuntimeStore()
const ctx = inject<Partial<SettingDialogContext> | null>(settingDialogContextKey, null)
const saving = ref(false)
const failed = ref(false)
const revision = ref(0)
let mounted = true

onUnmounted(() => {
  mounted = false
})

const visible = computed({
  get: () => runtime.setting.showIcloudLibraryIcon !== false,
  set: (value: boolean) => {
    void change(value)
  }
})
async function change(value: boolean) {
  if (saving.value) return
  const hadFocus =
    typeof document !== 'undefined' &&
    typeof HTMLElement !== 'undefined' &&
    document.activeElement instanceof HTMLElement &&
    document.activeElement.id === 'setting-checkbox-showIcloudLibraryIcon'
  saving.value = true
  failed.value = false
  try {
    if (typeof ctx?.setSetting === 'function') {
      await ctx.setSetting('icloudLibraryIcon', { showIcloudLibraryIcon: value })
      if (!value) icloudOpen.value = false
    } else {
      await setIcloudLibraryIconVisible(value)
    }
  } catch {
    if (mounted) {
      failed.value = true
      revision.value += 1
    }
  } finally {
    if (mounted) {
      saving.value = false
      if (hadFocus && typeof document !== 'undefined') {
        await nextTick()
        if (mounted && document.activeElement === document.body) {
          document
            .getElementById('setting-checkbox-showIcloudLibraryIcon')
            ?.focus({ preventScroll: true })
        }
      }
    }
  }
}
</script>
<template>
  <SettingsGroup title-key="icloud.title">
    <BooleanSettingRow id="icloudLibraryIcon" control-id="setting-checkbox-showIcloudLibraryIcon">
      <singleCheckbox
        id="setting-checkbox-showIcloudLibraryIcon"
        :key="revision"
        v-model="visible"
        :disabled="saving"
      />
      <template v-if="failed" #details>
        <div class="settings-error-text" role="alert">{{ t('icloud.preferenceFailed') }}</div>
      </template>
    </BooleanSettingRow>
  </SettingsGroup>
</template>
