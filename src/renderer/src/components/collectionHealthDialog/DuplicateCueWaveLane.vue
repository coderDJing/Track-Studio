<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch, watchEffect } from 'vue'
import { t } from '@renderer/utils/translate'
import { resolveSongHotCueLabel } from '@shared/hotCues'
import { formatSongMemoryCueTime } from '@shared/memoryCues'
import type { CueAuditionClip, CuePointRef, CuePreview } from '@shared/duplicateCueMerge'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import WaveformPreviewSurface from '../WaveformPreviewSurface.vue'
import HotCueMarkersLayer from '../HotCueMarkersLayer.vue'
import MemoryCueMarkersLayer from '../MemoryCueMarkersLayer.vue'
import { drawSongListCompactVisualWaveform } from '@renderer/workers/songListWaveformPreview.shared'
import { resolveWaveformTimelineTickThemeVariant } from '../waveformTimelineTicks'
import emitter from '@renderer/utils/mitt'
import { loadCueClip } from './duplicateCueClipLoader'
import { useRuntimeStore } from '@renderer/stores/runtime'

const props = defineProps<{
  group: CuePreview
  point: CuePointRef
  onKeeper: boolean
  label: string
  busy: boolean
}>()
const emit = defineEmits<{ position: [sec: number] }>()
const runtime = useRuntimeStore()
const canvas = ref<HTMLCanvasElement | null>(null)
const state = shallowRef<{ clip: CueAuditionClip; url: string } | null>(null)
const error = ref(false)
const retry = ref(0)
const active = ref(false)
const progress = ref(0)
const file = computed(() => props.group.members[props.onKeeper ? 0 : props.point.member])
const cue = computed(
  () => props.group.members[props.point.member].cues?.[props.point.kind][props.point.index]
)
const note = computed(() => {
  const c = cue.value
  if (props.onKeeper) return props.label
  if (!c) return ''
  if (c.comment) return c.comment
  return 'slot' in c && c.label !== resolveSongHotCueLabel(c.slot) ? c.label : ''
})
const marker = computed(() => {
  const clip = state.value?.clip
  const original = cue.value
  if (!clip || !original || props.onKeeper) return null
  return { ...original, sec: clip.cueSec, loopEndSec: clip.loopEnd }
})
const cuePercent = computed(() => {
  const clip = state.value?.clip
  return clip ? Math.max(0, Math.min(1, (clip.cueSec - clip.start) / clip.duration)) : 0
})

