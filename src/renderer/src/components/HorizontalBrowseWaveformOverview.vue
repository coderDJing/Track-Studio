<script setup lang="ts">
import { songDurationSecondsOrZero } from '@shared/songDuration'
import { loadExternalLibraryOverviews } from '@renderer/utils/externalLibraryWaveform'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'

import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type {
  IPioneerPreviewWaveformData,
  ISongHotCue,
  ISongInfo,
  ISongMemoryCue
} from 'src/types/globals'
import HotCueMarkersLayer from '@renderer/components/HotCueMarkersLayer.vue'
import MemoryCueMarkersLayer from '@renderer/components/MemoryCueMarkersLayer.vue'
import PlayerStructureRail from '@renderer/pages/modules/songPlayer/PlayerStructureRail.vue'
import PlaybackRangeHandles from '@renderer/pages/modules/songPlayer/PlaybackRangeHandles.vue'
import { isSameHorizontalBrowseSongFilePath } from '@renderer/composables/horizontalBrowse/horizontalBrowseShellSongs'
import {
  getRekordboxPreviewWaveformRequestChannel,
  resolveSongExternalWaveformSource
} from '@renderer/utils/rekordboxExternalSource'
import type { WaveformGlobalOverviewData } from '@shared/waveformSurfaceCache'
import type { WaveformListPreviewData } from '@shared/waveformSurfaceCache'
import type { SeratoWaveformOverviewData } from '@shared/seratoWaveformOverview'
import { formatSaturatedWaveformRgb } from '@shared/waveformDisplayColor'
import { loadWaveformGlobalOverviewData } from '@renderer/composables/horizontalBrowse/horizontalBrowseCompactVisualWaveform'
import { drawCompactVisualWaveform } from '@renderer/components/compactVisualWaveformRenderer'
import {
  drawSongListCompactVisualWaveform,
  drawSongListSeratoOverview
} from '@renderer/workers/songListWaveformPreview.shared'
import {
  drawWaveformTimelineTicks,
  resolveWaveformTimelineTickThemeVariant
} from '@renderer/components/waveformTimelineTicks'
import { normalizeSongStructureAnalysis } from '@shared/songStructure'
import type { HorizontalBrowsePlaybackRangeOverlay } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseEditPlaybackRange'
import {
  resolveAudioEditPlanDuration,
  type AudioEditClip,
  type AudioEditRange
} from '@shared/audioEditTimeline'
import { remapAudioEditOverviewWaveform } from '@renderer/composables/horizontalBrowse/audioEditCompactWaveform'

const props = defineProps<{
  song: ISongInfo | null
  currentSeconds?: number
  durationSeconds?: number
  hotCues?: ISongHotCue[]
  memoryCues?: ISongMemoryCue[]
  markerAnchor?: 'top' | 'bottom'
  loopRange?: { startSec: number; endSec: number } | null
  sectionSeekMode?: 'seek' | 'seek-play'
  playbackRange?: HorizontalBrowsePlaybackRangeOverlay | null
  audioEditHasEdits?: boolean
  audioEditClips?: AudioEditClip[] | null
  audioEditSelection?: AudioEditRange | null
  audioEditPendingStartSec?: number | null
  audioEditPendingEndSec?: number | null
  audioEditInsertedRanges?: AudioEditRange[] | null
}>()

const emit = defineEmits<{
  (event: 'seek', value: number): void
  (event: 'seek-play', value: number): void
}>()

type PioneerPreviewWaveformResponse = {
  items?: Array<{ analyzePath: string; data: IPioneerPreviewWaveformData | null }>
}

const runtime = useRuntimeStore()
const trackRef = ref<HTMLDivElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const compactVisualData = ref<WaveformGlobalOverviewData | null>(null)
const pioneerPreviewData = ref<IPioneerPreviewWaveformData | null>(null)
const seratoOverviewData = ref<SeratoWaveformOverviewData | null>(null)
const externalOverviewData = ref<WaveformListPreviewData | null>(null)
const scrubbing = ref(false)
const trackWidth = ref(0)

