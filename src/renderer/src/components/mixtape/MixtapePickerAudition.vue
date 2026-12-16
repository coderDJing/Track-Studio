<script setup lang="ts">
import { useWaveformThemeRedraw } from '@renderer/composables/useWaveformThemeRedraw'
import { computed, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ISongHotCue, ISongMemoryCue } from 'src/types/globals'
import type { MixtapePickerTrack } from '@shared/mixtapePicker'
import { sectionDisplayLabels } from '@shared/playbackRange'
import { formatMixtapeChapterTimestamp as time } from '@shared/mixtapeChapterText'
import type { WaveformGlobalOverviewData } from '@shared/waveformSurfaceCache'
import type { useOrderTrackPreview } from '@renderer/composables/mixtape/useOrderTrackPreview'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { drawCompactVisualWaveform } from '../compactVisualWaveformRenderer'
import { loadWaveformGlobalOverviewData } from '@renderer/composables/horizontalBrowse/horizontalBrowseCompactVisualWaveform'
import {
  collectAuditionLandmarks,
  resolveActiveAuditionSectionIndex,
  resolveMusicalAuditionStepSec,
  stepAuditionLandmark
} from '@renderer/composables/mixtape/pickerAuditionNavigation'
import { resolveWaveformTimelineTickThemeVariant } from '../waveformTimelineTicks'
import MixtapePickerPlay from './MixtapePickerPlay.vue'
import HotCueMarkersLayer from '../HotCueMarkersLayer.vue'
import MemoryCueMarkersLayer from '../MemoryCueMarkersLayer.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  row: MixtapePickerTrack & { id: string }
  preview: ReturnType<typeof useOrderTrackPreview>
}>()
const { t } = useI18n()
const runtime = useRuntimeStore()
const canvas = ref<HTMLCanvasElement>()
const audio = props.preview.audio
const sectionLabels = computed(() => sectionDisplayLabels(audio.value?.sections ?? []))
const duration = computed(() => audio.value?.buffer.duration ?? 0)
const elapsed = ref(0)
const showRemaining = ref(false)
const overview = shallowRef<WaveformGlobalOverviewData | null>(null)
const hotCues = shallowRef<ISongHotCue[]>([])
const memoryCues = shallowRef<ISongMemoryCue[]>([])
const activeSectionIndex = computed(() =>
  resolveActiveAuditionSectionIndex(audio.value?.sections, elapsed.value)
)
const landmarks = computed(() =>
  collectAuditionLandmarks({
    durationSec: duration.value,
    sections: audio.value?.sections,
    hotCues: hotCues.value,
    memoryCues: memoryCues.value
  })
)
let observer: ResizeObserver
let frame = 0
let mounted = false

