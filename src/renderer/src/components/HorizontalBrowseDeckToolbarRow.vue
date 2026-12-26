<script setup lang="ts">
import { usbEditGridKey } from '@renderer/composables/horizontalBrowse/usePioneerUsbEditGrid'
import { deckCuePreviewsKey } from '@renderer/composables/horizontalBrowse/useDeckCuePreview'
import { computed, inject } from 'vue'
import HorizontalBrowsePitchControl from './HorizontalBrowsePitchControl.vue'
import { horizontalBrowsePitchKey } from '@renderer/composables/horizontalBrowse/useHorizontalBrowsePitch'
import HorizontalBrowseLoopControl from './HorizontalBrowseLoopControl.vue'
import BeatGridMetronomeControls from '@renderer/components/BeatGridMetronomeControls.vue'
import MixtapeBeatAlignGridAdjustToolbar from '@renderer/components/mixtapeBeatAlignGridAdjustToolbar.vue'
import HorizontalBrowseDeckMoveButton from '@renderer/components/HorizontalBrowseDeckMoveButton.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import type { HorizontalBrowseDeckMoveTargetLibrary } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckMove'
import type { LibraryTransferActionMode } from '@renderer/utils/libraryTransfer'
import type { HorizontalBrowseTempoNudgeDirection } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckTempoNudge'

const pitchControls = inject(horizontalBrowsePitchKey, null)
const previews = inject(deckCuePreviewsKey, null)

const props = defineProps<{
  deck: 'top' | 'bottom'
  disabled: boolean
  bpmInputDisabled: boolean
  showGridControls: boolean
  bpmInputValue: string
  bpmStep: number
  bpmMin: number
  bpmMax: number
  bpmInputTitle?: string
  bpmInputFirst?: boolean
  showTapButton?: boolean
  tapBpmTitle?: string
  gridControlsDisabled?: boolean
  gridShiftOnly?: boolean
  showSplitAfterPlayhead?: boolean
  showDeleteBoundary?: boolean
  gridAdjustScope?: 'whole' | 'after'
  loopBeatLabel: string
  loopActive: boolean
  loopDisabled: boolean
  songPresent: boolean
  readOnlySource: boolean
  quantizeEnabled: boolean
  masterTempoEnabled: boolean
  showMetronome: boolean
  metronomeEnabled: boolean
  metronomeVolumeLevel: 1 | 2 | 3
  canToggleMetronome: boolean
  tempoNudgeActiveDirection?: HorizontalBrowseTempoNudgeDirection | null
  showTempoNudge?: boolean
  showLargeShiftButtons?: boolean
  hideTransportActions?: boolean
  showQuantizeAction?: boolean
}>()

const session = inject(usbEditGridKey, null)
const usb = computed(() => (props.deck === 'top' && session?.active.value ? session : null))
const disabled = computed(() => props.disabled || (!!usb.value && !usb.value.ready.value))
const emit = defineEmits<{
  (event: 'set-downbeat-line'): void
  (event: 'shift-left-large'): void
  (event: 'shift-left-small'): void
  (event: 'shift-right-small'): void
  (event: 'shift-right-large'): void
  (event: 'update-bpm-input', value: string): void
  (event: 'live-bpm-input', value: string): void
  (event: 'blur-bpm-input'): void
  (event: 'tap-bpm'): void
  (event: 'memory-cue'): void
  (event: 'select-whole-adjustment'): void
  (event: 'split-after-playhead'): void
  (event: 'delete-boundary'): void
  (event: 'loop-step-down'): void
  (event: 'loop-step-up'): void
  (event: 'toggle-loop'): void
  (event: 'toggle-master-tempo'): void
  (event: 'reset-tempo'): void
  (event: 'toggle-quantize'): void
  (event: 'cycle-metronome-state'): void
  (event: 'tempo-nudge-start', direction: HorizontalBrowseTempoNudgeDirection): void
  (event: 'tempo-nudge-end', direction: HorizontalBrowseTempoNudgeDirection): void
  (
    event: 'select-move-target',
    target: HorizontalBrowseDeckMoveTargetLibrary,
    actionMode?: LibraryTransferActionMode
  ): void
}>()

