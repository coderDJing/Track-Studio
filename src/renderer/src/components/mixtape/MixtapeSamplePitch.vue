<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatPitchOffset, MAX_PITCH_SEMITONES, normalizeCamelotKey } from '@shared/keyDisplay'
import { isTrackPitch } from '@shared/mixtapeTrackPitch'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { MixtapeTrack } from '../../composables/mixtape/types'
import BaseSelect from '../BaseSelect.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  clip: MixtapeSampleClip
  track?: MixtapeTrack
  formatKey: (track: MixtapeTrack) => string
  busy: boolean
}>()
const emit = defineEmits<{ change: [clip: MixtapeSampleClip] }>()
const { t } = useI18n()
const host = ref<HTMLElement>()
const inherited = computed(
  () => props.track?.pitchSemitones ?? props.clip.externalSource?.pitchSemitones ?? 0
)
const keyAt = (pitchSemitones: number) =>
  props.track ? props.formatKey({ ...props.track, pitchSemitones }) : ''
const hue = computed(() => {
  const key = normalizeCamelotKey(keyAt(props.clip.pitchSemitones ?? inherited.value))
  return key ? (Number.parseInt(key, 10) * 30 + 210) % 360 : undefined
})
const choices = computed(() => {
  const label = (value: number) => keyAt(value) || (value === 0 ? '±0' : formatPitchOffset(value))
  const options = Array.from({ length: 2 * MAX_PITCH_SEMITONES + 1 }, (_, i) => {
    const value = i - MAX_PITCH_SEMITONES
    return { value, label: label(value) }
  })
  return [{ value: 'inherit', label: label(inherited.value) }, ...options]
})
function setPitch(value: unknown) {
  if (props.busy || value === props.clip.pitchSemitones) return
  const updated = { ...props.clip }
  if (value === 'inherit') delete updated.pitchSemitones
  else if (isTrackPitch(value)) updated.pitchSemitones = value
  else return
  host.value
    ?.closest('.sample-clip')
    ?.querySelector<HTMLElement>('.sample-clip__body')
    ?.focus({ preventScroll: true })
  emit('change', updated)
}
function wheelPitch(event: WheelEvent) {
  if (props.busy || !event.deltaY) return
  const current = props.clip.pitchSemitones ?? inherited.value
  const step = (event.deltaY < 0 ? 1 : -1) * (event.shiftKey ? 12 : 1)
  const next = Math.max(-MAX_PITCH_SEMITONES, Math.min(MAX_PITCH_SEMITONES, current + step))
  setPitch(next)
}
function handlePitchKeydown(event: KeyboardEvent) {
  if (props.busy || event.ctrlKey || event.metaKey || event.altKey) return
  if (
    event.key === '0' ||
    event.key === 'Home' ||
    event.key === 'Backspace' ||
    (!event.shiftKey && !event.repeat && event.code === 'KeyR')
  ) {
    event.preventDefault()
    setPitch('inherit')
  } else if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']' ||
    event.key === 'PageUp' ||
    event.key === 'PageDown'
  ) {
    event.preventDefault()
    const current = props.clip.pitchSemitones ?? inherited.value
    const up = event.code === 'BracketRight' || event.key === ']' || event.key === 'PageUp'
    const mag = event.key === 'PageUp' || event.key === 'PageDown' || event.shiftKey ? 12 : 1
    const next = Math.max(
      -MAX_PITCH_SEMITONES,
      Math.min(MAX_PITCH_SEMITONES, current + (up ? mag : -mag))
    )
    setPitch(next)
  }
}
</script>
<template>
  <span
    ref="host"
    class="sample-pitch"
    :class="{ 'has-key': hue !== undefined, 'is-pinned': clip.pitchSemitones !== undefined }"
    :style="hue !== undefined ? { '--sample-hue': hue } : undefined"
    @pointerdown.stop
    @mousedown.stop
    @keydown.stop="handlePitchKeydown"
    @wheel.stop.prevent="wheelPitch"
    @dblclick.stop.prevent="setPitch('inherit')"
  >
    <BubbleBoxTrigger
      tag="span"
      :title="
        t('mixtape.studio.samplePitchHint', {
          offset: formatPitchOffset(clip.pitchSemitones ?? inherited)
        })
      "
    >
      <BaseSelect
        size="compact"
        width="54px"
        :dropdown-min-width="155"
        :disabled="busy"
        :show-bubble="false"
        :model-value="clip.pitchSemitones ?? 'inherit'"
        :options="choices"
        :aria-label="t('mixtape.studio.samplePitch')"
        @update:model-value="setPitch"
      >
        <template #option="{ option }">
          <span v-if="option.value === 'inherit'"
            >{{ t('mixtape.studio.inheritPitch') }} · {{ formatPitchOffset(inherited) }}</span
          >
          <span v-else
            >{{ formatPitchOffset(Number(option.value)) }} {{ t('mixtape.trackPitch.semitones') }}
            {{ keyAt(Number(option.value)) }}</span
          >
        </template>
      </BaseSelect>
    </BubbleBoxTrigger>
  </span>
</template>
<style scoped>
.sample-pitch {
  display: inline-flex;
  align-items: flex-start;
  height: 12px;
  line-height: 0;
  pointer-events: auto;
}
.sample-pitch :deep(.base-select) {
  height: 12px;
  min-height: 12px;
  padding: 0 12px 0 3px;
  font: 10px/12px var(--font-mono, monospace);
  border: 0;
  background: var(--bg-elev);
  color: var(--text);
}
.sample-pitch.has-key :deep(.base-select) {
  background: hsl(var(--sample-hue) 60% 71%);
  color: #141719;
}
.sample-pitch.is-pinned :deep(.base-select) {
  box-shadow: inset 0 -2px var(--studio-amber);
}
.sample-pitch :deep(.base-select__arrow) {
  right: 1px;
  width: 11px;
  height: 11px;
}
.sample-pitch :deep(.base-select__value) {
  line-height: 12px;
}
</style>