function draw() {
  const el = canvas.value
  const ctx = el?.getContext('2d')
  if (!el || !ctx) return
  const width = el.clientWidth,
    height = el.clientHeight
  if (!width || !height) return
  const scale = window.devicePixelRatio || 1
  el.width = Math.round(width * scale)
  el.height = Math.round(height * scale)
  ctx.scale(scale, scale)
  const half = runtime.setting.waveformMode !== 'full'
  if (overview.value) {
    drawCompactVisualWaveform(ctx, {
      width,
      height,
      data: overview.value,
      rangeStartSec: 0,
      rangeDurationSec: overview.value.duration,
      showCenterLine: false,
      showDetailHighlights: false,
      waveformLayout: half ? 'top-half' : 'full',
      themeVariant: resolveWaveformTimelineTickThemeVariant(runtime.setting.themeMode)
    })
    return
  }
  // An unanalyzed song already has decoded audio for audition. Draw its amplitude directly.
  const buffer = audio.value?.buffer
  if (!buffer) return
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
    buffer.getChannelData(i)
  )
  ctx.fillStyle = getComputedStyle(el).color
  for (let x = 0; x < width; x++) {
    const first = Math.floor((x * buffer.length) / width)
    const end = Math.min(
      buffer.length,
      Math.max(first + 1, Math.floor(((x + 1) * buffer.length) / width))
    )
    const step = Math.max(1, Math.floor((end - first) / 96))
    let peak = 0
    for (const samples of channels) {
      for (let j = first; j < end; j += step) peak = Math.max(peak, Math.abs(samples[j]))
    }
    const h = Math.max(1, Math.min(1, Math.sqrt(peak)) * height)
    ctx.fillRect(x, half ? height - h : (height - h) / 2, 1, h)
  }
}
useWaveformThemeRedraw(draw)
watch([audio, overview, () => runtime.setting.waveformMode], draw, { flush: 'post' })
function tick() {
  elapsed.value = props.preview.position()
  frame = requestAnimationFrame(tick)
}
function seek(seconds: number) {
  props.preview.seek(Math.max(0, Math.min(duration.value || 0, seconds)))
  elapsed.value = props.preview.position()
}
function musicalSeekStep(fine: boolean) {
  return resolveMusicalAuditionStepSec(props.row.bpm, fine)
}
function onSeekWheel(e: WheelEvent) {
  if (!duration.value) return
  const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
  if (!delta) return
  const step = musicalSeekStep(e.shiftKey)
  seek(elapsed.value + (delta > 0 ? step : -step))
}
function onSectionWheel(e: WheelEvent) {
  const sections = audio.value?.sections
  if (!sections?.length || !duration.value) return
  const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
  if (!delta) return
  const cur = activeSectionIndex.value
  const nextIdx =
    cur < 0
      ? delta > 0
        ? 0
        : sections.length - 1
      : Math.max(0, Math.min(sections.length - 1, cur + (delta > 0 ? 1 : -1)))
  const target = sections[nextIdx]
  if (target) seek(target.startSec)
}
function onSeekKeyDown(e: KeyboardEvent) {
  if (!duration.value) return
  if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    if (e.key >= '1' && e.key <= '8') {
      const slot = Number(e.key) - 1
      const cue = hotCues.value.find((item) => item.slot === slot)
      const section = audio.value?.sections[slot]
      const targetSec = cue?.sec ?? section?.startSec
      if (targetSec !== undefined) {
        e.preventDefault()
        seek(targetSec)
      }
      return
    }
    if (e.code === 'BracketLeft' || e.code === 'BracketRight' || e.key === '[' || e.key === ']') {
      const dir = e.code === 'BracketRight' || e.key === ']' ? 1 : -1
      const targetSec = stepAuditionLandmark(landmarks.value, elapsed.value, dir)
      if (targetSec !== null) {
        e.preventDefault()
        seek(targetSec)
      }
      return
    }
    if (!e.repeat && e.code === 'KeyR') {
      e.preventDefault()
      showRemaining.value = !showRemaining.value
      return
    }
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault()
      const phraseStep = musicalSeekStep(false) * 4
      seek(elapsed.value + (e.key === 'PageDown' ? phraseStep : -phraseStep))
      return
    }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && audio.value?.sections.length) {
      e.preventDefault()
      const sections = audio.value.sections
      const cur = activeSectionIndex.value
      const nextIdx =
        cur < 0
          ? e.key === 'ArrowDown'
            ? 0
            : sections.length - 1
          : Math.max(0, Math.min(sections.length - 1, cur + (e.key === 'ArrowDown' ? 1 : -1)))
      const target = sections[nextIdx]
      if (target) seek(target.startSec)
      return
    }
  }
  const step = e.shiftKey ? 5 : 1
  if (e.key === 'ArrowLeft') {
    e.preventDefault()
    seek(Math.max(0, elapsed.value - step))
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    seek(Math.min(duration.value, elapsed.value + step))
  } else if (e.key === 'Home' || (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === '0')) {
    e.preventDefault()
    seek(0)
  } else if (e.key === 'End') {
    e.preventDefault()
    seek(duration.value)
  } else if (e.key === ' ') {
    e.preventDefault()
    props.preview.stop()
  }
}
onMounted(() => {
  mounted = true
  observer = new ResizeObserver(draw)
  if (canvas.value) observer.observe(canvas.value)
  tick()
  const filePath = props.row.filePath
  const ipc = window.electron.ipcRenderer
  void Promise.all([
    loadWaveformGlobalOverviewData(filePath, undefined, true).then((data) => {
      if (mounted) overview.value = data
    }),
    ipc.invoke('song:get-hot-cues', { filePath }).then((data) => {
      if (mounted) hotCues.value = data
    }),
    ipc.invoke('song:get-memory-cues', { filePath }).then((data) => {
      if (mounted) memoryCues.value = data
    })
  ]).catch((error) => console.error('[mixtape] Could not read audition waveform or cues', error))
})
onBeforeUnmount(() => {
  mounted = false
  observer.disconnect()
  cancelAnimationFrame(frame)
})
</script>
<template>
  <div class="audition">
    <MixtapePickerPlay :row="row" :preview="preview" @toggle="preview.stop()" />
    <div class="track-info">
      <BubbleBoxTrigger tag="strong" only-when-overflow :title="row.title">{{
        row.title
      }}</BubbleBoxTrigger>
      <small>{{ [row.bpm && row.bpm + ' BPM', row.key].filter(Boolean).join(' · ') }}</small>
    </div>
    <div class="source">
      <div class="wave" @wheel.prevent="onSeekWheel">
        <canvas ref="canvas" aria-hidden="true"></canvas>
        <input
          type="range"
          min="0"
          :max="duration"
          step="any"
          :value="elapsed"
          :disabled="!duration"
          :aria-label="t('mixtape.picker.seek')"
          :aria-valuetext="time(Math.floor(elapsed))"
          @input="seek(($event.target as HTMLInputElement).valueAsNumber)"
          @keydown="onSeekKeyDown"
        />
        <HotCueMarkersLayer
          :hot-cues="hotCues"
          :visible-duration-sec="duration"
          size="tiny"
          clickable
          show-loop-range
          @marker-click="seek($event.sec)"
        />
        <MemoryCueMarkersLayer
          :memory-cues="memoryCues"
          :visible-duration-sec="duration"
          size="tiny"
          anchor="bottom"
          clickable
          show-loop-range
          @marker-click="seek($event.sec)"
        />
        <i v-if="duration" class="needle" :style="{ left: (100 * elapsed) / duration + '%' }"></i>
      </div>
      <div
        v-if="audio?.sections.length && duration"
        class="sections"
        @wheel.prevent="onSectionWheel"
      >
        <BubbleBoxTrigger
          v-for="(section, index) in audio.sections"
          :key="section.startSec"
          tag="button"
          type="button"
          :class="{ 'is-current': index === activeSectionIndex }"
          :aria-current="index === activeSectionIndex ? 'true' : undefined"
          :title="`${sectionLabels[index]} · ${time(Math.floor(section.startSec))}`"
          :style="{
            left: (100 * section.startSec) / duration + '%',
            width: (100 * (section.endSec - section.startSec)) / duration + '%'
          }"
          @click="seek(section.startSec)"
        >
          {{ sectionLabels[index] }}
        </BubbleBoxTrigger>
      </div>
    </div>
    <BubbleBoxTrigger
      tag="button"
      type="button"
      class="clock"
      :title="t('mixtape.studio.clockToggleHint')"
      :aria-pressed="showRemaining"
      @click="showRemaining = !showRemaining"
      @dblclick.stop="showRemaining = false"
      @wheel.prevent="$event.deltaY && (showRemaining = $event.deltaY > 0)"
    >
      {{
        showRemaining && duration > 0
          ? `−${time(Math.max(0, Math.ceil(duration - elapsed)))}`
          : time(Math.floor(elapsed))
      }}
      / {{ time(duration) }}
    </BubbleBoxTrigger>
  </div>