const captureTempoNudgePointer = (event: PointerEvent) => {
  const target = event.currentTarget as HTMLElement | null
  target?.setPointerCapture?.(event.pointerId)
}

const releaseTempoNudgePointer = (event: PointerEvent) => {
  const target = event.currentTarget as HTMLElement | null
  if (target?.hasPointerCapture?.(event.pointerId)) {
    target.releasePointerCapture?.(event.pointerId)
  }
}

const handleTempoNudgePointerDown = (
  direction: HorizontalBrowseTempoNudgeDirection,
  event: PointerEvent
) => {
  if (!props.songPresent || event.button !== 0) return
  captureTempoNudgePointer(event)
  emit('tempo-nudge-start', direction)
}

const handleTempoNudgePointerEnd = (
  direction: HorizontalBrowseTempoNudgeDirection,
  event: PointerEvent
) => {
  releaseTempoNudgePointer(event)
  emit('tempo-nudge-end', direction)
}

const handleTempoNudgeKeyDown = (
  direction: HorizontalBrowseTempoNudgeDirection,
  event: KeyboardEvent
) => {
  if (!props.songPresent || event.repeat) return
  emit('tempo-nudge-start', direction)
}

const handleTempoNudgeKeyUp = (direction: HorizontalBrowseTempoNudgeDirection) => {
  emit('tempo-nudge-end', direction)
}
</script>