let resizeObserver: ResizeObserver | null = null
let themeClassObserver: MutationObserver | null = null
let loadToken = 0
let seekRaf = 0
let pendingSeekSeconds: number | null = null
let lastSeekEmitAt = 0
let lastSeekEmitSeconds: number | null = null
let activeScrubPointerId: number | null = null
const SEEK_EMIT_DUPLICATE_WINDOW_MS = 350
const SEEK_EMIT_DUPLICATE_EPSILON_SEC = 0.05
const SEEK_EMIT_DUPLICATE_EPSILON_PX = 2

const resolvePositiveSeconds = (input: unknown) => {
  const value = Number(input)
  return Number.isFinite(value) && value > 0 ? value : 0
}

const normalizedStructure = computed(() =>
  normalizeSongStructureAnalysis(props.song?.songStructure)
)

const overviewEditClips = computed(() =>
  props.audioEditHasEdits && props.audioEditClips?.length ? props.audioEditClips : undefined
)
const displayWaveformData = computed(() =>
  overviewEditClips.value
    ? remapAudioEditOverviewWaveform(compactVisualData.value, overviewEditClips.value)
    : compactVisualData.value
)

const totalSeconds = computed(() => {
  const editDuration = overviewEditClips.value
    ? resolveAudioEditPlanDuration(overviewEditClips.value)
    : 0
  return (
    editDuration ||
    resolvePositiveSeconds(displayWaveformData.value?.duration) ||
    resolvePositiveSeconds(props.durationSeconds) ||
    songDurationSecondsOrZero(props.song?.duration) ||
    normalizedStructure.value?.durationSec ||
    0
  )
})

const playheadLeft = computed(() => {
  if (!props.song || totalSeconds.value <= 0) return null
  const current = Number(props.currentSeconds)
  const ratio = Number.isFinite(current)
    ? Math.max(0, Math.min(1, current / totalSeconds.value))
    : 0
  return `${ratio * 100}%`
})

const loopMaskStyle = computed(() => {
  const loopRange = props.loopRange
  if (!loopRange || totalSeconds.value <= 0) return null
  const startSec = Math.max(0, Number(loopRange.startSec) || 0)
  const endSec = Math.max(startSec, Number(loopRange.endSec) || 0)
  if (endSec <= startSec) return null
  return {
    left: `${(startSec / totalSeconds.value) * 100}%`,
    width: `${((endSec - startSec) / totalSeconds.value) * 100}%`
  }
})

const audioEditSelectionStyle = computed(() => {
  const range = props.audioEditSelection
  if (!range || totalSeconds.value <= 0) return null
  const startSec = Math.max(0, Number(range.startSec) || 0)
  const endSec = Math.max(startSec, Number(range.endSec) || 0)
  if (endSec <= startSec) return null
  return {
    left: `${(startSec / totalSeconds.value) * 100}%`,
    width: `${((endSec - startSec) / totalSeconds.value) * 100}%`
  }
})

const audioEditInsertedStyles = computed(() => {
  const ranges = props.audioEditInsertedRanges
  if (!ranges?.length || totalSeconds.value <= 0) return []
  return ranges.flatMap((range, index) => {
    const startSec = Math.max(0, Number(range.startSec) || 0)
    const endSec = Math.max(startSec, Number(range.endSec) || 0)
    if (endSec <= startSec) return []
    return [
      {
        key: `${startSec}-${endSec}-${index}`,
        style: {
          left: `${(startSec / totalSeconds.value) * 100}%`,
          width: `${((endSec - startSec) / totalSeconds.value) * 100}%`
        }
      }
    ]
  })
})

const handleStructureSectionClick = (startSec: number) => {
  if (props.sectionSeekMode === 'seek-play') {
    emit('seek-play', startSec)
    return
  }
  emit('seek', startSec)
}

