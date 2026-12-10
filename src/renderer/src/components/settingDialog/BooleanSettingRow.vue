<script setup lang="ts">
import SettingRow from './SettingRow.vue'
import type { SettingId } from './settingsCatalog'

defineProps<{
  id: SettingId
  controlId?: string
}>()
</script>

<template>
  <SettingRow :id="id" :control-id="controlId" class="settings-row--toggle" inline>
    <slot />
    <template v-if="$slots.details" #details>
      <slot name="details" />
    </template>
  </SettingRow>
</template>
