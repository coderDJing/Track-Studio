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
const anchor = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)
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
function escape(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    close(true)
  }
}
function blur() {
  close()
}
function startHold(event: PointerEvent) {
  if (event.button !== 0) return
  const button = event.currentTarget as HTMLElement
  button.setPointerCapture(event.pointerId)
  state.value.hold(true)
}
function holdKey(event: KeyboardEvent) {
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
      <strong v-if="state.resultLabel.value">{{ state.resultLabel.value }}</strong>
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
      :class="{ 'pitch-panel--editor': props.editHeader }"
      role="dialog"
      tabindex="-1"
      :aria-label="t('horizontalBrowse.pitch')"
      :style="position"
      @keydown.stop
      @keyup.stop
      @pointerdown.stop
      @click.stop
    >
      <header>
        <strong>{{ t('horizontalBrowse.pitch') }}</strong
        ><span>{{
          t('horizontalBrowse.pitchKeys', {
            from: state.sourceLabel.value || '—',
            to: state.resultLabel.value || '—'
          })
        }}</span>
      </header>
      <div v-if="!props.editHeader" class="step">
        <bubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :title="t('horizontalBrowse.pitchDown')"
          :aria-label="t('horizontalBrowse.pitchDown')"
          :disabled="state.amount.value <= -MAX_PITCH_SEMITONES"
          @click="state.setAmount(state.amount.value - 1)"
          >−</bubbleBoxTrigger
        >
        <strong aria-live="polite">{{
          t('horizontalBrowse.pitchAmount', { n: formatPitchOffset(state.amount.value) })
        }}</strong>
        <bubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :title="t('horizontalBrowse.pitchUp')"
          :aria-label="t('horizontalBrowse.pitchUp')"
          :disabled="state.amount.value >= MAX_PITCH_SEMITONES"
          @click="state.setAmount(state.amount.value + 1)"
          >+</bubbleBoxTrigger
        >
      </div>
      <footer>
        <button
          type="button"
          :disabled="!state.amount.value"
          :aria-pressed="state.held.value"
          @pointerdown.prevent="startHold"
          @pointerup="state.hold(false)"
          @pointercancel="state.hold(false)"
          @lostpointercapture="state.hold(false)"
          @blur="state.hold(false)"
          @keydown="holdKey"
          @keyup="holdKey"
        >
          {{ t('horizontalBrowse.pitchOriginal') }}
        </button>
        <button type="button" :disabled="!state.amount.value" @click="state.setAmount(0)">
          {{ t('horizontalBrowse.pitchReset') }}
        </button>
      </footer>
      <div v-if="state.editing.value" class="save-note">
        <span>{{ t('audioEdit.pitchWriteHint') }}</span>
        <button type="button" :disabled="!state.canSave.value" @click="openSave">
          {{ t('audioEdit.save') }}…
        </button>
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
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.pitch-trigger:disabled,
.pitch-panel button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.pitch-panel {
  position: fixed;
  z-index: var(--z-dropdown, 4000);
  width: 230px;
  max-width: calc(100vw - 12px);
  padding: 12px;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-elev);
  color: var(--text);
  box-shadow: 0 4px 16px var(--shadow, #0003);
  font-size: 12px;
  outline: none;
}
.pitch-panel header,
.pitch-panel footer,
.save-note {
  display: flex;
  gap: 6px;
  align-items: center;
}
.pitch-panel header,
.save-note {
  justify-content: space-between;
}
.pitch-panel header span,
.save-note span {
  color: var(--text-weak);
}
.pitch-panel--editor header {
  margin-bottom: 10px;
}
.step {
  display: grid;
  grid-template-columns: 32px 1fr 32px;
  margin: 10px 0;
  align-items: center;
  text-align: center;
}
.pitch-panel button {
  height: 25px;
  padding: 0 7px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
.step button {
  width: 32px;
  font-size: 16px;
}
.pitch-panel button[aria-pressed='true'] {
  border-color: var(--accent);
  color: var(--accent);
}
.save-note {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--border);
  font-size: 11px;
}
</style>