const resolveSeekDuplicateEpsilonSec = () => {
  const track = trackRef.value
  if (!track || totalSeconds.value <= 0) return SEEK_EMIT_DUPLICATE_EPSILON_SEC
  const rect = track.getBoundingClientRect()
  if (rect.width <= 0) return SEEK_EMIT_DUPLICATE_EPSILON_SEC
  return Math.max(
    SEEK_EMIT_DUPLICATE_EPSILON_SEC,
    (totalSeconds.value / rect.width) * SEEK_EMIT_DUPLICATE_EPSILON_PX
  )
}

const isDuplicateSeekSeconds = (seconds: number) =>
  lastSeekEmitSeconds !== null &&
  Math.abs(lastSeekEmitSeconds - seconds) <= resolveSeekDuplicateEpsilonSec()

const flushPendingSeek = () => {
  seekRaf = 0
  if (pendingSeekSeconds === null) return
  const nextSeconds = pendingSeekSeconds
  pendingSeekSeconds = null
  const now = performance.now()
  if (
    isDuplicateSeekSeconds(nextSeconds) &&
    now - lastSeekEmitAt <= SEEK_EMIT_DUPLICATE_WINDOW_MS
  ) {
    return
  }
  lastSeekEmitAt = now
  lastSeekEmitSeconds = nextSeconds
  emit('seek', nextSeconds)
}

const scheduleSeek = (seconds: number, immediate = false) => {
  pendingSeekSeconds = seconds
  if (immediate) {
    if (seekRaf) {
      cancelAnimationFrame(seekRaf)
      seekRaf = 0
    }
    flushPendingSeek()
    return
  }
  if (seekRaf) return
  seekRaf = requestAnimationFrame(flushPendingSeek)
}

const resolveSeekSecondsByClientX = (clientX: number) => {
  const track = trackRef.value
  if (!track || totalSeconds.value <= 0) return null
  const rect = track.getBoundingClientRect()
  if (rect.width <= 0) return null
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
  return ratio * totalSeconds.value
}

const handlePointerMove = (event: PointerEvent) => {
  if (event.pointerId !== activeScrubPointerId) return
  if (!(event.buttons & 1)) {
    cancelScrubbing()
    return
  }
  const seconds = resolveSeekSecondsByClientX(event.clientX)
  if (seconds === null) return
  scheduleSeek(seconds)
}

const cancelScrubbing = () => {
  scrubbing.value = false
  activeScrubPointerId = null
  window.removeEventListener('pointermove', handlePointerMove)
  window.removeEventListener('pointerup', handlePointerUp)
  window.removeEventListener('pointercancel', handlePointerCancel)
  window.removeEventListener('blur', cancelScrubbing)
  if (seekRaf) cancelAnimationFrame(seekRaf)
  seekRaf = 0
  pendingSeekSeconds = null
}

const handlePointerUp = (event: PointerEvent) => {
  if (event.pointerId !== activeScrubPointerId) return
  const seconds = resolveSeekSecondsByClientX(event.clientX)
  cancelScrubbing()
  if (seconds !== null) scheduleSeek(seconds, true)
}

const handlePointerCancel = (event: PointerEvent) => {
  if (event.pointerId === activeScrubPointerId) cancelScrubbing()
}

const beginScrubbing = (event: PointerEvent) => {
  const seconds = resolveSeekSecondsByClientX(event.clientX)
  if (seconds === null) return
  scrubbing.value = true
  activeScrubPointerId = event.pointerId
  lastSeekEmitSeconds = null
  scheduleSeek(seconds, true)
  window.addEventListener('pointermove', handlePointerMove, { passive: true })
  window.addEventListener('pointerup', handlePointerUp, { passive: true })
  window.addEventListener('pointercancel', handlePointerCancel, { passive: true })
  window.addEventListener('blur', cancelScrubbing)
}

