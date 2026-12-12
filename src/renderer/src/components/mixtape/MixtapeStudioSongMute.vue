<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed } from 'vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import type { useStudioListening } from '../../composables/mixtape/useStudioListening'
import type { TimelineTrackLayout } from '../../composables/mixtape/types'
const { listening, item } = defineProps<{
  listening: ReturnType<typeof useStudioListening>
  item: TimelineTrackLayout
}>()
const { t } = useI18n()
const muted = computed(() => listening.muted.value.has(item.track.id))
const hint = computed(
  () =>
    t(muted.value ? 'mixtape.studio.unmuteSong' : 'mixtape.studio.muteSong') +
    ' · ' +
    item.track.title
)
</script>
<template>
  <BubbleBoxTrigger
    v-if="!item.track.fileMissing && (muted || item.width >= 130)"
    tag="button"
    wrapper-tag="span"
    wrapper-class="clip-mute-anchor"
    type="button"
    class="clip-mute"
    :aria-label="hint"
    :title="hint"
    :shortcut="listening.target.value?.id === item.track.id ? 'M' : ''"
    :disabled="!listening.canMute.value"
    :aria-pressed="muted"
    @pointerdown.stop
    @mousedown.stop
    @click.stop="listening.toggleMute(item.track.id)"
    >M</BubbleBoxTrigger
  >
</template>
<style scoped>
.clip-mute {
  display: grid;
  place-items: center;
  height: 15px;
  width: 17px;
  border-radius: 2px;
  font: inherit;
  line-height: 1;
  font-size: 10px;
  padding: 0;
  background: var(--bg);
  color: var(--text-secondary);
  cursor: pointer;
  border: 1px solid var(--border);
}
.clip-mute:enabled:hover {
  color: var(--text);
  background: var(--hover);
}
.clip-mute:disabled {
  cursor: default;
  opacity: 0.6;
}
.clip-mute[aria-pressed='true'] {
  color: var(--text);
  border-color: var(--studio-amber);
  background: color-mix(in srgb, var(--studio-amber) 35%, var(--bg));
}
</style>
