<script setup lang="ts">
import { computed, onMounted, ref, toRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { pickBestHarmonicPitchChoice, pitchModes, pitchPresets } from '@shared/mixtapeTrackPitch'
import { formatPitchOffset, MAX_PITCH_SEMITONES } from '@shared/keyDisplay'
import type { useMixtapeTrackPitch } from '@renderer/composables/mixtape/useMixtapeTrackPitch'
import { useAnchoredPopover } from '@renderer/composables/useAnchoredPopover'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  anchor: HTMLElement
  tool: ReturnType<typeof useMixtapeTrackPitch>
}>()
const emit = defineEmits<{ close: [] }>()
const { tool } = props
const { t } = useI18n()
const shift = computed(() => tool.track.value?.pitchSemitones ?? 0)
const mode = tool.mode
const bestMatch = computed(() =>
  mode.value === 'vinyl' ? null : pickBestHarmonicPitchChoice(tool.choices.value, shift.value)
)
function handlePopoverKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    closeFromKeyboard()
    return
  }
  if (tool.busy.value) return
  if (
    event.altKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    event.preventDefault()
    const idx = pitchModes.indexOf(mode.value)
    const dir = event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    const next = pitchModes[(idx + dir + pitchModes.length) % pitchModes.length]
    if (next && next !== mode.value) void tool.setMode(next)
    return
  }
  if (
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    !event.repeat &&
    /^[1-3]$/.test(event.key)
  ) {
    const nextMode = pitchModes[Number(event.key) - 1]
    if (nextMode && nextMode !== mode.value) {
      event.preventDefault()
      void tool.setMode(nextMode)
    }
    return
  }
  if (mode.value === 'vinyl') return
  if (
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    (event.key === 'PageUp' || event.key === 'PageDown')
  ) {
    const dir = event.key === 'PageUp' ? 12 : -12
    const next = Math.max(-MAX_PITCH_SEMITONES, Math.min(MAX_PITCH_SEMITONES, shift.value + dir))
    if (next !== shift.value) {
      event.preventDefault()
      void tool.change(next)
    }
    return
  }
  const step = event.shiftKey ? 2 : 1
  if (
    (event.key === 'ArrowUp' ||
      event.key === 'ArrowRight' ||
      (!event.shiftKey && (event.code === 'BracketRight' || event.key === ']'))) &&
    shift.value < MAX_PITCH_SEMITONES
  ) {
    event.preventDefault()
    void tool.change(Math.min(MAX_PITCH_SEMITONES, shift.value + step))
  } else if (
    (event.key === 'ArrowDown' ||
      event.key === 'ArrowLeft' ||
      (!event.shiftKey && (event.code === 'BracketLeft' || event.key === '['))) &&
    shift.value > -MAX_PITCH_SEMITONES
  ) {
    event.preventDefault()
    void tool.change(Math.max(-MAX_PITCH_SEMITONES, shift.value - step))
  } else if (
    (event.key === '0' ||
      event.key === 'Home' ||
      (!event.metaKey && !event.ctrlKey && !event.altKey && event.code === 'KeyR')) &&
    shift.value !== 0
  ) {
    event.preventDefault()
    void tool.change(0)
  } else if (
    (event.key === 'm' || event.key === 'M') &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    bestMatch.value
  ) {
    event.preventDefault()
    void tool.change(bestMatch.value.shift)
  } else if (
    (event.key === 'f' || event.key === 'F') &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    mode.value === 'repitch'
  ) {
    event.preventDefault()
    void tool.configure({ formants: !profile.value.formants })
  } else if (
    event.code === 'KeyP' &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.repeat &&
    mode.value === 'repitch'
  ) {
    event.preventDefault()
    const idx = pitchPresets.indexOf(profile.value.preset)
    const next = pitchPresets[(idx + 1) % pitchPresets.length]
    if (next) void tool.configure({ preset: next, formants: next === 'vocals' })
  }
}
const profile = computed(() => tool.settings.value.pitchProfile)
const open = ref(false)
const panel = useTemplateRef<HTMLElement>('panel')
const panelStyle = useAnchoredPopover(open, toRef(props, 'anchor'), panel, {
  width: 290,
  maxHeight: () => 305
})

