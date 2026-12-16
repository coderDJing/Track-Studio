<script setup lang="ts">
import { ref } from 'vue'
import { t } from '@renderer/utils/translate'
import type { SettingId } from './settingsCatalog'
import SettingsJumpList from './SettingsJumpList.vue'

const props = defineProps<{
  query: string
  resultIds: SettingId[]
}>()

const emit = defineEmits<{
  focusSearch: []
}>()

const results = ref<HTMLElement | null>(null)
function selectFirst(activate: boolean) {
  const first = results.value?.querySelector<HTMLButtonElement>('.settings-jump-item')
  if (activate) first?.click()
  else first?.focus()
}
defineExpose({ selectFirst })
</script>

<template>
  <section ref="results" class="settings-search-results">
    <header class="settings-search-results__header">
      <div>
        <h2 class="settings-search-results__title">{{ t('settings.shell.resultsTitle') }}</h2>
        <p class="settings-search-results__subtitle">
          {{
            t('settings.shell.resultsCount', {
              count: props.resultIds.length,
              query: props.query
            })
          }}
        </p>
      </div>
    </header>

    <div v-if="!props.resultIds.length" class="settings-search-results__empty">
      <div class="settings-search-results__empty-title">{{ t('settings.shell.emptyTitle') }}</div>
      <div class="settings-search-results__empty-desc">{{ t('settings.shell.emptyDesc') }}</div>
    </div>

    <SettingsJumpList
      v-else
      :setting-ids="props.resultIds"
      :columns="1"
      @arrow-up-top="emit('focusSearch')"
    />
  </section>
</template>
