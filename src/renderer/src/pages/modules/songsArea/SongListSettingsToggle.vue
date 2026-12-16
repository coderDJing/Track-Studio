<script setup lang="ts">
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import { t } from '@renderer/utils/translate'
const value = defineModel<boolean>({ required: true })
defineProps<{ hint: string }>()
</script>
<template>
  <bubbleBoxTrigger
    class="settings-row"
    :title="hint"
    :z-index="'calc(var(--z-context-menu) + 1)'"
    @click.stop
  >
    <singleCheckbox v-model="value">{{ t('tracks.independentListSettings') }}</singleCheckbox>
  </bubbleBoxTrigger>
</template>
<style scoped>
.settings-row {
  padding: 6px 8px 9px;
  margin-bottom: 6px;
  border-bottom: 1px solid var(--border);
}
</style>
