<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import type { useVocalPlacements } from '@renderer/composables/mixtape/useVocalPlacements'
const props = defineProps<{ finder: ReturnType<typeof useVocalPlacements> }>()
const { names, phase, clips, selected, listen, insert, close } = props.finder
const { t } = useI18n()
function stamp(s: number) {
  const tenths = Math.round(s * 10)
  return Math.floor(tenths / 600) + ':' + ((tenths % 600) / 10).toFixed(1).padStart(4, '0')
}
function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close()
    return
  }
  if (phase.value === 'saving' || !clips.value.length) return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    event.stopPropagation()
    const delta = event.key === 'ArrowRight' ? 1 : -1
    const base = selected.value < 0 ? 0 : selected.value
    const next = (base + delta + clips.value.length) % clips.value.length
    listen(next)
  }
}
</script>
<template>
  <section
    v-if="names"
    class="vocal-placements"
    :aria-label="t('mixtape.vocalFit.menu')"
    @keydown="handleKeydown"
  >
    <strong>{{ t('mixtape.vocalFit.menu') }}</strong>
    <button type="button" :disabled="phase === 'saving'" @click="finder.swap">
      {{ t('mixtape.vocalFit.swap') }}
    </button>
    <BubbleBoxTrigger tag="span" class="vocal-pair" :title="names" only-when-overflow>{{
      names
    }}</BubbleBoxTrigger>
    <span v-if="clips[0]" class="vocal-source">{{
      t(finder.phrase.value ? 'mixtape.vocalFit.phrase' : 'mixtape.vocalFit.source', {
        start: stamp(clips[0].sourceStartSec),
        end: stamp(clips[0].sourceEndSec)
      })
    }}</span>
    <span v-if="['search', 'empty', 'error', 'render'].includes(phase)" role="status">{{
      t('mixtape.vocalFit.' + phase)
    }}</span>
    <button
      v-for="(clip, i) in clips"
      :key="clip.id"
      type="button"
      :aria-label="t('mixtape.vocalFit.listen', { time: stamp(clip.startSec) })"
      :aria-pressed="selected === i"
      :disabled="phase === 'saving'"
      @click="listen(i)"
    >
      {{ selected === i && phase === 'playing' ? '■' : '▶' }} {{ stamp(clip.startSec) }}
    </button>
    <button
      v-if="clips.length"
      type="button"
      :disabled="selected < 0 || !['playing', 'ready'].includes(phase)"
      @click="insert"
    >
      {{ t('mixtape.vocalFit.insert') }}
    </button>
    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      class="vocal-close"
      type="button"
      :disabled="phase === 'saving'"
      :title="t('common.close')"
      :aria-label="t('common.close')"
      @click="close"
    >
      ×
    </BubbleBoxTrigger>
  </section>
</template>
<style scoped>
.vocal-placements {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  padding: 5px 12px;
  background: var(--bg-elev);
  color: var(--text);
  border-bottom: 1px solid var(--border);
  font-size: 12px;
}
.vocal-source {
  color: var(--text-weak);
  font-variant-numeric: tabular-nums;
}
.vocal-pair {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 30vw;
  color: var(--text-weak);
}
button {
  font: inherit;
  font-variant-numeric: tabular-nums;
  background: transparent;
  color: inherit;
  border: 1px solid var(--border);
  border-radius: 4px;
  cursor: pointer;
  padding: 3px 7px;
}
button[aria-pressed='true'] {
  color: var(--accent);
  border-color: currentColor;
}
button:hover:enabled {
  background: var(--hover);
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
.vocal-placements > :deep(span:last-child) {
  margin-left: auto;
}
.vocal-close {
  border: 0;
  font-size: 16px;
}
</style>