const handlePointerDown = (event: PointerEvent) => {
  if (
    scrubbing.value ||
    !event.isPrimary ||
    event.button !== 0 ||
    !props.song ||
    totalSeconds.value <= 0
  )
    return
  beginScrubbing(event)
  event.preventDefault()
}

const useHalfWaveform = () => (runtime.setting?.waveformMode ?? 'half') !== 'full'

const resizeCanvas = (
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number
) => {
  const pixelRatio = window.devicePixelRatio || 1
  const scaledWidth = Math.max(1, Math.floor(width * pixelRatio))
  const scaledHeight = Math.max(1, Math.floor(height * pixelRatio))

  if (canvas.width !== scaledWidth || canvas.height !== scaledHeight) {
    canvas.width = scaledWidth
    canvas.height = scaledHeight
  }

  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.scale(pixelRatio, pixelRatio)
}

const clearCanvas = () => {
  const canvas = canvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
}

const drawTimelineTicks = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
  if (!props.song || totalSeconds.value <= 0) {
    clearCanvas()
    return
  }
  drawWaveformTimelineTicks(
    ctx,
    width,
    height,
    totalSeconds.value,
    resolveWaveformTimelineTickThemeVariant(runtime.setting?.themeMode),
    {
      playedPercent: totalSeconds.value > 0 ? Number(props.currentSeconds) / totalSeconds.value : 0
    }
  )
}

const drawPioneerPreviewWaveform = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  data: IPioneerPreviewWaveformData
) => {
  const columns = Array.isArray(data?.columns) ? data.columns : []
  const maxHeight = Math.max(
    1,
    Number(data?.maxHeight) ||
      columns.reduce((value, column) => Math.max(value, Number(column?.backHeight) || 0), 0)
  )
  if (!columns.length || maxHeight <= 0) return

  const columnCount = Math.max(1, Math.floor(width))
  const samplesPerColumn = columns.length / columnCount
  const spacing = width / columnCount
  const drawWidth = Math.max(1, spacing)
  const scaleY = height / maxHeight

  for (let index = 0; index < columnCount; index++) {
    const start = Math.floor(index * samplesPerColumn)
    const end = Math.min(
      columns.length,
      Math.max(start + 1, Math.floor((index + 1) * samplesPerColumn))
    )
    let selected = columns[start] || null
    for (let cursor = start; cursor < end; cursor++) {
      const candidate = columns[cursor]
      if (!candidate) continue
      if (!selected || (candidate.backHeight || 0) >= (selected.backHeight || 0)) {
        selected = candidate
      }
    }
    if (!selected) continue

    const backHeight = Math.max(0, Number(selected.backHeight) || 0)
    const frontHeight = Math.max(0, Number(selected.frontHeight) || 0)
    const x = Math.min(width - drawWidth, index * spacing)

    if (backHeight > 0) {
      const backPixelHeight = Math.max(1, backHeight * scaleY)
      ctx.fillStyle = formatSaturatedWaveformRgb({
        r: selected.backColorR || 0,
        g: selected.backColorG || 0,
        b: selected.backColorB || 0
      })
      ctx.fillRect(x, height - backPixelHeight, drawWidth, backPixelHeight)
    }

    if (frontHeight > 0) {
      const frontPixelHeight = Math.max(1, frontHeight * scaleY)
      ctx.fillStyle = formatSaturatedWaveformRgb({
        r: selected.frontColorR || 0,
        g: selected.frontColorG || 0,
        b: selected.frontColorB || 0
      })
      ctx.fillRect(x, height - frontPixelHeight, drawWidth, frontPixelHeight)
    }
  }
}

