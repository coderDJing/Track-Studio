<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import HorizontalBrowseEditPitchStepper from './HorizontalBrowseEditPitchStepper.vue'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import { horizontalBrowsePitchKey } from '@renderer/composables/horizontalBrowse/useHorizontalBrowsePitch'
import { formatPitchOffset, MAX_PITCH_SEMITONES } from '@shared/keyDisplay'
import { t } from '@renderer/utils/translate'
import type { HorizontalBrowseDeckKey } from '@shared/horizontalBrowseTransport'

const props = defineProps<{ deck: HorizontalBrowseDeckKey; editHeader?: boolean }>()
const controls = inject(horizontalBrowsePitchKey)!
const state = computed(() => controls[props.deck])
const showResultLabel = computed(
  () =>
    !!state.value.resultLabel.value &&
    (state.value.amount.value !== 0 ||
      state.value.resultLabel.value !== state.value.sourceLabel.value)
)
const isShifted = computed(() => state.value.amount.value !== 0)
const keyCaption = computed(() => {
  if (state.value.held.value) return t('horizontalBrowse.pitchAuditioning')
  return t(
    showResultLabel.value ? 'horizontalBrowse.pitchPlayingKey' : 'horizontalBrowse.pitchSourceKey'
  )
})
const pitchAmountLabel = computed(() => {
  const amount = state.value.amount.value
  const key = Math.abs(amount) === 1 ? 'pitchAmountSingle' : 'pitchAmount'
  return t(`horizontalBrowse.${key}`, { n: formatPitchOffset(amount) })
})
const scaleSteps = MAX_PITCH_SEMITONES * 2 + 1
const anchor = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const amountRange = ref<HTMLInputElement | null>(null)
const open = ref(false)
const panelId = useId()
const position = ref({ left: '0px', top: '0px' })

function place() {
  if (!anchor.value || !panel.value) return
  const b = anchor.value.getBoundingClientRect()
  const { width, height } = panel.value.getBoundingClientRect()
  const up = b.top - height - 7
  const below = b.bottom + 7
  const preferUp = props.deck === 'bottom'
  const top = (preferUp && up >= 5) || (below + height > innerHeight && up >= 5) ? up : below
  position.value = {
    left: Math.max(5, Math.min(b.right - width, innerWidth - width - 5)) + 'px',
    top: Math.max(5, Math.min(top, innerHeight - height - 5)) + 'px'
  }
}
function close(focus = false) {
  state.value.hold(false)
  open.value = false
  if (focus) anchor.value?.querySelector<HTMLElement>('[aria-haspopup="dialog"]')?.focus()
}
function toggle() {
  if (open.value) close()
  else open.value = true
}
function openSave() {
  close()
  state.value.save()
}
function outside(event: PointerEvent) {
  if (!anchor.value?.contains(event.target as Node) && !panel.value?.contains(event.target as Node))
    close()
}
function changeRange(event: Event) {
  state.value.setAmount((event.currentTarget as HTMLInputElement).valueAsNumber)
}
function reset() {
  state.value.setAmount(0)
  const focusTarget = amountRange.value ?? panel.value
  focusTarget?.focus({ preventScroll: true })
}
function stepAmount(delta: number) {
  if (state.value.disabled.value || delta === 0) return
  const next = Math.max(
    -MAX_PITCH_SEMITONES,
    Math.min(MAX_PITCH_SEMITONES, state.value.amount.value + delta)
  )
  if (next !== state.value.amount.value) {
    state.value.setAmount(next)
  }
}
async function handleStepButton(delta: -1 | 1, event: Event) {
  const button =
    typeof HTMLButtonElement !== 'undefined' && event.currentTarget instanceof HTMLButtonElement
      ? event.currentTarget
      : null
  const wasFocused =
    typeof document !== 'undefined' && button !== null && document.activeElement === button
  stepAmount(delta)
  if (!wasFocused) return
  await nextTick()
  if (
    button.disabled &&
    open.value &&
    (document.activeElement === document.body || document.activeElement === null)
  ) {
    ;(amountRange.value ?? panel.value)?.focus({ preventScroll: true })
  }
}
function handlePanelKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
  if (state.value.disabled.value) return
  if (event.key === '0' || event.code === 'Digit0' || event.code === 'Numpad0') {
    event.preventDefault()
    if (state.value.amount.value !== 0) reset()
    return
  }
  if (event.target === amountRange.value) return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
    event.preventDefault()
    stepAmount(-1)
  } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
    event.preventDefault()
    stepAmount(1)
  }
}
function handleRangeWheel(event: WheelEvent) {
  if (state.value.disabled.value || event.deltaY === 0) return
  stepAmount(event.deltaY < 0 ? 1 : -1)
}
function escape(event: KeyboardEvent) {
  if (
    event.key === 'Escape' &&
    !event.defaultPrevented &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    !event.repeat
  ) {
    event.preventDefault()
    event.stopImmediatePropagation()
    close(true)
  }
}
function blur() {
  close()
}
function startHold(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return
  const button = event.currentTarget as HTMLElement
  try {
    button.setPointerCapture(event.pointerId)
  } catch {}
  state.value.hold(true)
}
function holdKey(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.type === 'keydown' && event.repeat) return
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault()
    state.value.hold(event.type === 'keydown')
  }
}
watch(open, async (visible, _, onCleanup) => {
  if (!visible) return
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('keydown', escape, true)
  window.addEventListener('blur', blur)
  window.addEventListener('resize', place)
  window.addEventListener('scroll', place, true)
  onCleanup(() => {
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('keydown', escape, true)
    window.removeEventListener('blur', blur)
    window.removeEventListener('resize', place)
    window.removeEventListener('scroll', place, true)
  })
  await nextTick()
  place()
  panel.value?.focus({ preventScroll: true })
})
watch(panel, (element, _, onCleanup) => {
  if (!element) return
  const resize = new ResizeObserver(place)
  resize.observe(element)
  onCleanup(() => resize.disconnect())
})
watch(
  () => [state.value.file.value, state.value.disabled.value, state.value.editing.value],
  () => close()
)
onBeforeUnmount(() => state.value.hold(false))
</script>