const play = (startPercent: number) => {
  if (!state.value || props.busy) return
  progress.value = startPercent
  emitter.emit('waveform-preview:play', { filePath: state.value.url, startPercent })
}
const seek = (event: MouseEvent) => {
  const rect = canvas.value?.getBoundingClientRect()
  if (
    event.button !== 0 ||
    !rect?.width ||
    event.clientX < rect.left ||
    event.clientX > rect.right
  ) {
    return
  }
  play(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)))
}
const stop = () => {
  if (active.value) emitter.emit('waveform-preview:stop', { reason: 'explicit' })
}
const toggleAtCue = () => (active.value ? stop() : play(cuePercent.value))
const isCurrentClipUrl = (url: string) => state.value?.url === url
const handleState = (payload: { active: boolean; filePath: string; reason?: string }) => {
  const current = isCurrentClipUrl(payload.filePath)
  if (current && payload.reason === 'error') error.value = true
  active.value = payload.active && current
  if (!active.value) progress.value = 0
}
const handleProgress = (payload: { filePath: string; percent: number }) => {
  if (isCurrentClipUrl(payload.filePath)) progress.value = payload.percent
}
emitter.on('waveform-preview:state', handleState)
emitter.on('waveform-preview:progress', handleProgress)
onBeforeUnmount(() => {
  stop()
  emitter.off('waveform-preview:state', handleState)
  emitter.off('waveform-preview:progress', handleProgress)
})
watch(
  () => props.busy,
  (busy) => {
    if (busy) stop()
  }
)
const draw = () => {
  const el = canvas.value
  const data = state.value?.clip.waveform
  if (!el || !data) return
  const ctx = el.getContext('2d')
  const { clientWidth: width, clientHeight: height } = el
  if (!ctx || !width || !height) return
  const dpr = window.devicePixelRatio || 1
  const w = Math.max(1, Math.round(width * dpr)),
    h = Math.max(1, Math.round(height * dpr))
  if (el.width !== w || el.height !== h) {
    el.width = w
    el.height = h
  }
  ctx.setTransform(w / width, 0, 0, h / height, 0, 0)
  ctx.clearRect(0, 0, width, height)
  drawSongListCompactVisualWaveform(ctx, width, height, data, {
    isHalf: runtime.setting.waveformMode !== 'full',
    playedPercent: progress.value,
    progressColor: getComputedStyle(el).getPropertyValue('--accent').trim(),
    themeVariant: resolveWaveformTimelineTickThemeVariant(runtime.setting.themeMode)
  })
}
watchEffect(draw, { flush: 'post' })
watch(
  canvas,
  (el, _, cleanup) => {
    if (!el) return
    const resize = new ResizeObserver(draw)
    resize.observe(el)
    const theme = window.matchMedia('(prefers-color-scheme: dark)')
    theme.addEventListener('change', draw)
    cleanup(() => {
      resize.disconnect()
      theme.removeEventListener('change', draw)
    })
  },
  { flush: 'post' }
)
watch(
  () => [
    props.group.token,
    props.point.member,
    props.point.kind,
    props.point.index,
    props.onKeeper,
    retry.value
  ],
  async (_, __, cleanup) => {
    let active = true,
      url = ''
    cleanup(() => {
      active = false
      stop()
      if (url) URL.revokeObjectURL(url)
    })
    state.value = null
    error.value = false
    try {
      const clip = await loadCueClip(
        {
          groupId: props.group.groupId,
          token: props.group.token,
          point: { ...props.point },
          onKeeper: props.onKeeper
        },
        () => active
      )
      if (!active || !clip) return
      emit('position', clip.cueSec)
      url = URL.createObjectURL(new Blob([new Uint8Array(clip.wav)], { type: 'audio/wav' }))
      state.value = { clip, url }
    } catch {
      if (active) error.value = true
    }
  },
  { immediate: true }
)
</script>
<template>
  <div class="lane">
    <div class="caption">
      <div class="source-role">
        {{
          t(
            onKeeper || point.member === 0
              ? 'collectionHealth.cues.keep'
              : 'collectionHealth.cues.copyFile'
          )
        }}<span v-if="note">{{ note }}</span>
      </div>
      <time v-if="state"
        >{{ formatSongMemoryCueTime(state.clip.cueSec)
        }}<small v-if="state.clip.loopEnd && !onKeeper">
          → {{ formatSongMemoryCueTime(state.clip.loopEnd) }}</small
        ></time
      >
      <BubbleBoxTrigger tag="span" class="filename" :title="file.filePath" :max-width="480">{{
        file.fileName
      }}</BubbleBoxTrigger>
    </div>
    <div v-if="error" class="clip-error" role="status">
      <span>{{ t('collectionHealth.cues.clipFailed') }}</span>
      <button type="button" class="button button--compact" :disabled="busy" @click="retry++">
        {{ t('collectionHealth.retry') }}
      </button>
    </div>
    <WaveformPreviewSurface
      v-else-if="state"
      class="cue-waveform"
      :class="{ 'is-busy': busy }"
      role="button"
      :aria-pressed="active"
      :aria-disabled="busy || undefined"
      :active="active"
      :playhead-style="{ left: progress * 100 + '%' }"
      tabindex="0"
      :aria-label="t('collectionHealth.cues.playAtCue', { file: file.fileName, cue: label })"
      @click="seek"
      @stop.stop="stop"
      @keydown.enter.self.stop.prevent="toggleAtCue"
      @keydown.space.self.stop.prevent="toggleAtCue"
    >
      <canvas ref="canvas" class="waveform-preview-canvas" />
      <HotCueMarkersLayer
        v-if="marker && 'slot' in marker"
        :hot-cues="[marker]"
        :start-sec="state.clip.start"
        :visible-duration-sec="state.clip.duration"
        size="compact"
        anchor="top"
        show-loop-range
        clickable
        @marker-click="play(cuePercent)"
      />
      <MemoryCueMarkersLayer
        v-else-if="marker"
        :memory-cues="[marker]"
        :start-sec="state.clip.start"
        :visible-duration-sec="state.clip.duration"
        size="compact"
        anchor="top"
        show-loop-range
        clickable
        @marker-click="play(cuePercent)"
      />
      <span
        v-else-if="onKeeper"
        class="reference"
        :style="{ left: cuePercent * 100 + '%' }"
        aria-hidden="true"
        >▾</span
      >
    </WaveformPreviewSurface>
    <div v-else class="pending" role="status">{{ t('collectionHealth.cues.loadingClip') }}</div>
  </div>
</template>
<style scoped>
.lane {
  display: grid;
  grid-template-columns: clamp(150px, 24%, 205px) minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  padding: 12px 15px;
}
.lane + .lane {
  border-top: 1px solid var(--divider);
}
.caption {
  display: grid;
  align-content: center;
  min-width: 0;
  gap: 2px;
}
.source-role {
  font-size: 11px;
  line-height: 16px;
  font-weight: 600;
  color: var(--text-secondary);
}
.source-role span {
  font-weight: 400;
  margin-inline-start: 7px;
  overflow-wrap: anywhere;
}
.caption time {
  font-size: 21px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
  letter-spacing: -0.025em;
}
.caption time small {
  font-size: 12px;
}
.filename {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--text-secondary);
}
.lane .cue-waveform {
  --waveform-preview-height: 52px;
  height: 62px;
  min-width: 0;
  border: 0;
  border-radius: 4px;
  cursor: pointer;
}
.cue-waveform.is-busy {
  opacity: 0.6;
  cursor: default;
}
.cue-waveform:focus-visible {
  outline: 2px solid var(--accent);
}
.reference {
  position: absolute;
  inset-block: 0;
  border-left: 1px dashed var(--text);
  color: var(--text);
  line-height: 10px;
  pointer-events: none;
}
.pending {
  min-height: 62px;
  display: flex;
  align-items: center;
  padding-inline: 12px;
  border-radius: 4px;
  background: var(--waveform-bg);
  color: var(--text-weak);
  font-size: 12px;
}
.clip-error {
  min-height: 62px;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding-inline: 12px;
  border-radius: 4px;
  background: var(--waveform-bg);
  color: var(--text-weak);
  font-size: 12px;
}
@media (max-width: 580px) {
  .lane {
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    padding: 10px;
  }
  .caption {
    display: flex;
    align-items: baseline;
    gap: 7px;
    flex-wrap: wrap;
  }
  .caption time {
    margin-left: auto;
    order: 2;
    font-size: 17px;
  }
}
</style>