<template>
  <div class="overview__toolbar-row">
    <div
      class="overview__toolbar-main"
      :class="{ 'is-usb-edit': usb }"
      :data-user-guide-target="props.showGridControls ? 'edit-grid' : undefined"
    >
      <slot name="leading" />
      <slot name="tools">
        <MixtapeBeatAlignGridAdjustToolbar
          :disabled="disabled"
          :bpm-input-disabled="usb ? disabled : props.bpmInputDisabled"
          :grid-controls-disabled="usb ? disabled : props.gridControlsDisabled"
          :show-downbeat-line="!!usb || !props.gridShiftOnly"
          :on-adjust-spacing="usb?.spacing"
          :on-scale-density="usb?.density"
          :show-grid-controls="props.showGridControls"
          :bpm-input-value="usb ? usb.bpm.value : props.bpmInputValue"
          :bpm-step="usb ? 0.01 : props.bpmStep"
          :bpm-min="usb ? 40 : props.bpmMin"
          :bpm-max="usb ? 499.99 : props.bpmMax"
          :bpm-input-title="props.bpmInputTitle"
          :bpm-input-first="props.bpmInputFirst"
          :show-tap-button="props.showTapButton === true"
          :show-spacing-buttons="!!usb || (props.showTapButton === true && !props.gridShiftOnly)"
          :tap-bpm-title="props.tapBpmTitle"
          :show-memory-button="props.showGridControls && !previews?.[props.deck].opened"
          :show-split-after-playhead="!!usb || props.showSplitAfterPlayhead"
          :show-delete-boundary="props.showDeleteBoundary"
          :grid-adjust-scope="
            usb ? (usb.range.value === undefined ? 'whole' : 'after') : props.gridAdjustScope
          "
          :show-large-shift-buttons="props.showLargeShiftButtons"
          @set-downbeat-line="usb ? usb.align() : emit('set-downbeat-line')"
          @shift-left-large="emit('shift-left-large')"
          @shift-left-small="emit('shift-left-small')"
          @shift-right-small="emit('shift-right-small')"
          @shift-right-large="emit('shift-right-large')"
          @update-bpm-input="usb ? usb.updateBpm($event) : emit('update-bpm-input', $event)"
          @live-bpm-input="emit('live-bpm-input', $event)"
          @blur-bpm-input="usb ? usb.blurBpm() : emit('blur-bpm-input')"
          @tap-bpm="usb ? usb.tap() : emit('tap-bpm')"
          @memory-cue="emit('memory-cue')"
          @select-whole-adjustment="usb ? usb.whole() : emit('select-whole-adjustment')"
          @split-after-playhead="usb ? usb.split() : emit('split-after-playhead')"
          @delete-boundary="emit('delete-boundary')"
        />
        <HorizontalBrowseLoopControl
          :loop-disabled="props.loopDisabled"
          :loop-active="props.loopActive"
          :loop-beat-label="props.loopBeatLabel"
          @loop-step-down="emit('loop-step-down')"
          @toggle-loop="emit('toggle-loop')"
          @loop-step-up="emit('loop-step-up')"
        />
        <div v-if="props.showMetronome" class="overview__toolbar-group">
          <BeatGridMetronomeControls
            :metronome-enabled="props.metronomeEnabled"
            :metronome-volume-level="props.metronomeVolumeLevel"
            :can-toggle-metronome="props.canToggleMetronome"
            @cycle-metronome-state="emit('cycle-metronome-state')"
          />
        </div>
        <div
          v-if="props.showTempoNudge !== false"
          class="overview__toolbar-group overview__tempo-nudge-control"
          data-native-space-activation
          role="group"
          :aria-label="t('horizontalBrowse.tempoNudgeGroup')"
        >
          <bubbleBoxTrigger
            wrapper-tag="span"
            tag="button"
            type="button"
            class="overview__tempo-nudge-btn"
            :class="{ 'is-active': props.tempoNudgeActiveDirection === 'fast' }"
            :disabled="!props.songPresent"
            :title="t('horizontalBrowse.tempoNudgeFaster')"
            :aria-label="t('horizontalBrowse.tempoNudgeFaster')"
            @pointerdown="handleTempoNudgePointerDown('fast', $event)"
            @pointerup="handleTempoNudgePointerEnd('fast', $event)"
            @pointercancel="handleTempoNudgePointerEnd('fast', $event)"
            @lostpointercapture="emit('tempo-nudge-end', 'fast')"
            @blur="emit('tempo-nudge-end', 'fast')"
            @keydown.space.prevent="handleTempoNudgeKeyDown('fast', $event)"
            @keyup.space.prevent="handleTempoNudgeKeyUp('fast')"
            @keydown.enter.prevent="handleTempoNudgeKeyDown('fast', $event)"
            @keyup.enter.prevent="handleTempoNudgeKeyUp('fast')"
          >
            <svg viewBox="0 0 18 16" aria-hidden="true" focusable="false">
              <path d="M14.5 8H3.5l4.8-4.5"></path>
            </svg>
          </bubbleBoxTrigger>
          <bubbleBoxTrigger
            wrapper-tag="span"
            tag="button"
            type="button"
            class="overview__tempo-nudge-btn"
            :class="{ 'is-active': props.tempoNudgeActiveDirection === 'slow' }"
            :disabled="!props.songPresent"
            :title="t('horizontalBrowse.tempoNudgeSlower')"
            :aria-label="t('horizontalBrowse.tempoNudgeSlower')"
            @pointerdown="handleTempoNudgePointerDown('slow', $event)"
            @pointerup="handleTempoNudgePointerEnd('slow', $event)"
            @pointercancel="handleTempoNudgePointerEnd('slow', $event)"
            @lostpointercapture="emit('tempo-nudge-end', 'slow')"
            @blur="emit('tempo-nudge-end', 'slow')"
            @keydown.space.prevent="handleTempoNudgeKeyDown('slow', $event)"
            @keyup.space.prevent="handleTempoNudgeKeyUp('slow')"
            @keydown.enter.prevent="handleTempoNudgeKeyDown('slow', $event)"
            @keyup.enter.prevent="handleTempoNudgeKeyUp('slow')"
          >
            <svg viewBox="0 0 18 16" aria-hidden="true" focusable="false">
              <path d="M3.5 8h11l-4.8-4.5"></path>
            </svg>
          </bubbleBoxTrigger>
        </div>
      </slot>
    </div>
    <div
      v-if="!props.hideTransportActions || props.showQuantizeAction"
      class="overview__toolbar-actions"
    >
      <template v-if="!props.hideTransportActions">
        <HorizontalBrowsePitchControl v-if="pitchControls" :deck="deck" />
        <div class="overview__toolbar-group overview__toolbar-group--actions">
          <bubbleBoxTrigger
            wrapper-tag="span"
            tag="button"
            type="button"
            class="overview__transport-btn"
            :class="{ 'is-active': props.masterTempoEnabled }"
            :disabled="!props.songPresent"
            :title="t('horizontalBrowse.masterTempo')"
            :aria-label="t('horizontalBrowse.masterTempo')"
            :aria-pressed="Boolean(props.masterTempoEnabled)"
            @click="emit('toggle-master-tempo')"
          >
            MT
          </bubbleBoxTrigger>
          <bubbleBoxTrigger
            wrapper-tag="span"
            tag="button"
            type="button"
            class="overview__transport-btn"
            :disabled="!props.songPresent"
            :title="t('horizontalBrowse.resetTempo')"
            :aria-label="t('horizontalBrowse.resetTempo')"
            @click="emit('reset-tempo')"
          >
            RES
          </bubbleBoxTrigger>
        </div>
        <div class="overview__toolbar-group">
          <bubbleBoxTrigger
            wrapper-tag="span"
            tag="button"
            type="button"
            class="overview__transport-btn"
            :class="{ 'is-active': props.quantizeEnabled }"
            :disabled="!props.songPresent"
            :title="t('horizontalBrowse.quantize')"
            :aria-label="t('horizontalBrowse.quantize')"
            :aria-pressed="Boolean(props.quantizeEnabled)"
            @click="emit('toggle-quantize')"
          >
            Q
          </bubbleBoxTrigger>
        </div>
        <div class="overview__toolbar-group">
          <HorizontalBrowseDeckMoveButton
            :deck="props.deck"
            :disabled="!props.songPresent"
            :read-only-source="props.readOnlySource"
            @select-target="(target, actionMode) => emit('select-move-target', target, actionMode)"
          />
        </div>
      </template>
      <div v-if="props.showQuantizeAction" class="overview__toolbar-group">
        <bubbleBoxTrigger
          wrapper-tag="span"
          tag="button"
          type="button"
          class="overview__transport-btn"
          :class="{ 'is-active': props.quantizeEnabled }"
          :disabled="!props.songPresent"
          :title="t('horizontalBrowse.quantize')"
          :aria-label="t('horizontalBrowse.quantize')"
          :aria-pressed="Boolean(props.quantizeEnabled)"
          @click="emit('toggle-quantize')"
        >
          Q
        </bubbleBoxTrigger>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.overview__toolbar-row {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  min-width: 0;
  width: 100%;
  height: 100%;
  padding: 0 8px;
  box-sizing: border-box;
}