<template>
  <span ref="anchor" class="pitch-anchor">
    <HorizontalBrowseEditPitchStepper
      v-if="props.editHeader"
      :result-key="state.resultLabel.value"
      :amount="state.amount.value"
      :held="state.held.value"
      :disabled="state.disabled.value"
      :expanded="open"
      :panel-id="panelId"
      @step="state.setAmount(state.amount.value + $event)"
      @toggle="toggle"
    />
    <bubbleBoxTrigger
      v-else
      tag="button"
      wrapper-tag="span"
      type="button"
      class="pitch-trigger"
      :class="{ active: state.amount.value !== 0 && !state.held.value }"
      :disabled="state.disabled.value"
      :title="open ? '' : t('horizontalBrowse.pitchHint')"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :aria-controls="open ? panelId : undefined"
      @click.stop="toggle"
    >
      <span>{{ t('horizontalBrowse.pitch') }}</span>
      <strong v-if="showResultLabel">{{ state.resultLabel.value }}</strong>
      <small v-if="state.amount.value">{{
        formatPitchOffset(state.held.value ? 0 : state.amount.value)
      }}</small>
      <i aria-hidden="true" />
    </bubbleBoxTrigger>
  </span>
  <Teleport to="body">
    <div
      v-if="open"
      :id="panelId"
      ref="panel"
      class="pitch-panel"
      data-native-space-activation
      data-horizontal-browse-popover
      role="dialog"
      tabindex="-1"
      :aria-label="t('horizontalBrowse.pitch')"
      :style="position"
      @keydown.stop="handlePanelKeydown"
      @keyup.stop
      @pointerdown.stop
      @click.stop
    >
      <header class="pitch-heading">
        <strong>{{ t('horizontalBrowse.pitch') }}</strong>
        <span v-if="showResultLabel && state.sourceLabel.value && !state.held.value">
          {{ t('horizontalBrowse.pitchSourceKey') }} {{ state.sourceLabel.value }}
        </span>
      </header>
      <div class="pitch-body">
        <div class="pitch-readout">
          <div class="pitch-key" aria-live="polite" aria-atomic="true">
            <span class="pitch-key-caption">{{ keyCaption }}</span>
            <strong
              class="pitch-key-value"
              :class="{ shifted: showResultLabel && !state.held.value }"
            >
              {{ state.resultLabel.value || '—' }}
            </strong>
          </div>
          <div class="pitch-step" :class="{ 'pitch-step--readonly': props.editHeader }">
            <bubbleBoxTrigger
              v-if="!props.editHeader"
              tag="button"
              wrapper-tag="span"
              type="button"
              class="pitch-step-button"
              :title="t('horizontalBrowse.pitchDown')"
              :aria-label="t('horizontalBrowse.pitchDown')"
              :disabled="state.amount.value <= -MAX_PITCH_SEMITONES"
              @click="handleStepButton(-1, $event)"
            >
              <span class="pitch-step-mark" aria-hidden="true" />
            </bubbleBoxTrigger>
            <output class="pitch-amount"
              ><span>{{ pitchAmountLabel }}</span></output
            >
            <bubbleBoxTrigger
              v-if="!props.editHeader"
              tag="button"
              wrapper-tag="span"
              type="button"
              class="pitch-step-button"
              :title="t('horizontalBrowse.pitchUp')"
              :aria-label="t('horizontalBrowse.pitchUp')"
              :disabled="state.amount.value >= MAX_PITCH_SEMITONES"
              @click="handleStepButton(1, $event)"
            >
              <span class="pitch-step-mark pitch-step-mark--plus" aria-hidden="true" />
            </bubbleBoxTrigger>
          </div>
        </div>
        <div v-if="!props.editHeader" class="pitch-scale">
          <div class="pitch-ticks" aria-hidden="true">
            <span
              v-for="tick in scaleSteps"
              :key="tick"
              :class="{ 'pitch-tick-major': (tick - 1) % 6 === 0 }"
            />
          </div>
          <input
            ref="amountRange"
            class="pitch-range"
            type="range"
            :min="-MAX_PITCH_SEMITONES"
            :max="MAX_PITCH_SEMITONES"
            step="1"
            :value="state.amount.value.toString()"
            :aria-label="t('horizontalBrowse.pitchRange')"
            :aria-valuetext="pitchAmountLabel"
            @input="changeRange"
            @dblclick.prevent="reset"
            @wheel.prevent.stop="handleRangeWheel"
          />
          <div class="pitch-scale-labels" aria-hidden="true">
            <span>{{ formatPitchOffset(-MAX_PITCH_SEMITONES) }}</span>
            <span>0</span>
            <span>{{ formatPitchOffset(MAX_PITCH_SEMITONES) }}</span>
          </div>
        </div>
      </div>
      <footer v-if="isShifted" class="pitch-actions">
        <button
          type="button"
          class="pitch-hold"
          :aria-pressed="state.held.value"
          @pointerdown.prevent="startHold"
          @pointerup="state.hold(false)"
          @pointercancel="state.hold(false)"
          @lostpointercapture="state.hold(false)"
          @blur="state.hold(false)"
          @keydown="holdKey"
          @keyup="holdKey"
        >
          {{
            t(state.held.value ? 'horizontalBrowse.pitchRelease' : 'horizontalBrowse.pitchOriginal')
          }}
        </button>
        <button type="button" @click="reset">
          {{ t('horizontalBrowse.pitchReset') }}
        </button>
      </footer>
      <div v-if="state.editing.value" class="save-note">
        <span>{{ t('audioEdit.pitchWriteHint') }}</span>
        <bubbleBoxTrigger
          tag="span"
          wrapper-tag="span"
          :title="!state.canSave.value ? state.saveDisabledHint.value : ''"
        >
          <button type="button" :disabled="!state.canSave.value" @click="openSave">
            {{ t('audioEdit.save') }}
          </button>
        </bubbleBoxTrigger>
      </div>
    </div>
  </Teleport>