</template>
<style scoped>
.audition {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 16px;
  border-top: 1px solid var(--border);
  background: var(--bg-elev);
}
.track-info {
  display: grid;
  width: clamp(80px, 14%, 180px);
  line-height: 1.4;
}
.track-info strong {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
small {
  color: var(--text-weak);
  font-variant-numeric: tabular-nums;
}
.source {
  flex: 1;
  min-width: 0;
}
.wave {
  position: relative;
  isolation: isolate;
  height: 36px;
  background: var(--waveform-bg);
  border-radius: 3px;
}
.wave canvas,
.wave input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
}
.wave canvas {
  color: var(--accent);
}
.wave input {
  opacity: 0;
  cursor: crosshair;
}
.wave:focus-within {
  outline: 1px solid var(--accent);
}
.needle {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--waveform-playhead-needle);
  pointer-events: none;
}
.sections {
  position: relative;
  height: 14px;
  overflow: hidden;
}
.sections button {
  white-space: nowrap;
  position: absolute;
  height: 100%;
  padding: 0 3px;
  text-align: left;
  overflow: hidden;
  font: inherit;
  font-size: 9px;
  color: var(--text-weak);
  background: var(--bg-elev);
  border: 0;
  border-inline-start: 1px solid var(--border);
  cursor: pointer;
}
.sections button:hover {
  color: var(--accent);
}
.sections button.is-current {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
  font-weight: 600;
}
.clock {
  white-space: nowrap;
  font: inherit;
  font-size: 11px;
  color: var(--text-weak);
  font-variant-numeric: tabular-nums;
  background: transparent;
  border: 0;
  padding: 2px 4px;
  border-radius: 3px;
  cursor: pointer;
}
.clock:hover {
  color: var(--text);
  background: var(--hover);
}
</style>
