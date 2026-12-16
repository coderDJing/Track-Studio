<script setup lang="ts">
import { ref } from 'vue'
import { transportKeys } from '../../composables/mixtape/mixtapeShortcuts'
import { useMixtapeShortcutLabels } from '../../composables/mixtape/useMixtapeShortcutLabels'
import { useI18n } from 'vue-i18n'
import { formatPlayerTime, formatTransitionTime } from '@shared/playerTime'
import type { useMixtape } from '../../composables/useMixtape'
import { zoomToTimelineRange } from '../../composables/mixtape/timelineRangeZoom'
import type { useStudioLoopRegion } from '../../composables/mixtape/useStudioLoopRegion'
import type { useStudioMetronome } from '../../composables/mixtape/studioMetronome'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const { mix, region, metronome } = defineProps<{
  mix: ReturnType<typeof useMixtape>
  region: ReturnType<typeof useStudioLoopRegion>
  metronome: ReturnType<typeof useStudioMetronome>
  duration: number
}>()
function zoomLoop() {
  const span = region.range.value
  if (!span) return
  mix.suspendFollowPlayhead()
  void zoomToTimelineRange(mix, span.start, span.end, 0.8)
}
function playLoop() {
  const span = region.range.value
  if (!span) return
  if (!region.active.value) region.toggle()
  mix.transitionAudio.seek(span.start)
  if (!mix.transportPlaying.value) void mix.handleTransportToggle()
}
const { t } = useI18n()
const { formatChord } = useMixtapeShortcutLabels()
const icons = { previous: '‹', half: '½', double: '2×', next: '›' }

