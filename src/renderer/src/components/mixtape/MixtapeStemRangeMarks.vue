<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { mutedStemId, trackRangeLabels } from '@shared/mixtapeVocalOnly'
import type { MixtapeTrack } from '@renderer/composables/mixtape/types'
const props = defineProps<{ track: MixtapeTrack; duration: number }>()
const { t } = useI18n()
const marked = computed(() =>
  trackRangeLabels(props.track).map((span) => {
    const labelText = span.fields
      .map((field) =>
        field === 'vocalOnlyRanges'
          ? t('mixtape.soloRangeVocal')
          : field === 'instrumentalRanges'
            ? t('mixtape.keepBacking')
            : t('mixtape.mutedRangeStem', {
                source: t('mixtape.sampleSources.' + mutedStemId(field))
              })
      )
      .join(' · ')
    const spanSec = Math.max(0, span.endSec - span.startSec)
    return {
      ...span,
      spanSec,
      text: spanSec >= 1.5 ? `${labelText} · ${spanSec.toFixed(1)}s` : labelText
    }
  })
)
</script>
<template>
  <span
    v-for="span in marked"
    :key="span.startSec"
    class="sample-selection__muted"
    :data-range-span="span.spanSec.toFixed(2)"
    :style="{
      left: (100 * span.startSec) / duration + '%',
      width: (100 * (span.endSec - span.startSec)) / duration + '%'
    }"
    >{{ span.text }}</span
  >
</template>
<style scoped>
.sample-selection__muted {
  position: absolute;
  bottom: 0;
  z-index: 9;
  padding-inline: 3px;
  box-sizing: border-box;
  color: var(--text);
  background: var(--bg-elev);
  border-bottom: 2px solid var(--accent);
  font-size: 10px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
}
</style>