const drawWaveform = () => {
  const track = trackRef.value
  const canvas = canvasRef.value
  if (!track || !canvas) return

  const width = Math.max(1, track.clientWidth)
  const height = Math.max(1, track.clientHeight)
  trackWidth.value = width
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  resizeCanvas(canvas, ctx, width, height)

  if (pioneerPreviewData.value) {
    drawPioneerPreviewWaveform(ctx, width, height, pioneerPreviewData.value)
    return
  }

  if (seratoOverviewData.value) {
    drawSongListSeratoOverview(ctx, width, height, seratoOverviewData.value, 0, 'transparent', {
      isHalf: useHalfWaveform(),
      themeVariant: resolveWaveformTimelineTickThemeVariant(runtime.setting?.themeMode)
    })
    return
  }

  if (externalOverviewData.value) {
    drawSongListCompactVisualWaveform(ctx, width, height, externalOverviewData.value, {
      isHalf: useHalfWaveform(),
      playedPercent: 0,
      progressColor: 'transparent',
      themeVariant: resolveWaveformTimelineTickThemeVariant(runtime.setting?.themeMode)
    })
    return
  }

  if (displayWaveformData.value) {
    drawCompactVisualWaveform(ctx, {
      width,
      height,
      data: displayWaveformData.value,
      rangeStartSec: 0,
      rangeDurationSec: Math.max(0.0001, Number(displayWaveformData.value.duration) || 0),
      showDetailHighlights: false,
      showCenterLine: false,
      waveformLayout: useHalfWaveform() ? 'top-half' : 'full'
    })
    return
  }

  drawTimelineTicks(ctx, width, height)
}

const loadWaveform = async () => {
  const currentSong = props.song
  const currentToken = ++loadToken
  compactVisualData.value = null
  pioneerPreviewData.value = null
  seratoOverviewData.value = null
  externalOverviewData.value = null
  clearCanvas()

  const filePath = String(currentSong?.filePath || '').trim()
  if (!filePath) return

  const externalKind = currentSong?.externalLibraryKind
  const externalWaveformSource = resolveSongExternalWaveformSource(currentSong, {
    rootPath: runtime.pioneerDeviceLibrary.selectedSourceRootPath,
    sourceKind: runtime.pioneerDeviceLibrary.selectedSourceKind || undefined
  })
  if (externalKind || externalWaveformSource) {
    const manualOverview = await loadWaveformGlobalOverviewData(filePath, undefined, true).catch(
      () => null
    )
    if (currentToken !== loadToken) return
    if (manualOverview) {
      compactVisualData.value = manualOverview
      drawWaveform()
      return
    }
  }
  if (externalKind) {
    const sourcePath = String(
      currentSong?.externalWaveformRootPath ||
        (runtime.externalDjLibrary.selectedKind === externalKind
          ? runtime.externalDjLibrary.selectedSourcePath
          : '') ||
        ''
    ).trim()
    if (sourcePath) {
      const entries = await loadExternalLibraryOverviews(externalKind, sourcePath, [filePath])
      if (currentToken !== loadToken) return
      const entry = entries.get(filePath)
      if (entry?.kind === 'serato') seratoOverviewData.value = entry.data
      if (entry?.kind === 'compactVisual') externalOverviewData.value = entry.data
    }
    drawWaveform()
    return
  }

  if (externalWaveformSource) {
    try {
      const response = (await window.electron.ipcRenderer.invoke(
        getRekordboxPreviewWaveformRequestChannel(externalWaveformSource.sourceKind),
        externalWaveformSource.rootPath,
        [externalWaveformSource.analyzePath]
      )) as PioneerPreviewWaveformResponse | null

      if (currentToken !== loadToken) return
      const preview =
        response?.items?.find((item) =>
          sameRendererFilePath(item.analyzePath, externalWaveformSource.analyzePath)
        )?.data ?? null
      if (preview) {
        pioneerPreviewData.value = preview
        drawWaveform()
        return
      }
    } catch {}
    drawWaveform()
    return
  }

  // Normal file libraries still use FRKB's cached overview and may queue its analysis.
  const globalOverview = await loadWaveformGlobalOverviewData(filePath).catch(() => null)
  if (currentToken !== loadToken) return
  if (globalOverview) {
    compactVisualData.value = globalOverview
    drawWaveform()
    return
  }

  drawWaveform()
}

