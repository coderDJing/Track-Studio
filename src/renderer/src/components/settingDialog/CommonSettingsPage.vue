<script setup lang="ts">
import { computed, inject } from 'vue'
import { t } from '@renderer/utils/translate'
import { DEFAULT_PINNED_SETTINGS } from './settingsCatalog'
import { settingDialogContextKey, type SettingDialogContext } from './context'
import SettingsPage from './SettingsPage.vue'
import SettingsJumpList from './SettingsJumpList.vue'

const ctx = inject<SettingDialogContext>(settingDialogContextKey)
if (!ctx) throw new Error('settingDialogContext is missing')

const pinnedIds = computed(() => DEFAULT_PINNED_SETTINGS.filter((id) => ctx.isSettingVisible(id)))
const recentIds = computed(() => {
  const pinned = new Set(pinnedIds.value)
  return ctx.recentSettingIds.value
    .filter((id) => !pinned.has(id) && ctx.isSettingVisible(id))
    .slice(0, 5)
})
</script>

<template>
  <SettingsPage page="common" hide-description>
    <SettingsJumpList :setting-ids="pinnedIds" :columns="2" />

    <div v-if="recentIds.length" class="settings-group">
      <header class="settings-group__header">
        <h3 class="settings-group__title">{{ t('settings.shell.recent') }}</h3>
      </header>
      <SettingsJumpList :setting-ids="recentIds" :columns="2" />
    </div>
  </SettingsPage>
</template>
