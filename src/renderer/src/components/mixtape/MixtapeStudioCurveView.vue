<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import {
  studioCurveViews,
  type StudioCurveView
} from '@renderer/composables/mixtape/studioTransitionControls'

const view = defineModel<StudioCurveView>({ required: true })
const { t } = useI18n()
const options = computed(() =>
  studioCurveViews.map((value) => ({ value, label: t('mixtape.studio.curveView.' + value) }))
)

function select(value: unknown) {
  const option = studioCurveViews.find((mode) => mode === value)
  if (option) view.value = option
}
</script>

<template>
  <div class="studio-curve-view">
    <span class="studio-curve-view-label">{{ t('mixtape.studio.curveView.label') }}</span>
    <BaseSelect
      :model-value="view"
      :options="options"
      :aria-label="t('mixtape.studio.curveView.label')"
      :width="86"
      :show-bubble="false"
      @update:model-value="select"
    />
  </div>
</template>

<style scoped>
.studio-curve-view {
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  color: var(--text-secondary);
  font-size: 11px;
  margin-inline-end: 6px;
}
.studio-curve-view :deep(.base-select) {
  height: 24px;
  padding: 0 23px 0 6px;
  font-size: 11px;
}
.studio-curve-view :deep(.base-select__arrow) {
  right: 5px;
}
</style>