watch(
  [
    () => props.song?.filePath ?? '',
    () => props.song?.externalLibraryKind ?? '',
    () => props.song?.externalAnalyzePath ?? props.song?.pioneerAnalyzePath ?? '',
    () => props.song?.externalWaveformRootPath ?? props.song?.pioneerDeviceRootPath ?? ''
  ],
  () => {
    cancelScrubbing()
    void loadWaveform()
  },
  { immediate: true }
)

watch(
  () => runtime.setting?.waveformMode,
  () => {
    drawWaveform()
  }
)

watch(
  () => runtime.setting?.themeMode,
  () => {
    drawWaveform()
  }
)

watch(
  () => [Number(props.currentSeconds) || 0, totalSeconds.value] as const,
  () => {
    if (
      displayWaveformData.value ||
      pioneerPreviewData.value ||
      seratoOverviewData.value ||
      externalOverviewData.value
    )
      return
    drawWaveform()
  }
)

watch(
  overviewEditClips,
  () => {
    cancelScrubbing()
    drawWaveform()
  },
  { deep: true }
)

const handleSongWaveformUpdated = (_event: unknown, payload: { filePath?: string }) => {
  const filePath = String(payload?.filePath || '').trim()
  const song = props.song
  const currentSongFilePath = String(song?.filePath || '').trim()
  if (!filePath || !currentSongFilePath) return
  if (!isSameHorizontalBrowseSongFilePath(filePath, currentSongFilePath)) return
  if (song?.externalLibraryKind || resolveSongExternalWaveformSource(song)) {
    void loadWaveformGlobalOverviewData(filePath, undefined, true)
      .then((manualOverview) => {
        if (
          !manualOverview ||
          !isSameHorizontalBrowseSongFilePath(props.song?.filePath, filePath)
        ) {
          return
        }
        compactVisualData.value = manualOverview
        pioneerPreviewData.value = null
        seratoOverviewData.value = null
        externalOverviewData.value = null
        drawWaveform()
      })
      .catch(() => undefined)
    return
  }
  void loadWaveform()
}

onMounted(() => {
  if (trackRef.value) {
    resizeObserver = new ResizeObserver(() => {
      drawWaveform()
    })
    resizeObserver.observe(trackRef.value)
  }
  if (typeof MutationObserver !== 'undefined') {
    const targets = [
      document.documentElement,
      document.body,
      document.getElementById('app')
    ].filter((target): target is HTMLElement => Boolean(target))
    themeClassObserver = new MutationObserver(() => drawWaveform())
    for (const target of targets) {
      themeClassObserver.observe(target, { attributes: true, attributeFilter: ['class'] })
    }
  }
  window.electron.ipcRenderer.on('song-waveform-updated', handleSongWaveformUpdated)
  drawWaveform()
})

onUnmounted(() => {
  loadToken += 1
  cancelScrubbing()
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
  if (themeClassObserver) {
    themeClassObserver.disconnect()
    themeClassObserver = null
  }
  window.electron.ipcRenderer.removeListener('song-waveform-updated', handleSongWaveformUpdated)
})
</script>

