<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatPlayerTime } from '@shared/playerTime'
import type { useStudioInputRecorder } from '../../composables/mixtape/useStudioInputRecorder'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{ input: ReturnType<typeof useStudioInputRecorder>; disabled: boolean }>()
const { t } = useI18n()
const {
  phase,
  active,
  device,
  devices,
  refreshDevices,
  noise,
  gainDb,
  duckDb,
  elapsed,
  count,
  peak,
  start,
  stop,
  save,
  discard
} = props.input
const level = computed(() => Math.min(100, Math.max(0, 100 + 40 * Math.log10(peak.value))))
const clipped = ref(false)
watch(peak, (val) => {
  if (val >= 1) clipped.value = true
})
watch(phase, (next) => {
  if (next === 'opening' || next === 'count' || next === 'idle') clipped.value = false
})
const label = computed(() =>
  t(
    'mixtape.studio.' +
      {
        idle: 'takeStart',
        opening: 'takeCancel',
        count: 'takeCancel',
        recording: 'takeEnd',
        saving: 'takeSave',
        failed: 'takeRetry'
      }[phase.value]
  )
)
function toggle() {
  if (phase.value === 'failed') void save()
  else if (!active.value) void start()
  else stop()
}
function wheelGain(event: WheelEvent) {
  if (phase.value === 'saving' || phase.value === 'failed' || !event.deltaY) return
  const step = event.shiftKey ? 1 : 2
  gainDb.value = Math.max(-24, Math.min(24, gainDb.value + (event.deltaY < 0 ? step : -step)))
}
const duckChoices = [0, 3, 6, 9, 12, 15, 18, 24, 30, 36] as const
function wheelDuckDb(event: WheelEvent) {
  if (phase.value === 'saving' || !event.deltaY) return
  const index = duckChoices.indexOf(duckDb.value as (typeof duckChoices)[number])
  if (index < 0) return
  const next = duckChoices[index + (event.deltaY > 0 ? 1 : -1)]
  if (next !== undefined) duckDb.value = next
}
function wheelDevice(event: WheelEvent) {
  if (active.value || !event.deltaY) return
  const ids = ['', ...devices.value.map((d) => d.deviceId)]
  if (ids.length < 2) return
  const idx = ids.indexOf(device.value)
  const next =
    ids[Math.max(0, Math.min(ids.length - 1, (idx < 0 ? 0 : idx) + (event.deltaY > 0 ? 1 : -1)))]
  if (next !== undefined && next !== device.value) device.value = next
}
function onGainSliderKeydown(event: KeyboardEvent) {
  if (phase.value === 'saving' || phase.value === 'failed') return
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Home' || (!event.shiftKey && (event.key === '0' || event.code === 'KeyR'))) {
    event.preventDefault()
    gainDb.value = 0
  } else if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    gainDb.value = Math.max(-24, Math.min(24, gainDb.value + (event.key === 'PageUp' ? 6 : -6)))
  }
}
function onInputBarKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Escape') {
    if (phase.value === 'failed') {
      event.preventDefault()
      discard()
    } else if (phase.value === 'opening' || phase.value === 'count') {
      event.preventDefault()
      stop()
    }
    return
  }
  const targetEl = event.target instanceof HTMLElement ? event.target : null
  if (event.shiftKey || targetEl?.closest('select, input, textarea')) return
  if (
    (event.code === 'Space' || event.key === ' ') &&
    !targetEl?.closest('button') &&
    phase.value !== 'saving' &&
    (active.value || !props.disabled)
  ) {
    event.preventDefault()
    toggle()
  } else if (
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']') &&
    phase.value !== 'saving'
  ) {
    const idx = duckChoices.indexOf(duckDb.value as (typeof duckChoices)[number])
    const dir = event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    const next = duckChoices[idx + dir]
    if (idx >= 0 && next !== undefined) {
      event.preventDefault()
      duckDb.value = next
    }
  } else if (
    (event.key === '0' || event.code === 'KeyR') &&
    phase.value !== 'saving' &&
    phase.value !== 'failed'
  ) {
    event.preventDefault()
    gainDb.value = 0
  } else if (event.code === 'KeyC' && clipped.value) {
    event.preventDefault()
    clipped.value = false
  } else if (event.code === 'KeyN' && !active.value) {
    event.preventDefault()
    noise.value = !noise.value
  }
}
onMounted(() => {
  void refreshDevices()
  navigator.mediaDevices?.addEventListener('devicechange', refreshDevices)
})
onScopeDispose(() => navigator.mediaDevices?.removeEventListener('devicechange', refreshDevices))
</script>
<template>
  <div class="studio-input-bar" tabindex="-1" :data-phase="phase" @keydown="onInputBarKeydown">
    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="input-record"
      :disabled="phase === 'saving' || (!active && disabled)"
      :title="!active ? t('mixtape.studio.takeHint') : label"
      :shortcut="phase === 'recording' ? 'Space' : ''"
      @click="toggle"
    >
      <span aria-hidden="true">{{ active ? '■' : '●' }}</span
      >{{ label }}
    </BubbleBoxTrigger>
    <button v-if="phase === 'failed'" type="button" class="discard" @click="discard">
      {{ t('mixtape.studio.takeDiscard') }}
    </button>
    <output aria-live="off">{{
      phase === 'count'
        ? t('mixtape.studio.inputCountdown', { n: count })
        : phase === 'opening'
          ? t('mixtape.studio.takeOpening')
          : formatPlayerTime(elapsed)
    }}</output>
    <span
      class="peak"
      :class="{ 'is-clipped': clipped }"
      :aria-hidden="!clipped"
      @click="clipped = false"
      ><i :style="{ width: level + '%' }" :class="{ clip: peak >= 1 }"></i
    ></span>
    <BubbleBoxTrigger
      v-if="clipped"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="clip-badge"
      data-input-clip
      :title="t('mixtape.studio.peakHoldResetHint')"
      @click="clipped = false"
    >
      CLIP
    </BubbleBoxTrigger>
    <select
      v-model="device"
      class="device"
      :disabled="active"
      :aria-label="t('mixtape.studio.inputDevice')"
      @wheel.prevent="wheelDevice"
    >
      <option value="">{{ t('mixtape.studio.inputDefault') }}</option>
      <option v-for="(d, i) in devices" :key="d.deviceId" :value="d.deviceId">
        {{ d.label || t('mixtape.studio.inputDeviceN', { n: i + 1 }) }}
      </option>
    </select>
    <label>
      {{ t('mixtape.studio.inputLevel') }}
      <input
        v-model.number="gainDb"
        type="range"
        min="-24"
        max="24"
        step="1"
        :aria-valuetext="gainDb + ' dB'"
        :disabled="phase === 'saving' || phase === 'failed'"
        @wheel.prevent="wheelGain"
        @dblclick="gainDb = 0"
        @keydown="onGainSliderKeydown"
      />
      <span
        class="gain-readout"
        @wheel.prevent="wheelGain"
        @dblclick="phase !== 'saving' && phase !== 'failed' && (gainDb = 0)"
        >{{ gainDb > 0 ? '+' : '' }}{{ gainDb }} dB</span
      >
    </label>
    <label>
      <input v-model="noise" type="checkbox" :disabled="active" />
      {{ t('mixtape.studio.inputDenoise') }}
    </label>
    <label @dblclick="phase !== 'saving' && (duckDb = 0)">
      {{ t('mixtape.studio.inputDuck') }}
      <select v-model="duckDb" :disabled="phase === 'saving'" @wheel.prevent="wheelDuckDb">
        <option v-for="db in duckChoices" :key="db" :value="db">
          {{ db === 0 ? t('mixtape.studio.inputDuckOff') : '−' + db + ' dB' }}
        </option>
      </select>
    </label>
  </div>
