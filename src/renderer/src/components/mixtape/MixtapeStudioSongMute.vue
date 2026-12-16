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
const soloed = computed(() => listening.solo.value?.id === item.track.id)
const hint = computed(
  () =>
    t(muted.value ? 'mixtape.studio.unmuteSong' : 'mixtape.studio.muteSong') +
    ' · ' +
    item.track.title
)
const soloHint = computed(
  () =>
    t(soloed.value ? 'mixtape.studio.returnMix' : 'mixtape.studio.soloTrack') +
    ' · ' +
    item.track.title
)
function onSoloClick(event: MouseEvent) {
  if (event.altKey && soloed.value) {
    listening.bypass()
    return
  }
  listening.toggleTrackSolo(item.track.id)
}
function onSoloWheel(event: WheelEvent) {
  if (listening.blocked.value || !event.deltaY) return
  if (!soloed.value) {
    listening.toggleTrackSolo(item.track.id)
    return
  }
  if (listening.canCycle.value) listening.cycle()
}
function onPillKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (!event.repeat && event.code === 'KeyM' && listening.canMute.value) {
    event.preventDefault()
    event.stopPropagation()
    listening.toggleMute(item.track.id)
  } else if (!event.repeat && event.code === 'KeyS' && !listening.blocked.value) {
    event.preventDefault()
    event.stopPropagation()
    listening.toggleTrackSolo(item.track.id)
  } else if (!event.repeat && event.code === 'KeyA' && soloed.value && !listening.blocked.value) {
    event.preventDefault()
    event.stopPropagation()
    listening.bypass()
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    const parent = (event.currentTarget as HTMLElement | null)?.closest(
      '.clip-mute-anchor'
    )?.parentElement
    const pills = parent
      ? [...parent.querySelectorAll<HTMLButtonElement>('button.clip-mute:enabled')]
      : []
    const idx = pills.indexOf(event.currentTarget as HTMLButtonElement)
    const next = pills[(idx + (event.key === 'ArrowRight' ? 1 : -1) + pills.length) % pills.length]
    if (idx >= 0 && next && pills.length > 1) {
      event.preventDefault()
      event.stopPropagation()
      next.focus({ preventScroll: true })
    }
  }
}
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
    @keydown="onPillKeydown"
    @click.stop="listening.toggleMute(item.track.id)"
    >M</BubbleBoxTrigger
  >
  <BubbleBoxTrigger
    v-if="!item.track.fileMissing && (soloed || item.width >= 152)"
    tag="button"
    wrapper-tag="span"
    wrapper-class="clip-mute-anchor"
    type="button"
    class="clip-mute clip-solo"
    data-clip-solo
    :aria-label="soloHint"
    :title="soloHint"
    :shortcut="listening.target.value?.id === item.track.id ? 'S' : ''"
    :disabled="listening.blocked.value"
    :aria-pressed="soloed"
    @pointerdown.stop
    @mousedown.stop
    @keydown="onPillKeydown"
    @click.stop="onSoloClick"
    @wheel.prevent.stop="onSoloWheel"
    >S</BubbleBoxTrigger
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
.clip-mute:focus-visible {
  outline: 1px solid var(--studio-amber);
  outline-offset: 1px;
}
.clip-solo:focus-visible {
  outline: 1px solid var(--accent);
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
.clip-solo[aria-pressed='true'] {
  color: var(--text);
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 35%, var(--bg));
}
</style>
