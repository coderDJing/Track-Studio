<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatPitchOffset, MAX_PITCH_SEMITONES } from '@shared/keyDisplay'
import type { useMixtapeTrackPitch } from '@renderer/composables/mixtape/useMixtapeTrackPitch'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const { tool } = defineProps<{ tool: ReturnType<typeof useMixtapeTrackPitch> }>()
const { t } = useI18n()
const shift = computed(() => tool.track.value?.pitchSemitones ?? 0)
</script>

<template>
  <div
    v-if="tool.track.value"
    class="pitch-menu"
    role="group"
    :aria-label="t('mixtape.trackPitch.title')"
  >
    <div class="pitch-controls">
      <BubbleBoxTrigger tag="span" :title="t('mixtape.trackPitch.hint')">{{
        t('mixtape.trackPitch.title')
      }}</BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        :title="t('mixtape.trackPitch.down')"
        :aria-label="t('mixtape.trackPitch.down')"
        :aria-disabled="tool.busy.value || shift <= -MAX_PITCH_SEMITONES"
        @click="tool.change(shift - 1)"
        >−</BubbleBoxTrigger
      >
      <BubbleBoxTrigger
        tag="button"
        type="button"
        class="offset"
        :title="t('mixtape.trackPitch.reset')"
        :aria-label="t('mixtape.trackPitch.reset')"
        :aria-disabled="tool.busy.value || shift === 0"
        @click="tool.change(0)"
        >{{ formatPitchOffset(shift) }}</BubbleBoxTrigger
      >
      <BubbleBoxTrigger
        tag="button"
        type="button"
        :title="t('mixtape.trackPitch.up')"
        :aria-label="t('mixtape.trackPitch.up')"
        :aria-disabled="tool.busy.value || shift >= MAX_PITCH_SEMITONES"
        @click="tool.change(shift + 1)"
        >+</BubbleBoxTrigger
      >
    </div>
    <div class="pitch-keys">
      <strong>{{ tool.keyOf(tool.track.value) || '—' }}</strong>
      <BubbleBoxTrigger
        v-for="neighbor in tool.neighbors.value"
        :key="neighbor.step"
        tag="span"
        :class="{ compatible: neighbor.compatible }"
        :title="
          [
            neighbor.title,
            neighbor.key,
            neighbor.compatible === null
              ? ''
              : t(
                  neighbor.compatible
                    ? 'mixtape.harmonicOrder.compatible'
                    : 'mixtape.harmonicOrder.distant'
                )
          ]
            .filter(Boolean)
            .join(' · ')
        "
      >
        {{ t(neighbor.step < 0 ? 'mixtape.trackPitch.previous' : 'mixtape.trackPitch.next') }}
        {{ neighbor.key || '—' }}{{ neighbor.compatible ? ' ✓' : '' }}
      </BubbleBoxTrigger>
    </div>
  </div>
</template>

<style scoped>
.pitch-menu {
  padding: 4px 10px;
  color: var(--text);
  font: inherit;
}
.pitch-controls,
.pitch-keys {
  display: flex;
  align-items: center;
  gap: 3px;
}
.pitch-controls > span:first-child {
  flex: 1;
}
.pitch-controls button {
  font: inherit;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: 3px;
  min-width: 21px;
  height: 22px;
  cursor: pointer;
  padding: 0 2px;
}
.pitch-controls button:hover,
.pitch-controls button:focus-visible {
  background: var(--hover);
}
.pitch-controls button:focus-visible {
  outline: 1px solid var(--accent);
}
.pitch-controls button[aria-disabled='true'] {
  color: var(--text-weak);
  cursor: default;
}
.pitch-controls .offset {
  font-variant-numeric: tabular-nums;
}
.pitch-keys {
  gap: 8px;
  min-height: 17px;
  color: var(--text-weak);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.pitch-keys strong {
  color: var(--text);
  font-size: 11px;
}
.pitch-keys .compatible {
  color: var(--text);
}
</style>
