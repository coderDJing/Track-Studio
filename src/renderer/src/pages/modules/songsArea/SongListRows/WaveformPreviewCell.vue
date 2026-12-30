<script setup lang="ts">
import { computed } from 'vue'
import { resolveWaveformHotCues } from '@renderer/utils/setHotCuePreview'
import HotCueMarkersLayer from '@renderer/components/HotCueMarkersLayer.vue'
import MemoryCueMarkersLayer from '@renderer/components/MemoryCueMarkersLayer.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import WaveformPreviewSurface from '@renderer/components/WaveformPreviewSurface.vue'
import type { ISongInfo } from 'src/types/globals'
import { parseDurationToSeconds } from './waveformPreviewDuration'

const props = defineProps<{
  song: ISongInfo
  rowKey: string
  widthPx: number
  canPreviewWaveform: boolean
  isolatePreview?: boolean
  isWaveformPreviewActive: (filePath: string) => boolean
  handleWaveformClick: (song: ISongInfo, event: MouseEvent) => void
  handleWaveformStopClick: (event: MouseEvent) => void
  handleHotCueClick: (song: ISongInfo, sec: number) => void
  setWaveformCanvasRef: (canvasId: string, filePath: string, el: HTMLCanvasElement | null) => void
  getWaveformPlaceholderText: (filePath: string, song?: ISongInfo) => string
  getWaveformPlaceholderTitle: (filePath: string) => string
  getWaveformPreviewPlayheadStyle: (filePath: string) => Record<string, string | undefined>
}>()

const isolatePreviewClick = (event: MouseEvent) => {
  if (props.isolatePreview && props.canPreviewWaveform) event.stopPropagation()
}

const handleClick = (event: MouseEvent) => {
  isolatePreviewClick(event)
  if (props.canPreviewWaveform) props.handleWaveformClick(props.song, event)
}

const placeholderText = computed(() =>
  props.getWaveformPlaceholderText(props.song.filePath, props.song)
)
const placeholderTitle = computed(() => props.getWaveformPlaceholderTitle(props.song.filePath))
</script>

<template>
  <WaveformPreviewSurface
    :active="props.isWaveformPreviewActive(props.song.filePath)"
    :playhead-style="props.getWaveformPreviewPlayheadStyle(props.song.filePath)"
    :style="{ width: `var(--songs-col-waveformPreview, ${props.widthPx}px)` }"
    @click="handleClick"
    @dblclick="isolatePreviewClick"
    @stop="props.canPreviewWaveform && props.handleWaveformStopClick($event)"
  >
    <canvas
      :ref="
        (el) =>
          props.setWaveformCanvasRef(
            props.rowKey,
            props.song.filePath,
            el as HTMLCanvasElement | null
          )
      "
      class="waveform-preview-canvas"
    ></canvas>
    <MemoryCueMarkersLayer
      :memory-cues="props.song.memoryCues || []"
      :visible-duration-sec="parseDurationToSeconds(props.song.duration)"
      anchor="top"
      size="tiny"
    />
    <HotCueMarkersLayer
      :hot-cues="resolveWaveformHotCues(props.song)"
      :visible-duration-sec="parseDurationToSeconds(props.song.duration)"
      anchor="top"
      size="tiny"
      :clickable="props.canPreviewWaveform && !props.song.fileMissing"
      @marker-click="props.handleHotCueClick(props.song, $event.sec)"
    />
    <bubbleBoxTrigger
      v-if="placeholderText"
      tag="div"
      class="waveform-preview-placeholder"
      :title="placeholderTitle || placeholderText"
      :only-when-overflow="!placeholderTitle"
    >
      {{ placeholderText }}
    </bubbleBoxTrigger>
  </WaveformPreviewSurface>
</template>
