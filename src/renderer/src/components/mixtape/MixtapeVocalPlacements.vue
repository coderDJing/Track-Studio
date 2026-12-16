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
function stepCandidate(delta: number) {
  if (phase.value === 'saving' || !clips.value.length) return
  const base = selected.value < 0 ? 0 : selected.value
  const len = clips.value.length
  const next = (((base + delta) % len) + len) % len
  listen(next)
}
function onCandidatesWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  stepCandidate(delta > 0 ? 1 : -1)
}
function handleKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close()
    return
  }
  if (phase.value === 'saving') return
  if (!event.repeat && (event.key === 's' || event.key === 'S')) {
    event.preventDefault()
    event.stopPropagation()
    props.finder.swap()
    return
  }
  if (!clips.value.length) return
  if (
    event.key === 'ArrowLeft' ||
    event.key === 'ArrowRight' ||
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    event.stopPropagation()
    stepCandidate(
      event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    )
    return
  }
  if (
    event.key === 'Home' ||
    event.key === 'End' ||
    (!event.shiftKey && !event.repeat && (event.key === '0' || event.code === 'KeyR'))
  ) {
    event.preventDefault()
    event.stopPropagation()
    listen(event.key === 'End' ? clips.value.length - 1 : 0)
    return
  }
  if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    event.stopPropagation()
    stepCandidate(event.key === 'PageDown' ? 3 : -3)
    return
  }
  if (!event.repeat && /^[1-9]$/.test(event.key)) {
    const idx = Number(event.key) - 1
    if (idx < clips.value.length) {
      event.preventDefault()
      event.stopPropagation()
      listen(idx)
    }
    return
  }
  if (
    !event.repeat &&
    (event.code === 'Space' || event.key === ' ') &&
    !(event.target instanceof Element && event.target.closest('button'))
  ) {
    event.preventDefault()
    event.stopPropagation()
    listen(selected.value < 0 ? 0 : selected.value)
    return
  }
  if (
    !event.repeat &&
    event.key === 'Enter' &&
    selected.value >= 0 &&
    ['playing', 'ready'].includes(phase.value) &&
    !(event.target instanceof Element && event.target.closest('button'))
  ) {
    event.preventDefault()
    event.stopPropagation()
    insert()
  }
}
</script>
<template>
  <section
    v-if="names"
    class="vocal-placements"
    :aria-label="t('mixtape.vocalFit.menu')"
    tabindex="-1"
    @keydown="handleKeydown"
  >
    <strong>{{ t('mixtape.vocalFit.menu') }}</strong>
    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      :disabled="phase === 'saving'"
      :title="t('mixtape.vocalFit.swap')"
      shortcut="S"
      @click="finder.swap"
    >
      {{ t('mixtape.vocalFit.swap') }}
    </BubbleBoxTrigger>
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
    <div v-if="clips.length" class="vocal-candidates" @wheel.prevent="onCandidatesWheel">
      <BubbleBoxTrigger
        v-for="(clip, i) in clips"
        :key="clip.id"
        tag="button"
        wrapper-tag="span"
        type="button"
        :title="t('mixtape.vocalFit.listen', { time: stamp(clip.startSec) })"
        :shortcut="i < 9 ? String(i + 1) : ''"
        :aria-label="t('mixtape.vocalFit.listen', { time: stamp(clip.startSec) })"
        :aria-pressed="selected === i"
        :disabled="phase === 'saving'"
        @click="listen(i)"
        @dblclick="selected === i && ['playing', 'ready'].includes(phase) && insert()"
      >
        {{ selected === i && phase === 'playing' ? '■' : '▶' }} {{ stamp(clip.startSec) }}
      </BubbleBoxTrigger>
    </div>
    <BubbleBoxTrigger
      v-if="clips.length"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="vocal-insert"
      :disabled="selected < 0 || !['playing', 'ready'].includes(phase)"
      :title="t('mixtape.vocalFit.insert')"
      shortcut="Enter"
      @click="insert"
    >
      {{ t('mixtape.vocalFit.insert') }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      class="vocal-close"
      type="button"
      :disabled="phase === 'saving'"
      :title="t('common.close')"
      shortcut="Esc"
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
.vocal-candidates {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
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
.vocal-insert:enabled {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 15%, var(--bg-elev));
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