const changing = ref(false)
const loopPopover = ref<HTMLElement>()
function handleLoopPopoverKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    loopPopover.value?.hidePopover()
    return
  }
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.code === 'Space' || event.key === ' ') {
    event.preventDefault()
    playLoop()
  } else if (event.code === 'KeyZ') {
    event.preventDefault()
    zoomLoop()
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    region.clear()
    loopPopover.value?.hidePopover()
  } else if (event.key >= '1' && event.key <= '4') {
    const orderedIds = ['previous', 'half', 'double', 'next'] as const
    const actionId = orderedIds[Number(event.key) - 1]
    const action = region.actions.value.find((item) => item.id === actionId)
    if (action && !action.disabled) {
      event.preventDefault()
      region.resize(action.id)
    }
  } else if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']' ||
    event.key === 'ArrowLeft' ||
    event.key === 'ArrowRight'
  ) {
    const actionId =
      event.code === 'BracketLeft' || event.key === '['
        ? 'half'
        : event.code === 'BracketRight' || event.key === ']'
          ? 'double'
          : event.key === 'ArrowLeft'
            ? 'previous'
            : 'next'
    const action = region.actions.value.find((item) => item.id === actionId)
    if (action && !action.disabled) {
      event.preventDefault()
      region.resize(actionId)
    }
  }
}
let drag: { id: number; y: number; initial: number } | undefined
let suppressClick = false
function beginVolume(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || drag) return
  const el = event.currentTarget as HTMLElement
  el.setPointerCapture(event.pointerId)
  drag = { id: event.pointerId, y: event.clientY, initial: metronome.volume.value }
  suppressClick = false
}
function adjustVolume(event: PointerEvent) {
  if (event.pointerId !== drag?.id) return
  const delta = drag.y - event.clientY
  if (!changing.value && Math.abs(delta) < 3) return
  changing.value = true
  metronome.setVolume(drag.initial + delta)
}
function endVolume(event: PointerEvent) {
  if (event.pointerId !== drag?.id) return
  if (changing.value) {
    if (event.type === 'pointerup') metronome.rememberVolume()
    else metronome.setVolume(drag.initial)
    suppressClick = true
  }
  changing.value = false
  drag = undefined
}
function toggleClick(event: MouseEvent) {
  if (!event.detail || !suppressClick) {
    if (event.altKey) {
      metronome.setVolume(60)
      metronome.rememberVolume()
    } else {
      metronome.toggle()
    }
  }
  suppressClick = false
}
function handleRegionToggleClick(event: MouseEvent) {
  if (event.altKey && region.range.value) {
    playLoop()
    return
  }
  region.toggle()
}
function jumpLoopPoint(edge: 'start' | 'end') {
  const existing = region[edge].value
  if (existing !== null) mix.transitionAudio.seek(existing)
}
function handleLoopPointClick(edge: 'start' | 'end', event: MouseEvent) {
  const existing = region[edge].value
  if (event.altKey && existing !== null) {
    mix.transitionAudio.seek(existing)
    return
  }
  region.setPoint(edge)
}
function handleLoopSizeWheel(event: WheelEvent) {
  if (!region.range.value || !event.deltaY) return
  const actionId = event.shiftKey
    ? event.deltaY < 0
      ? 'previous'
      : 'next'
    : event.deltaY < 0
      ? 'double'
      : 'half'
  const action = region.actions.value.find((item) => item.id === actionId)
  if (action && !action.disabled) region.resize(actionId)
}
function nudgeVolume(step: number) {
  metronome.setVolume(metronome.volume.value + step)
  metronome.rememberVolume()
}
function handleMetronomeWheel(event: WheelEvent) {
  if (!metronome.available.value) return
  const direction = event.deltaY < 0 ? 1 : event.deltaY > 0 ? -1 : 0
  if (!direction) return
  nudgeVolume(direction * (event.shiftKey ? 1 : 5))
}
function resetMetronomeVolume() {
  if (!metronome.available.value) return
  metronome.setVolume(60)
  metronome.rememberVolume()
}
function handleMetronomeKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  if (event.key === 'Home' || event.key === '0' || (!event.repeat && event.code === 'KeyR')) {
    event.preventDefault()
    event.stopPropagation()
    resetMetronomeVolume()
    return
  }
  if (!event.repeat && event.key === 'End') {
    event.preventDefault()
    event.stopPropagation()
    metronome.setVolume(100)
    metronome.rememberVolume()
    return
  }
  if (!event.repeat && event.code === 'KeyM') {
    event.preventDefault()
    event.stopPropagation()
    metronome.toggle()
    return
  }
  if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    event.stopPropagation()
    nudgeVolume(event.key === 'PageUp' ? 15 : -15)
    return
  }
  if (
    event.key !== 'ArrowUp' &&
    event.key !== 'ArrowDown' &&
    event.code !== 'BracketLeft' &&
    event.code !== 'BracketRight' &&
    event.key !== '[' &&
    event.key !== ']'
  )
    return
  event.preventDefault()
  event.stopPropagation()
  const up = event.key === 'ArrowUp' || event.code === 'BracketRight' || event.key === ']'
  nudgeVolume((up ? 1 : -1) * (event.shiftKey ? 1 : 5))
}
function handleLoopSizeKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    event.stopPropagation()
    region.clear()
  } else if (!event.repeat && event.code === 'KeyZ') {
    event.preventDefault()
    event.stopPropagation()
    zoomLoop()
  }
}
</script>
<template>
  <div class="studio-playback-tools">
    <BubbleBoxTrigger
      tag="button"
      type="button"
      wrapper-tag="span"
      :disabled="!duration"
      class="region-toggle"
      :aria-pressed="region.active.value"
      :aria-label="t('mixtape.studio.repeatRegion')"
      :title="t('mixtape.studio.regionHint')"
      @click="handleRegionToggleClick"
    >
      <svg viewBox="0 0 18 18" aria-hidden="true">
        <path d="M3 9V6c0-1 .6-2 2-2h9m-3-3 3 3-3 3M15 9v3c0 1-.6 2-2 2H4m3-3-3 3 3 3" />
      </svg>
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      v-for="edge in ['start', 'end'] as const"
      :key="edge"
      tag="button"
      wrapper-tag="span"
      type="button"
      :data-loop-point="edge"
      :shortcut="transportKeys[edge]"
      :aria-pressed="region[edge].value !== null"
      :disabled="!duration"
      :title="
        t('mixtape.studio.loopPoint.' + edge) +
        (region[edge].value === null ? '' : ' · ' + formatPlayerTime(region[edge].value!))
      "
      @click="handleLoopPointClick(edge, $event)"
      @dblclick.stop="jumpLoopPoint(edge)"
      @contextmenu.prevent.stop="jumpLoopPoint(edge)"
      >{{ edge === 'start' ? 'IN' : 'OUT' }}</BubbleBoxTrigger
    >
    <template v-if="region.range.value">
      <BubbleBoxTrigger
        tag="button"
        class="loop-size"
        type="button"
        popovertarget="studio-loop-options"
        :aria-label="t('mixtape.studio.loopEdit.length')"
        :title="`${t('mixtape.studio.loopEdit.length')} · ${t('mixtape.studio.loopEdit.zoom')}`"
        @dblclick.stop="zoomLoop"
        @wheel.prevent="handleLoopSizeWheel"
        @keydown="handleLoopSizeKeydown"
      >
        {{ formatTransitionTime(region.range.value.end - region.range.value.start) }} ▴
      </BubbleBoxTrigger>
      <div
        id="studio-loop-options"
        ref="loopPopover"
        popover="auto"
        role="dialog"
        :aria-label="t('mixtape.studio.loopEdit.length')"
        @keydown.stop="handleLoopPopoverKeydown"
      >
        <span
          >{{ formatTransitionTime(region.range.value.start) }} –
          {{ formatTransitionTime(region.range.value.end) }}</span
        >
        <div class="loop-actions">
          <BubbleBoxTrigger
            v-for="action in region.actions.value"
            :key="action.id"
            tag="button"
            wrapper-tag="span"
            type="button"
            :data-loop-edit="action.id"
            :disabled="action.disabled"
            :title="t('mixtape.studio.loopEdit.' + action.id)"
            :aria-label="t('mixtape.studio.loopEdit.' + action.id)"
            @click="region.resize(action.id)"
            >{{ icons[action.id] }}</BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            data-loop-edit="play"
            :title="t('mixtape.studio.loopEdit.play')"
            shortcut="Space"
            :aria-label="t('mixtape.studio.loopEdit.play')"
            @click="playLoop"
            >▶</BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            data-loop-edit="zoom"
            :title="t('mixtape.studio.loopEdit.zoom')"
            shortcut="Z"
            :aria-label="t('mixtape.studio.loopEdit.zoom')"
            @click="zoomLoop"
            >⌖</BubbleBoxTrigger
          >
        </div>
      </div>
    </template>
    <BubbleBoxTrigger
      v-if="region.start.value !== null || region.end.value !== null"
      tag="button"
      type="button"
      :aria-label="t('mixtape.studio.clearRegion')"
      :title="t('mixtape.studio.clearRegion')"
      @click="region.clear"
      >×</BubbleBoxTrigger
    >
    <BubbleBoxTrigger
      tag="button"
      type="button"
      wrapper-tag="span"
      class="studio-metronome"
      :shortcut="formatChord('Mod+K')"
      :disabled="!metronome.available.value"
      :aria-pressed="metronome.enabled.value"
      :title="changing ? '' : t('mixtape.studio.metronomeLevel', { n: metronome.volume.value })"
      :aria-label="t('mixtape.studio.metronome') + ' · ' + metronome.volume.value + '%'"
      :style="{ '--click-level': metronome.volume.value + '%' }"
      @click="toggleClick"
      @contextmenu.prevent.stop="resetMetronomeVolume"
      @pointerdown="beginVolume"
      @pointermove="adjustVolume"
      @pointerup="endVolume"
      @pointercancel="endVolume"
      @lostpointercapture="endVolume"
      @wheel.prevent="handleMetronomeWheel"
      @keydown="handleMetronomeKeydown"
    >
      <span v-if="changing" class="click-level">{{ metronome.volume.value }}%</span>
      <svg viewBox="0 0 18 18" aria-hidden="true">
        <path d="M3 15 7 3h3l4 12H3zm5-3 6-8M5 15h8" />
      </svg>
    </BubbleBoxTrigger>
  </div>