</template>

<style scoped lang="scss">
.pitch-anchor {
  display: inline-flex;
  flex: none;
}
.pitch-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 104px;
  padding: 0 7px;
  height: 22px;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 3px;
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}
.pitch-trigger strong {
  font-size: 13px;
}
.pitch-trigger small {
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.pitch-trigger i {
  width: 5px;
  height: 5px;
  border: solid currentColor;
  border-width: 0 1px 1px 0;
  transform: translateY(-1px) rotate(45deg);
}
.pitch-trigger.active {
  color: var(--shell-active-control-text, white);
  background: var(--shell-active-control-bg, var(--accent));
  border-color: var(--shell-active-control-border, var(--accent));
}
.pitch-trigger:hover:not(:disabled),
.pitch-panel button:hover:not(:disabled) {
  border-color: var(--accent);
}
.pitch-trigger:focus-visible,
.pitch-panel button:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
.pitch-trigger.active:focus-visible {
  outline: 2px solid var(--shell-active-control-text, #ffffff);
  outline-offset: -3px;
}
.pitch-trigger:disabled,
.pitch-panel button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.pitch-panel {
  --pitch-inset: 14px;
  --pitch-readout-height: 34px;
  --pitch-thumb-width: 8px;
  --pitch-accent: color-mix(in srgb, var(--accent) 70%, var(--text));
  position: fixed;
  z-index: var(--z-popover);
  width: 284px;
  max-width: calc(100vw - 12px);
  box-sizing: border-box;
  border: 1px solid var(--border-strong, var(--border));
  border-radius: 6px;
  background: var(--bg-elev);
  color: var(--text);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
  font-size: 12px;
  outline: none;
}
.pitch-heading,
.pitch-actions,
.save-note {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  padding-inline: var(--pitch-inset);
}
.pitch-heading {
  min-height: 35px;
  border-bottom: 1px solid var(--border);
}
.pitch-heading span,
.pitch-key-caption,
.pitch-scale-labels,
.save-note span {
  color: var(--text-weak);
}
.pitch-heading span,
.pitch-key-caption {
  font-size: 11px;
}
.pitch-body {
  padding: 12px var(--pitch-inset);
}
.pitch-readout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: auto var(--pitch-readout-height);
  column-gap: 8px;
  row-gap: 3px;
  align-items: center;
}
.pitch-key {
  grid-column: 1;
  grid-row: 1 / span 2;
  display: grid;
  grid-template-rows: subgrid;
  align-items: center;
}
.pitch-key-value {
  font-size: 30px;
  font-weight: 650;
  line-height: 1;
  text-box-trim: trim-both;
  text-box-edge: cap alphabetic;
  letter-spacing: -0.035em;
}
.pitch-key-value.shifted,
.pitch-hold[aria-pressed='true'] {
  color: var(--pitch-accent);
}
.pitch-step {
  grid-column: 2;
  grid-row: 2;
  display: grid;
  grid-template-columns: 32px minmax(88px, auto) 32px;
  align-items: stretch;
  height: 100%;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg);
}
.pitch-step--readonly {
  grid-template-columns: minmax(88px, auto);
}
.pitch-panel button {
  color: var(--text);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
.pitch-panel .pitch-step-button,
.pitch-amount {
  display: grid;
  place-items: center;
  margin: 0;
}
.pitch-panel .pitch-step-button {
  width: 100%;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
}
.pitch-step-mark {
  display: grid;
  place-items: center;
  width: 12px;
  height: 12px;
}
.pitch-step-mark::before,
.pitch-step-mark--plus::after {
  content: '';
  grid-area: 1 / 1;
  width: 10px;
  height: 2px;
  border-radius: 1px;
  background: currentColor;
}
.pitch-step-mark--plus::after {
  width: 2px;
  height: 10px;
}
.pitch-amount {
  border-inline: 1px solid var(--border);
  padding-inline: 4px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.pitch-amount span {
  line-height: 1;
  text-box-trim: trim-both;
  text-box-edge: cap alphabetic;
}
.pitch-step--readonly .pitch-amount {
  border: 0;
}
.pitch-scale {
  position: relative;
  margin-top: 9px;
}
.pitch-ticks {
  position: absolute;
  inset-inline: calc(var(--pitch-thumb-width) / 2);
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  pointer-events: none;
}
.pitch-ticks span {
  width: 1px;
  height: 5px;
  background: var(--border);
}
.pitch-ticks .pitch-tick-major {
  height: 10px;
  background: var(--text-weak);
}
.pitch-range {
  position: relative;
  display: block;
  appearance: none;
  box-sizing: border-box;
  width: 100%;
  height: 24px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  cursor: ew-resize;
}
.pitch-range::-webkit-slider-thumb {
  appearance: none;
  width: var(--pitch-thumb-width);
  height: 16px;
  border: 1px solid var(--bg-elev);
  border-radius: 3px;
  background: var(--pitch-accent);
}
.pitch-scale-labels {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.pitch-scale-labels span:last-child {
  justify-self: end;
}
.pitch-actions,
.save-note {
  min-height: 36px;
  border-top: 1px solid var(--border);
}
.pitch-actions {
  padding-inline: calc(var(--pitch-inset) - 5px);
}
.pitch-actions button,
.save-note button {
  min-height: 25px;
  padding-inline: 5px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
}
.pitch-panel button:hover:not(:disabled) {
  background: var(--hover);
}
.pitch-hold {
  touch-action: none;
  user-select: none;
}
.pitch-range:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.save-note {
  padding-block: 6px;
  font-size: 11px;
}
.save-note button {
  border-color: var(--border);
}
</style>