.overview__toolbar-main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
}

.overview__toolbar-main :deep(.grid-adjust-bpm-input) {
  width: 44px;
  font-family: var(--font-mono);
  font-size: 12px;
}

.overview__toolbar-main.is-usb-edit {
  overflow-x: auto;
  scrollbar-width: none;

  > :deep(*) {
    flex-shrink: 0;
  }

  :deep(.grid-adjust-bpm-input) {
    width: 50px;
  }
}

.overview__toolbar-main :deep(.overview__loop-value) {
  font-family: var(--font-mono);
  font-size: 12px;
}

/* 保留合并分段工具栏分组，并按 VS Code Modern 4px 圆角与边框规范统一 */
.overview__toolbar-main,
.overview__toolbar-actions,
.overview__toolbar-main :deep(.grid-adjust-toolbar) {
  gap: 8px;
}

.overview__toolbar-row :deep(.grid-adjust-toolbar__group--icons),
.overview__toolbar-row :deep(.overview__loop-control),
.overview__toolbar-row :deep(.overview__tempo-nudge-control),
.overview__toolbar-row :deep(.overview__toolbar-group--actions) {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  padding: 2px;
  border-radius: 4px;
  background: var(--bg-elev);
  border: 1px solid var(--border);
}

.overview__toolbar-row :deep(.grid-adjust-toolbar__group--icons button),
.overview__toolbar-row :deep(.overview__loop-control button),
.overview__toolbar-row :deep(.overview__tempo-nudge-control button),
.overview__toolbar-row :deep(.overview__toolbar-group--actions button) {
  height: 20px;
  border-radius: 3px;
}

.overview__toolbar-row :deep(.grid-adjust-toolbar__group--icons button:not(.is-active)),
.overview__toolbar-row :deep(.overview__loop-control button:not(.is-active)),
.overview__toolbar-row :deep(.overview__tempo-nudge-control button:not(.is-active)),
.overview__toolbar-row :deep(.overview__toolbar-group--actions button:not(.is-active)) {
  background: transparent;
  border-color: transparent;
}

