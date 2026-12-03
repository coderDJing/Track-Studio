<script setup lang="ts">
import { computed, ref } from 'vue'
import ConfirmDialog from './confirmDialog.vue'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import { buildAnalysisBpmRangeOptions } from '@renderer/utils/analysisBpmRangeUi'
import { t } from '@renderer/utils/translate'
import {
  normalizeAnalysisBpmRangeId,
  type AnalysisBpmRangePresetId
} from '@shared/analysisBpmRange'

const props = defineProps<{
  count: number
  initialRangeId: AnalysisBpmRangePresetId
  confirmCallback?: (value: AnalysisBpmRangePresetId) => void
  cancelCallback?: () => void
}>()

const selectedRangeId = ref<AnalysisBpmRangePresetId>(
  normalizeAnalysisBpmRangeId(props.initialRangeId)
)
const options = computed(() => buildAnalysisBpmRangeOptions(props.initialRangeId))
</script>

<template>
  <ConfirmDialog
    :title="t('settings.analysisBpmRange.dialogTitle')"
    :content="[t('settings.analysisBpmRange.dialogSummary', { count })]"
    :confirm-text="t('settings.analysisBpmRange.start')"
    :inner-width="430"
    @confirm="confirmCallback?.(selectedRangeId)"
    @cancel="cancelCallback?.()"
  >
    <div class="range-field">
      <span>{{ t('settings.analysisBpmRange.label') }}</span>
      <BaseSelect
        v-model="selectedRangeId"
        :options="options"
        :aria-label="t('settings.analysisBpmRange.label')"
        width="min(180px, 100%)"
        :max-height="280"
      />
    </div>
    <p class="range-hint">{{ t('settings.analysisBpmRange.dialogHint') }}</p>
  </ConfirmDialog>
</template>

<style scoped>
.range-field {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  align-items: center;
  margin-top: 12px;
}

.range-hint {
  margin: 8px 0 0;
  color: var(--text-weak);
  font-size: 12px;
}
</style>