onMounted(() => {
  panel.value?.showPopover()
  open.value = true
})
watch(open, (visible) => {
  if (!visible) emit('close')
})
watch(
  () => panelStyle.value.visibility,
  (visibility) => {
    if (visibility === 'visible') panel.value?.focus({ preventScroll: true })
  },
  { flush: 'post' }
)
function describeChoice(choice: (typeof tool.choices.value)[number]) {
  return [
    choice.shift === 0
      ? t('mixtape.studio.pitchOriginal')
      : formatPitchOffset(choice.shift) + ' ' + t('mixtape.trackPitch.semitones'),
    choice.key,
    ...choice.matches.map((match, i) =>
      match ? tool.neighbors.value[i].title + ' · ' + t('mixtape.harmonicOrder.' + match) : ''
    )
  ]
    .filter(Boolean)
    .join(' · ')
}
function closeFromKeyboard() {
  open.value = false
  props.anchor.focus({ preventScroll: true })
}
function nudgePitchWheel(event: WheelEvent) {
  if (mode.value === 'vinyl' || tool.busy.value) return
  const step = event.deltaY < 0 ? 1 : -1
  const next = Math.max(-MAX_PITCH_SEMITONES, Math.min(MAX_PITCH_SEMITONES, shift.value + step))
  if (next === shift.value) return
  void tool.change(next)
}
function wheelPitchMode(event: WheelEvent) {
  if (tool.busy.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = pitchModes.indexOf(mode.value)
  const next = pitchModes[Math.max(0, Math.min(pitchModes.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next !== mode.value) void tool.setMode(next)
}
function wheelPitchPreset(event: WheelEvent) {
  if (mode.value !== 'repitch' || tool.busy.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = pitchPresets.indexOf(profile.value.preset)
  const next =
    pitchPresets[Math.max(0, Math.min(pitchPresets.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next !== profile.value.preset) {
    void tool.configure({ preset: next, formants: next === 'vocals' })
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="tool.track.value"
      ref="panel"
      popover="auto"
      class="studio-track-pitch-popover"
      :style="panelStyle"
      role="dialog"
      tabindex="-1"
      :aria-label="t('mixtape.trackPitch.title')"
      @toggle="!panel?.matches(':popover-open') && (open = false)"
      @keydown.stop="handlePopoverKeydown"
    >
      <div
        class="pitch-tabs"
        role="group"
        :aria-label="t('mixtape.studio.pitchMode')"
        @wheel.prevent="wheelPitchMode"
      >
        <BubbleBoxTrigger
          v-for="item in pitchModes"
          :key="item"
          tag="button"
          type="button"
          :title="t('mixtape.studio.pitchHint_' + item)"
          :data-pitch-mode="item"
          :aria-pressed="item === mode"
          :aria-disabled="tool.busy.value"
          @click="tool.setMode(item)"
        >
          {{ t('mixtape.studio.pitch_' + item) }}
        </BubbleBoxTrigger>
      </div>
      <div class="pitch-material" :inert="mode !== 'repitch'">
        <span>{{ t('mixtape.studio.pitchPreset') }}</span>
        <div
          class="pitch-tabs"
          role="group"
          :aria-label="t('mixtape.studio.pitchPreset')"
          @wheel.prevent="wheelPitchPreset"
        >
          <BubbleBoxTrigger
            v-for="item in pitchPresets"
            :key="item"
            tag="button"
            type="button"
            :title="t('mixtape.studio.pitchTip_' + item)"
            :data-pitch-preset="item"
            :aria-pressed="mode === 'repitch' && item === profile.preset"
            :aria-disabled="tool.busy.value"
            @click="tool.configure({ preset: item, formants: item === 'vocals' })"
          >
            {{ t('mixtape.studio.pitch_' + item) }}
          </BubbleBoxTrigger>
        </div>
        <BubbleBoxTrigger
          tag="label"
          class="formant-toggle"
          :title="t('mixtape.studio.pitchFormantsHint')"
          shortcut="F"
        >
          <input
            type="checkbox"
            data-pitch-formants
            :checked="mode === 'repitch' && profile.formants"
            :disabled="tool.busy.value"
            @change="tool.configure({ formants: !profile.formants })"
          />
          {{ t('mixtape.studio.pitchFormants') }}
        </BubbleBoxTrigger>
      </div>
      <div class="pitch-controls" :inert="mode === 'vinyl'" @wheel.prevent="nudgePitchWheel">
        <span
          class="pitch-title"
          @dblclick="mode !== 'vinyl' && !tool.busy.value && shift !== 0 && tool.change(0)"
        >
          <strong>{{ t('mixtape.trackPitch.title') }}</strong>
          <small>{{ t('mixtape.trackPitch.semitones') }}</small>
        </span>
        <BubbleBoxTrigger
          tag="button"
          type="button"
          :title="t('mixtape.trackPitch.down')"
          shortcut="↓"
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
          shortcut="0"
          :aria-label="t('mixtape.trackPitch.reset')"
          :aria-disabled="tool.busy.value || shift === 0"
          @click="tool.change(0)"
          >{{ formatPitchOffset(shift) }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          type="button"
          :title="t('mixtape.trackPitch.up')"
          shortcut="↑"
          :aria-label="t('mixtape.trackPitch.up')"
          :aria-disabled="tool.busy.value || shift >= MAX_PITCH_SEMITONES"
          @click="tool.change(shift + 1)"
          >+</BubbleBoxTrigger
        >
      </div>
      <BubbleBoxTrigger
        v-if="bestMatch"
        tag="button"
        type="button"
        class="pitch-automatch"
        data-pitch-automatch
        :disabled="tool.busy.value"
        :title="t('mixtape.studio.pitchAutoMatchHint')"
        shortcut="M"
        @click="tool.change(bestMatch.shift)"
      >
        {{ t('mixtape.studio.pitchAutoMatch') }} · {{ formatPitchOffset(bestMatch.shift) }}
        <strong v-if="bestMatch.key">{{ bestMatch.key }}</strong>
      </BubbleBoxTrigger>
      <div
        class="pitch-harmony"
        :inert="mode === 'vinyl'"
        role="group"
        :aria-label="t('mixtape.studio.pitchCompare')"
        @wheel.prevent="nudgePitchWheel"
      >
        <div class="pitch-labels">
          <strong>{{ tool.keyOf(tool.track.value) || '—' }}</strong>
          <BubbleBoxTrigger
            v-for="neighbor in tool.neighbors.value"
            :key="neighbor.step"
            tag="span"
            :title="
              [
                neighbor.title,
                neighbor.key,
                neighbor.compatible === null
                  ? ''
                  : t('mixtape.harmonicOrder.' + (neighbor.compatible ? 'compatible' : 'distant'))
              ]
                .filter(Boolean)
                .join(' · ')
            "
          >
            {{ t(neighbor.step < 0 ? 'mixtape.trackPitch.previous' : 'mixtape.trackPitch.next') }}
            {{ neighbor.key || '—' }}
          </BubbleBoxTrigger>
        </div>
        <BubbleBoxTrigger
          v-for="choice in tool.choices.value"
          :key="choice.shift"
          tag="button"
          type="button"
          :data-pitch-shift="choice.shift"
          :title="describeChoice(choice)"
          :aria-label="describeChoice(choice)"
          :aria-pressed="choice.shift === shift"
          :aria-disabled="tool.busy.value"
          @click="tool.change(choice.shift)"
        >
          <span>{{ formatPitchOffset(choice.shift) }}</span>
          <strong>{{ choice.key || '—' }}</strong>
          <span v-for="(match, index) in choice.matches" :key="index" :class="match || ''">
            {{ !match ? '—' : match === 'distant' ? '×' : match === 'same' ? '✓✓' : '✓' }}
          </span>
        </BubbleBoxTrigger>
      </div>
      <p class="pitch-hint">{{ t('mixtape.studio.pitchHint_' + mode) }}</p>
      <p v-if="mode === 'vinyl' && shift">
        {{ formatPitchOffset(shift) }} · {{ t('mixtape.studio.pitchLegacy') }}
      </p>
    </div>
  </Teleport>
</template>

<style scoped>
.studio-track-pitch-popover {
  position: fixed;
  inset: auto;
  margin: 0;
  box-sizing: border-box;
  overflow: auto;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg-elev);
  box-shadow: 0 4px 18px var(--mixtape-menu-shadow);
  color: var(--text);
  font: inherit;
  font-size: 12px;
}
.studio-track-pitch-popover p {
  margin: 7px 0 0;
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.45;
}
.studio-track-pitch-popover [inert] {
  opacity: 0.48;
}
.pitch-hint {
  min-height: 2lh;
}
.pitch-tabs {
  display: flex;
  align-items: stretch;
  gap: 2px;
  padding: 2px;
  border-radius: 4px;
  background: var(--bg);
  border: 1px solid var(--border);
}
.pitch-tabs button {
  flex: 1 1 0;
  min-width: 0;
  white-space: nowrap;
  font: inherit;
  font-size: 11px;
  padding: 4px 2px;
  background: transparent;
  color: var(--text-secondary);
  border: 1px solid transparent;
  border-radius: 3px;
  cursor: pointer;
}
.pitch-tabs button:hover {
  background: var(--hover);
  color: var(--text);
}
.pitch-tabs button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
  color: var(--text);
  border-color: color-mix(in srgb, var(--accent) 65%, var(--border));
}
.pitch-tabs button:focus-visible {
  outline: 1px solid var(--accent);
}
.pitch-material {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  font-size: 11px;
  gap: 6px 9px;
  margin: 9px 0 0;
}
.formant-toggle {
  grid-column: 1/-1;
  display: flex;
  gap: 5px;
  align-items: center;
  cursor: pointer;
}
.formant-toggle input {
  margin: 0;
  accent-color: var(--accent);
}
.pitch-controls {
  border-top: 1px solid var(--border);
  padding-top: 6px;
  margin-top: 8px;
}
.pitch-controls {
  display: flex;
  align-items: center;
  gap: 3px;
}
.pitch-title {
  display: flex;
  align-items: baseline;
  gap: 5px;
  flex: 1;
}
.pitch-title small {
  color: var(--text-secondary);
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
.pitch-harmony {
  margin-top: 4px;
  display: grid;
  gap: 2px;
  grid-template-columns: 66px repeat(5, minmax(0, 1fr));
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.pitch-labels,
.pitch-harmony button {
  display: grid;
  grid-auto-rows: 15px;
  align-items: center;
  line-height: 15px;
  padding: 2px 0;
  color: var(--text-secondary);
  border: 1px solid transparent;
}
.pitch-labels strong {
  grid-row: span 2;
  font-size: 13px;
}
.pitch-labels span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.pitch-harmony button {
  background: var(--bg);
  border-radius: 3px;
  font: inherit;
  cursor: pointer;
}
.pitch-harmony button:hover {
  background: var(--hover);
}
.pitch-harmony button:focus-visible {
  outline: 1px solid var(--accent);
}
.pitch-harmony button[aria-pressed='true'] {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-elev));
}
.pitch-harmony strong {
  color: var(--text);
  font-weight: 600;
}
.pitch-harmony .same,
.pitch-harmony .compatible {
  color: var(--accent);
  font-weight: bold;
}
.pitch-harmony .distant {
  color: var(--text-weak);
}
.pitch-automatch {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  height: 24px;
  padding: 0 8px;
  border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border));
  border-radius: 4px;
  background: color-mix(in srgb, var(--accent) 12%, var(--bg));
  color: var(--text);
  font-size: 11px;
  cursor: pointer;
}
.pitch-automatch:hover:enabled {
  background: color-mix(in srgb, var(--accent) 20%, var(--bg));
}
</style>