.overview__toolbar-row
  :deep(.grid-adjust-toolbar__group--icons button:not(.is-active):hover:not(:disabled)),
.overview__toolbar-row :deep(.overview__loop-control button:not(.is-active):hover:not(:disabled)),
.overview__toolbar-row
  :deep(.overview__tempo-nudge-control button:not(.is-active):hover:not(:disabled)),
.overview__toolbar-row
  :deep(.overview__toolbar-group--actions button:not(.is-active):hover:not(:disabled)) {
  background: var(--vscode-btn-hover, var(--hover));
}

.overview__toolbar-row :deep(.grid-adjust-memory-btn),
.overview__toolbar-row :deep(.metronome-cycle-btn),
.overview__toolbar-row :deep(.pitch-trigger),
.overview__toolbar-row :deep(.deck-move-button__trigger),
.overview__toolbar-row :deep(.grid-adjust-bpm-input) {
  height: 24px;
  border-radius: 4px;
}

.overview__toolbar-row :deep(.grid-adjust-memory-btn),
.overview__toolbar-row :deep(.metronome-cycle-btn:not(.is-active)),
.overview__toolbar-actions
  > .overview__toolbar-group:not(.overview__toolbar-group--actions)
  .overview__transport-btn:not(.is-active) {
  height: 24px;
  border-radius: 4px;
  background: var(--bg-elev);
  border: 1px solid var(--border);
}

.overview__toolbar-row :deep(.pitch-trigger:not(.active)),
.overview__toolbar-row :deep(.deck-move-button__trigger),
.overview__toolbar-row :deep(.grid-adjust-bpm-input) {
  background: var(--vscode-input-bg, var(--bg-elev));
  border: 1px solid var(--vscode-input-border, var(--border));
}

.overview__toolbar-actions
  > .overview__toolbar-group:not(.overview__toolbar-group--actions)
  .overview__transport-btn.is-active {
  height: 24px;
  border-radius: 4px;
}

.overview__toolbar-row :deep(.overview__transport-btn.is-active) {
  background: var(--accent);
  border-color: var(--accent);
  color: #ffffff;
  box-shadow: none;
}

.overview__toolbar-group {
  display: inline-flex;
  align-items: center;
}

.overview__toolbar-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-left: auto;
}

.overview__toolbar-group--actions {
  gap: 6px;
}

.overview__tempo-nudge-control {
  gap: 4px;
}

.overview__tempo-nudge-btn {
  width: 28px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text);
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease,
    color 0.14s ease,
    box-shadow 0.14s ease;
}

.overview__tempo-nudge-btn:focus {
  outline: none;
}

.overview__tempo-nudge-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -1px;
}

.overview__tempo-nudge-btn svg {
  width: 16px;
  height: 14px;
  display: block;
  transform: translateY(2px);
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.overview__tempo-nudge-btn:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--hover);
}

.overview__tempo-nudge-btn.is-active {
  color: var(--shell-active-control-text, #ffffff);
  border-color: var(--shell-active-control-border, var(--accent));
  background: var(--shell-active-control-bg, var(--accent));
  box-shadow:
    0 0 0 1px var(--shell-active-control-outline, transparent),
    inset 0 1px 0 var(--shell-active-control-inset, transparent);
}

.overview__tempo-nudge-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.overview__transport-btn {
  height: 22px;
  min-width: 34px;
  padding: 0 7px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text);
  font-size: 11px;
  font-weight: 600;
  line-height: 20px;
  letter-spacing: 0;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease,
    color 0.14s ease,
    box-shadow 0.14s ease;
}

.overview__transport-btn:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--hover);
}

.overview__transport-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -1px;
}

.overview__transport-btn.is-active {
  color: var(--shell-active-control-text, #ffffff);
  border-color: var(--shell-active-control-border, var(--accent));
  background: var(--shell-active-control-bg, var(--accent));
  box-shadow:
    0 0 0 1px var(--shell-active-control-outline, transparent),
    inset 0 1px 0 var(--shell-active-control-inset, transparent);
}

.overview__tempo-nudge-btn.is-active:focus-visible,
.overview__transport-btn.is-active:focus-visible {
  outline: 2px solid var(--shell-active-control-text, #ffffff);
  outline-offset: -3px;
}

.overview__transport-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