</template>
<style scoped>
.studio-input-bar,
label,
button {
  display: flex;
  align-items: center;
  gap: 5px;
}
.studio-input-bar {
  flex: none;
  flex-wrap: wrap;
  padding: 6px 10px;
  gap: 6px 12px;
  background: var(--bg-elev);
  color: var(--text-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  border-block: 1px solid var(--border);
}
button,
select {
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 3px;
  height: 24px;
  font: inherit;
  background: var(--bg);
  padding: 0 6px;
  cursor: pointer;
}
input {
  margin: 0;
  accent-color: var(--studio-sample);
}
input[type='range'] {
  width: clamp(62px, 8vw, 108px);
}
label span {
  width: 44px;
}
.device {
  width: clamp(120px, 18vw, 250px);
  text-overflow: ellipsis;
}
output {
  min-width: 46px;
  color: var(--text);
  text-align: center;
}
.input-record span,
.discard {
  color: var(--mixtape-error-soft);
}
[data-phase='recording'] .input-record,
button:hover:enabled {
  border-color: var(--mixtape-error-soft);
}
[data-phase='count'] output {
  color: var(--studio-amber);
}
.peak {
  width: clamp(58px, 7vw, 112px);
  height: 7px;
  background: var(--border);
}
.peak i {
  display: block;
  height: 100%;
  background: var(--studio-sample);
}
.peak .clip {
  background: var(--mixtape-error-soft);
}
.peak.is-clipped {
  box-shadow: inset 0 0 0 1px var(--mixtape-error-soft);
  cursor: pointer;
}
.clip-badge {
  height: 18px;
  padding: 0 4px;
  font-size: 10px;
  font-weight: 700;
  color: var(--mixtape-error-soft);
  border-color: var(--mixtape-error-soft);
  background: color-mix(in srgb, var(--mixtape-error-soft) 14%, var(--bg));
}
.gain-readout {
  cursor: pointer;
}
:disabled {
  opacity: 0.6;
  cursor: default;
}
:focus-visible {
  outline: 1px solid var(--studio-transition);
  outline-offset: 1px;
}
</style>
