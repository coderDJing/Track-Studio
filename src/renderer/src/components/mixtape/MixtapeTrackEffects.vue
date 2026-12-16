<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import { fxRecorderKey } from '../../composables/mixtape/studioFxRecorder'
import { useI18n } from 'vue-i18n'
import { formatPlayerTime } from '@shared/playerTime'
import { planDuplicateFxBlock } from '@shared/mixtapeStudioTransitionFx'
import { zoomToTimelineRange } from '../../composables/mixtape/timelineRangeZoom'
import { useMixtapeShortcutLabels } from '../../composables/mixtape/useMixtapeShortcutLabels'
import type { useMixtape } from '../../composables/useMixtape'
import type { useStudioTrackFx } from '../../composables/mixtape/useStudioTrackFx'
import MixtapeVstRack from './MixtapeVstRack.vue'
import MixtapeStudioFxEditor from './MixtapeStudioFxEditor.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

type Fx = ReturnType<typeof useStudioTrackFx>
const { mix, state, fx } = defineProps<{
  mix: ReturnType<typeof useMixtape>
  state: NonNullable<Fx['state']['value']>
  fx: Fx
}>()
const { t } = useI18n()
const { formatChord } = useMixtapeShortcutLabels()
const bars = fx.bars
const blockBarOptions = [1, 2, 4, 8, 16, 32] as const
function onBlockBarsWheel(event: WheelEvent) {
  if (capturing?.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = blockBarOptions.indexOf(bars.value as (typeof blockBarOptions)[number])
  const nextIdx =
    idx < 0 ? 2 : Math.max(0, Math.min(blockBarOptions.length - 1, idx + (delta > 0 ? 1 : -1)))
  bars.value = blockBarOptions[nextIdx]
}
const vstActive = fx.vst.visible
const editor = ref<InstanceType<typeof MixtapeStudioFxEditor>>()
const capturing = inject(fxRecorderKey)?.active
const selectedIndex = computed(() =>
  state.selected ? state.strips.findIndex((strip) => strip.block.id === state.selected?.id) : -1
)
function stepBlock(delta: -1 | 1) {
  if (!state.strips.length) return
  const index = selectedIndex.value < 0 ? 0 : selectedIndex.value + delta
  const target = state.strips[index]
  if (target) state.locate(target.block)
}
function locate(event: Event) {
  const block = state.strips.find(
    (strip) => strip.block.id === (event.target as HTMLSelectElement).value
  )
  if (block) state.locate(block.block)
}
const selectedStrip = computed(() =>
  selectedIndex.value >= 0 ? state.strips[selectedIndex.value] : undefined
)
function playSelectedBlock() {
  const strip = selectedStrip.value
  if (!strip) return
  mix.transitionAudio.seek(Math.max(0, strip.at - 0.5))
  if (!mix.transportPlaying.value) void mix.handleTransportToggle()
}
function zoomSelectedBlock() {
  const strip = selectedStrip.value
  if (!strip) return
  const startSec = state.grid.clock.timeAt(strip.block.startBeat)
  const endSec = state.grid.clock.timeAt(strip.block.endBeat)
  if (!(endSec > startSec)) return
  mix.suspendFollowPlayhead()
  void zoomToTimelineRange(mix, startSec, endSec, 0.72)
}
const duplicateRange = computed(() => {
  const block = state.selected
  if (!block || !state.controls.insertBlock) return null
  const range = state.controls.ranges[block.effect]
  return range ? planDuplicateFxBlock(range) : null
})
function duplicateSelectedBlock() {
  const block = state.selected
  if (!block || !duplicateRange.value || !state.controls.insertBlock || state.controls.busy) return
  state.controls.insertBlock(block.effect, duplicateRange.value)
}
function handleTrackFxKeyDown(event: KeyboardEvent) {
  if (event.defaultPrevented || capturing?.value) return
  const target = event.target as HTMLElement | null
  if (
    target?.closest('input, textarea, select, [contenteditable="true"], [popover], [role="dialog"]')
  )
    return
  if (event.key === 'Escape') {
    event.preventDefault()
    if (vstActive.value) vstActive.value = false
    else fx.close()
    return
  }
  if (!vstActive.value && !editor.value?.browsingPlugins) {
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const digitMatch = /^Digit([1-6])$/.exec(event.code)
      if (digitMatch) {
        const nextBars = blockBarOptions[Number(digitMatch[1]) - 1]
        if (nextBars) {
          event.preventDefault()
          bars.value = nextBars
        }
        return
      }
    }
    if (
      (event.key === 'Home' || event.key === 'End') &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      state.strips.length > 1 &&
      !target?.closest('[data-fx-point], .shape-pad, .xy-pad')
    ) {
      event.preventDefault()
      const targetStrip = state.strips[event.key === 'Home' ? 0 : state.strips.length - 1]
      if (targetStrip) state.locate(targetStrip.block)
      return
    }
    if (
      (event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight' ||
        event.code === 'BracketLeft' ||
        event.code === 'BracketRight' ||
        event.key === '[' ||
        event.key === ']') &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      state.strips.length > 1
    ) {
      event.preventDefault()
      const forward =
        event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
      stepBlock(forward ? 1 : -1)
      return
    }
    if (
      !event.repeat &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      !target?.closest('button, [data-fx-point], .shape-pad, .xy-pad')
    ) {
      if (event.code === 'KeyZ' && selectedStrip.value) {
        event.preventDefault()
        zoomSelectedBlock()
        return
      }
      if (event.code === 'KeyV') {
        event.preventDefault()
        vstActive.value = !vstActive.value
        return
      }
      if ((event.code === 'KeyA' || event.key === '+') && !state.controls.busy) {
        event.preventDefault()
        state.add()
        return
      }
    }
    if (
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      !event.altKey &&
      event.key.toLowerCase() === 'd' &&
      duplicateRange.value
    ) {
      event.preventDefault()
      duplicateSelectedBlock()
      return
    }
    if (
      !event.repeat &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      (event.code === 'Space' || event.key === ' ') &&
      selectedStrip.value &&
      !target?.closest('button')
    ) {
      event.preventDefault()
      playSelectedBlock()
      return
    }
    if (
      !event.repeat &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      (event.key === 'Delete' || event.key === 'Backspace') &&
      state.selected &&
      !state.controls.busy &&
      !target?.closest('[data-fx-point], .shape-pad')
    ) {
      event.preventDefault()
      state.remove(state.selected)
    }
  }
}
</script>
<template>
  <div class="track-fx" @keydown="handleTrackFxKeyDown">
    <header>
      <button type="button" data-close-track-effects @click="fx.close">
        ‹ {{ t('mixtape.studio.panels.track') }}
      </button>
      <BubbleBoxTrigger
        class="track-title"
        tag="button"
        type="button"
        :title="`${mix.resolveTrackTitle(state.track)} · ${t('mixtape.studio.trackPosition')}`"
        @click="mix.locateTrackOnTimeline(state.track.id)"
      >
        {{ mix.resolveTrackTitle(state.track) }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        wrapper-tag="span"
        :title="t('mixtape.studio.vstRack')"
        :disabled="capturing"
        :aria-pressed="vstActive"
        data-open-vst
        @click="vstActive = !vstActive"
        >VST3{{
          state.track.studioVst?.length ? ' · ' + state.track.studioVst.length : ''
        }}</BubbleBoxTrigger
      >
      <template v-if="!vstActive && !editor?.browsingPlugins">
        <template v-if="state.strips.length">
          <div
            v-if="state.strips.length > 1"
            class="block-step-nav"
            @wheel.prevent="!capturing && stepBlock($event.deltaY > 0 ? 1 : -1)"
          >
            <BubbleBoxTrigger
              tag="button"
              wrapper-tag="span"
              type="button"
              class="block-step-btn"
              data-track-block-prev
              :disabled="capturing || selectedIndex <= 0"
              :title="t('mixtape.studio.previousBlock')"
              shortcut="←"
              :aria-label="t('mixtape.studio.previousBlock')"
              @click="stepBlock(-1)"
              >‹</BubbleBoxTrigger
            >
            <BubbleBoxTrigger
              tag="button"
              wrapper-tag="span"
              type="button"
              class="block-step-btn"
              data-track-block-next
              :disabled="capturing || selectedIndex >= state.strips.length - 1"
              :title="t('mixtape.studio.nextBlock')"
              shortcut="→"
              :aria-label="t('mixtape.studio.nextBlock')"
              @click="stepBlock(1)"
              >›</BubbleBoxTrigger
            >
          </div>
          <select
            class="blocks"
            :disabled="capturing"
            :aria-label="t('mixtape.studio.trackEffects')"
            :value="state.selected?.id ?? ''"
            @change="locate"
            @wheel.prevent="!capturing && stepBlock($event.deltaY > 0 ? 1 : -1)"
          >
            <option value="" disabled>{{ t('mixtape.studio.trackEffects') }}</option>
            <option v-for="strip in state.strips" :key="strip.block.id" :value="strip.block.id">
              {{ formatPlayerTime(strip.at) }} ·
              {{ t('mixtape.studio.transitionEffects.' + strip.block.effect) }}
            </option>
          </select>
          <BubbleBoxTrigger
            v-if="selectedStrip"
            tag="button"
            wrapper-tag="span"
            type="button"
            class="block-step-btn"
            data-track-block-play
            :disabled="capturing"
            :title="t('mixtape.studio.playTrackBlockHint')"
            shortcut="Space"
            :aria-label="t('mixtape.studio.playTrackBlockHint')"
            @click="playSelectedBlock"
            >▶</BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            v-if="selectedStrip"
            tag="button"
            wrapper-tag="span"
            type="button"
            class="block-step-btn"
            data-track-block-zoom
            :disabled="capturing"
            :title="t('mixtape.studio.zoomTrackBlockHint')"
            :aria-label="t('mixtape.studio.zoomTrackBlockHint')"
            @click="zoomSelectedBlock"
            >⌖</BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            v-if="selectedStrip"
            tag="button"
            wrapper-tag="span"
            type="button"
            class="block-step-btn"
            data-track-block-duplicate
            :disabled="capturing || state.controls.busy || !duplicateRange"
            :title="t('mixtape.studio.duplicateTrackBlockHint')"
            :shortcut="formatChord('Mod+D')"
            :aria-label="t('mixtape.studio.duplicateTrackBlockHint')"
            @click="duplicateSelectedBlock"
            >⧉</BubbleBoxTrigger
          >
        </template>
        <select
          v-model.number="bars"
          :disabled="capturing"
          :aria-label="t('mixtape.studio.blockLength')"
          @wheel.prevent="onBlockBarsWheel"
        >
          <option v-for="count in blockBarOptions" :key="count" :value="count">
            {{ t('mixtape.studio.blockBars', { count }) }}
          </option>
        </select>
        <BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          data-add-track-block
          :title="t('mixtape.studio.addBlockHint')"
          :disabled="capturing || state.controls.busy"
          @click="state.add"
          >＋ {{ t('mixtape.studio.addBlock') }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          data-remove-track-block
          :title="t('mixtape.studio.removeBlock')"
          shortcut="Del"
          :disabled="capturing || !state.selected || state.controls.busy"
          @click="state.selected && state.remove(state.selected)"
          >{{ t('mixtape.studio.removeBlock') }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          v-if="state.strips.length > 1 && state.controls.clearAll"
          tag="button"
          type="button"
          wrapper-tag="span"
          data-clear-track-blocks
          :title="t('mixtape.studio.fxClearTrack')"
          :disabled="capturing || state.controls.busy"
          @click="state.controls.clearAll()"
          >{{ t('mixtape.studio.fxClearTrack') }}</BubbleBoxTrigger
        >
      </template>
    </header>
    <MixtapeVstRack v-if="vstActive" :v="fx.vst" :mix="mix" />
    <MixtapeStudioFxEditor
      v-else
      ref="editor"
      :rack="fx.vst"
      :block-id="state.selected?.id"
      :transport="mix"
      :fx="state.controls"
      :row="state.row"
      :source-duration-of="mix.resolveTrackSourceDurationSeconds"
    />
  </div>
</template>
<style scoped>
.track-fx {
  padding: 4px 9px;
  min-width: 0;
  color: var(--text);
  font-size: 11px;
}
header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 5px;
}
button.track-title {
  min-width: 40px;
  flex: 1;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  text-align: left;
  font-weight: 600;
  border-color: transparent;
  background: transparent;
  padding: 0 4px;
}
button.track-title:hover:enabled {
  border-color: transparent;
  background: var(--hover);
}
button,
select {
  font: inherit;
  height: 22px;
  padding: 0 6px;
  cursor: pointer;
  color: var(--text);
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 3px;
}
select.blocks {
  max-width: 32%;
}
button[aria-pressed='true'] {
  color: var(--studio-sample);
  border-color: currentColor;
}
button:hover:enabled {
  border-color: var(--studio-amber);
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
.block-step-nav {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.block-step-btn {
  min-width: 20px;
  padding: 0 4px;
}
button:focus-visible,
select:focus-visible {
  outline: 1px solid var(--studio-transition);
}
[data-add-track-block] {
  color: var(--studio-amber);
}
@container fx (max-width:580px) {
  .track-title {
    display: none;
  }
  header {
    gap: 3px;
  }
}
@container fx (max-height:150px) {
  .track-fx {
    padding-block: 2px;
  }
  header {
    margin-bottom: 2px;
  }
  button,
  select {
    height: 19px;
  }
}
</style>
