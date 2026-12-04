<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import BaseSelect from '../BaseSelect.vue'
import WindowVolumeDial from '../WindowVolumeDial.vue'
import type { useMixtapePreviewOutput } from '@renderer/composables/mixtape/useMixtapePreviewOutput'
defineProps<{ route: ReturnType<typeof useMixtapePreviewOutput> }>()
const { t } = useI18n()
</script>
<template>
  <div class="preview-route">
    <span>{{ t('mixtape.orderAudition.output') }}</span>
    <BaseSelect
      id="mixtape-preview-output"
      width="148px"
      :aria-label="t('mixtape.orderAudition.output')"
      :options="route.options.value"
      :model-value="route.device.value.id"
      @change="route.choose"
    />
    <WindowVolumeDial
      v-if="route.device.value.id"
      :size="22"
      :label="t('mixtape.orderAudition.cueVolume')"
      :model-value="route.volume.value"
      @update:model-value="route.setVolume"
    />
  </div>
</template>
<style scoped>
.preview-route {
  margin-inline-end: auto;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-weak);
}
</style>