</template>
<style scoped>
.studio-playback-tools {
  display: flex;
  align-items: center;
  gap: 2px;
}
button {
  height: 23px;
  min-width: 21px;
  display: grid;
  place-items: center;
  padding: 0 3px;
  font: inherit;
  font-size: 10px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text-secondary);
  cursor: pointer;
}
button[aria-pressed='true'] {
  color: var(--studio-amber);
  border-color: currentColor;
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
.studio-metronome {
  position: relative;
  touch-action: none;
  cursor: ns-resize;
}
.studio-metronome::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  width: var(--click-level);
  height: 2px;
  background: var(--studio-amber);
}
.click-level {
  position: absolute;
  bottom: calc(100% + 4px);
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 2px 5px;
  background: var(--bg-elev);
  color: var(--text);
  pointer-events: none;
  z-index: 12;
}
.loop-size {
  anchor-name: --studio-loop-size;
  font-variant-numeric: tabular-nums;
}
#studio-loop-options {
  position: fixed;
  inset: auto;
  position-anchor: --studio-loop-size;
  position-area: top;
  position-try-fallbacks: flip-block;
  margin: 4px 0;
  padding: 7px;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
  box-shadow: 0 4px 14px var(--mixtape-menu-shadow);
  font-size: 11px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.loop-actions {
  display: flex;
  gap: 3px;
  margin-top: 5px;
}
.loop-actions button {
  width: 32px;
  font-size: 13px;
}
button:enabled:hover {
  background: var(--hover);
}
svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linejoin: round;
}
</style>