<template>
  <div
    class="overview-waveform"
    :class="{ 'is-scrubbing': scrubbing }"
    @pointerdown.stop="handlePointerDown"
  >
    <div ref="trackRef" class="overview-waveform__track">
      <canvas ref="canvasRef" class="overview-waveform__canvas"></canvas>
      <div
        v-if="props.playbackRange?.visible"
        class="overview-waveform__playback-range"
        @pointerdown.stop
      >
        <PlaybackRangeHandles
          :model-value-start="props.playbackRange.startPercent"
          :model-value-end="props.playbackRange.endPercent"
          :container-width="trackWidth"
          enable-playback-range
          :waveform-show="!!props.song"
          :locked="props.playbackRange.locked"
          :locked-ranges="props.playbackRange.lockedRanges"
          @update:model-value-start="props.playbackRange.setStartPercent"
          @update:model-value-end="props.playbackRange.setEndPercent"
        />
      </div>
      <MemoryCueMarkersLayer
        :memory-cues="props.memoryCues || []"
        :visible-duration-sec="totalSeconds"
        show-loop-range
        :anchor="props.markerAnchor || 'top'"
        size="compact"
      />
      <HotCueMarkersLayer
        :hot-cues="props.hotCues || []"
        :visible-duration-sec="totalSeconds"
        show-loop-range
        :anchor="props.markerAnchor || 'top'"
        size="compact"
      />
      <div v-if="loopMaskStyle" class="overview-waveform__loop-mask" :style="loopMaskStyle"></div>
      <div
        v-for="region in audioEditInsertedStyles"
        :key="region.key"
        class="overview-waveform__audio-edit-insert"
        :style="region.style"
        aria-hidden="true"
      ></div>
      <div
        v-if="audioEditSelectionStyle"
        class="overview-waveform__audio-edit-selection"
        :style="audioEditSelectionStyle"
      ></div>
      <div
        v-if="audioEditPendingStartSec != null && totalSeconds > 0"
        class="overview-waveform__audio-edit-bound"
        :style="{ left: `${(Number(audioEditPendingStartSec) / totalSeconds) * 100}%` }"
      ></div>
      <div
        v-if="audioEditPendingEndSec != null && totalSeconds > 0"
        class="overview-waveform__audio-edit-bound"
        :style="{ left: `${(Number(audioEditPendingEndSec) / totalSeconds) * 100}%` }"
      ></div>
      <div
        v-if="playheadLeft !== null"
        class="overview-waveform__playhead"
        :style="{ left: playheadLeft }"
      ></div>
    </div>
    <PlayerStructureRail
      class="overview-waveform__structure"
      :song="props.song"
      :current-seconds="props.currentSeconds ?? 0"
      :duration-seconds="totalSeconds"
      :audio-edit-clips="overviewEditClips"
      @pointerdown.stop
      @seek-play="handleStructureSectionClick"
    />
  </div>
</template>

<style scoped lang="scss">
.overview-waveform {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-inline: var(--overview-waveform-side-inset, 10px);
  box-sizing: border-box;
  cursor: default;
  touch-action: pan-y;
  background: var(--shell-waveform-bg, var(--waveform-bg));
}

.overview-waveform__track {
  position: relative;
  flex: 1 1 auto;
  width: 100%;
  height: auto;
  min-width: 0;
  min-height: 0;
}

.overview-waveform__canvas {
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.overview-waveform__playback-range {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 12;
}

.overview-waveform__playback-range :deep(.manual-handle:not(.is-locked)) {
  pointer-events: auto;
}

.overview-waveform__structure {
  --structure-rail-bg: var(--shell-waveform-bg, var(--waveform-bg));
  z-index: 2;
}

.overview-waveform__loop-mask {
  position: absolute;
  top: 0;
  bottom: 0;
  background: color-mix(in srgb, var(--shell-cue-accent, #d98921) 28%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--shell-cue-accent, #d98921) 44%, transparent);
  pointer-events: none;
}

.overview-waveform__audio-edit-insert {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 7;
  background: color-mix(in srgb, var(--shell-cue-accent, #d98921) 28%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--shell-cue-accent, #d98921) 44%, transparent);
  pointer-events: none;
}

.overview-waveform__audio-edit-selection {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 8;
  background: color-mix(in srgb, var(--accent) 28%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 44%, transparent);
  pointer-events: none;
}

.overview-waveform__audio-edit-bound {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 9;
  width: 2px;
  background: color-mix(in srgb, var(--accent) 80%, #fff);
  pointer-events: none;
  transform: translateX(-1px);
}

.overview-waveform__playhead {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--shell-playhead-bg);
  pointer-events: none;
}
</style>
