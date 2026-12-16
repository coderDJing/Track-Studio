<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { setIcloudLibraryIconVisible } from '@renderer/utils/icloudLibraryPreferences'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import { t } from '@renderer/utils/translate'
import BooleanSettingRow from './BooleanSettingRow.vue'
import SettingsGroup from './SettingsGroup.vue'

const runtime = useRuntimeStore()
const saving = ref(false)
const failed = ref(false)
const revision = ref(0)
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
    document.activeElement instanceof HTMLElement &&
    document.activeElement.id === 'setting-checkbox-showIcloudLibraryIcon'
  saving.value = true
  failed.value = false
  try {
    await setIcloudLibraryIconVisible(value)
  } catch {
    failed.value = true
    revision.value += 1
  } finally {
    saving.value = false
    if (hadFocus && typeof document !== 'undefined') {
      await nextTick()
      document.getElementById('setting-checkbox-showIcloudLibraryIcon')?.focus()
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
