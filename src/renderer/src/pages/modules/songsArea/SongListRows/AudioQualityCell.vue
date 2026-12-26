<script setup lang="ts">
import { computed, inject } from 'vue'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { audioQualityReaderKey } from '@renderer/composables/useCachedAudioQuality'
import { qualityConditionLabel } from '@renderer/utils/songAudioQuality'
import { t } from '@renderer/utils/translate'

const props = defineProps<{ filePath: string }>()
const read = inject(audioQualityReaderKey)
const quality = computed(() => read?.(props.filePath))
const status = computed(() => quality.value?.overall ?? 'unchecked')
const label = computed(() => qualityConditionLabel(status.value))
const details = computed(() => {
  const result = quality.value
  if (!result) return t('collectionHealth.quality.uncheckedHint')
  const issues = result.checks
    .filter((check) => check.verdict === 'fail')
    .map((check) => qualityConditionLabel(check.kind))
  if (!issues.length) issues.push(label.value)
  if (result.cutoffHz) {
    issues.push(
      t('collectionHealth.copyQuality.cutoff', { khz: (result.cutoffHz / 1000).toFixed(1) })
    )
  }
  return issues.join(' · ')
})
</script>

<template>
  <span v-if="quality === undefined" class="unchecked">—</span>
  <BubbleBoxTrigger v-else tag="span" :title="details" class="quality" :class="status">
    {{ label }}
  </BubbleBoxTrigger>
</template>

<style scoped>
.quality {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.suspicious {
  color: color-mix(in srgb, var(--danger-text) 85%, var(--text-bright));
}
.inconclusive {
  color: color-mix(in srgb, var(--warning-text) 64%, var(--text-bright));
}
.unchecked {
  color: var(--text-weak);
}
</style>
