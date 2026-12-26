<script setup lang="ts">
import { songDurationSecondsOrZero } from '@shared/songDuration'
import { CUE_TEMPLATE_SOURCE } from '@shared/cueGenerator'
import { loadExternalLibraryOverviews } from '@renderer/utils/externalLibraryWaveform'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'

import { computed, inject, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { deckCuePreviewsKey } from '@renderer/composables/horizontalBrowse/useDeckCuePreview'
import HorizontalBrowseDropMarkers from './HorizontalBrowseDropMarkers.vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import type {
  IPioneerPreviewWaveformData,
  ISongHotCue,
  ISongInfo,
  ISongMemoryCue
} from 'src/types/globals'
import HotCueMarkersLayer from '@renderer/components/HotCueMarkersLayer.vue'
import MemoryCueMarkersLayer from '@renderer/components/MemoryCueMarkersLayer.vue'
import PlayerStructureRail from '@renderer/pages/modules/songPlayer/PlayerStructureRail.vue'
import { isSameHorizontalBrowseSongFilePath } from '@renderer/composables/horizontalBrowse/horizontalBrowseShellSongs'
import {
  getRekordboxPreviewWaveformRequestChannel,
  resolveSongExternalWaveformSource
} from '@renderer/utils/rekordboxExternalSource'
import type { WaveformGlobalOverviewData } from '@shared/waveformSurfaceCache'
import type { WaveformListPreviewData } from '@shared/waveformSurfaceCache'
import type { SeratoWaveformOverviewData } from '@shared/seratoWaveformOverview'
import { drawStoredOverview } from '@renderer/components/rekordboxWaveformRenderer'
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
import { resolveUsableSongStructure } from '@shared/songStructure'
import { useHorizontalBrowsePhraseTimeline } from '@renderer/composables/horizontalBrowse/horizontalBrowsePhraseTimeline'
import {
  resolveAudioEditPlanDuration,
  type AudioEditClip,
  type AudioEditRange
} from '@shared/audioEditTimeline'
import { remapAudioEditOverviewWaveform } from '@renderer/composables/horizontalBrowse/audioEditCompactWaveform'

const props = defineProps<{
  deck?: 'top' | 'bottom'
  song?: ISongInfo | null
  /** Static overview with the supplied markers, independent of deck playback. */
  preview?: Partial<ISongInfo>
  currentSeconds?: number
  durationSeconds?: number
  cueSeconds?: number
  hotCues?: ISongHotCue[]
  memoryCues?: ISongMemoryCue[]
  markerAnchor?: 'top' | 'bottom'
  loopRange?: { startSec: number; endSec: number } | null
  sectionSeekMode?: 'seek' | 'seek-play'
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
type OverviewWaveform =
  | { kind: 'globalOverview'; data: WaveformGlobalOverviewData }
  | { kind: 'rekordbox'; data: IPioneerPreviewWaveformData }
  | { kind: 'serato'; data: SeratoWaveformOverviewData }
  | { kind: 'compactVisual'; data: WaveformListPreviewData }

const loadedWaveform = shallowRef<OverviewWaveform | null>(null)
const source = computed(() => props.preview ?? props.song)
const scrubbing = ref(false)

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

const normalizedStructure = computed(() => resolveUsableSongStructure(props.song))

const overviewEditClips = computed(() =>
  props.audioEditHasEdits && props.audioEditClips?.length ? props.audioEditClips : undefined
)
const displayWaveformData = computed(() => {
  const waveform = loadedWaveform.value
  if (waveform?.kind !== 'globalOverview') return null
  return overviewEditClips.value
    ? remapAudioEditOverviewWaveform(waveform.data, overviewEditClips.value)
    : waveform.data
})

const totalSeconds = computed(() => {
  const editDuration = overviewEditClips.value
    ? resolveAudioEditPlanDuration(overviewEditClips.value)
    : 0
  return (
    editDuration ||
    resolvePositiveSeconds(displayWaveformData.value?.duration) ||
    resolvePositiveSeconds(props.durationSeconds) ||
    songDurationSecondsOrZero(source.value?.duration) ||
    normalizedStructure.value?.durationSec ||
    0
  )
})

const phraseTimeline = useHorizontalBrowsePhraseTimeline({
  song: () => props.song ?? null,
  durationSeconds: () => totalSeconds.value,
  audioEditClips: () => overviewEditClips.value
})

const playheadLeft = computed(() => {
  if (!props.song || totalSeconds.value <= 0) return null
  const current = Number(props.currentSeconds)
  const ratio = Number.isFinite(current)
    ? Math.max(0, Math.min(1, current / totalSeconds.value))
    : 0
  return `${ratio * 100}%`
})

const cueMarkerLeft = computed(() => {
  if (!props.song || totalSeconds.value <= 0) return null
  if (props.cueSeconds == null || !Number.isFinite(props.cueSeconds) || props.cueSeconds < 0) {
    return null
  }
  const ratio = Math.max(0, Math.min(1, props.cueSeconds / totalSeconds.value))
  return `${ratio * 100}%`
})

const cueMarkerAnchor = computed<'top' | 'bottom'>(() =>
  (props.markerAnchor || 'top') === 'top' ? 'bottom' : 'top'
)

const resolveRangeStyle = (range: AudioEditRange | null | undefined) => {
  const duration = totalSeconds.value
  if (!range || duration <= 0) return null
  if (!Number.isFinite(range.startSec) || !Number.isFinite(range.endSec)) return null
  const startSec = Math.max(0, range.startSec)
  const endSec = Math.min(duration, range.endSec)
  if (endSec <= startSec) return null
  return {
    left: `${(startSec / duration) * 100}%`,
    width: `${((endSec - startSec) / duration) * 100}%`
  }
}

const loopMaskStyle = computed(() => resolveRangeStyle(props.loopRange))
const audioEditSelectionStyle = computed(() => resolveRangeStyle(props.audioEditSelection))
const audioEditInsertedStyles = computed(() =>
  (props.audioEditInsertedRanges ?? []).flatMap((range, index) => {
    const style = resolveRangeStyle(range)
    return style ? [{ key: `${range.startSec}-${range.endSec}-${index}`, style }] : []
  })
)

const resolveBoundPosition = (sec: number | null | undefined) => {
  const duration = totalSeconds.value
  if (sec == null || !Number.isFinite(sec) || duration <= 0 || sec < 0 || sec > duration) {
    return null
  }
  return `${(sec / duration) * 100}%`
}
const audioEditStartPosition = computed(() => resolveBoundPosition(props.audioEditPendingStartSec))
const audioEditEndPosition = computed(() => resolveBoundPosition(props.audioEditPendingEndSec))

const previews = inject(deckCuePreviewsKey, null)
const cuePreview = computed(() =>
  props.deck && previews?.[props.deck].opened ? previews[props.deck] : null
)
const dropActionHint = (startSec: number, name: string) =>
  t(cuePreview.value?.hasDrop(startSec) ? 'deckCues.removeAt' : 'deckCues.addAt', { name })

const handleStructureSectionClick = (startSec: number) => {
  if (cuePreview.value) {
    cuePreview.value.toggleDrop(startSec)
    return
  }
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
  if (
    event.pointerType === 'mouse' &&
    typeof event.buttons === 'number' &&
    (event.buttons & 1) === 0
  ) {
    cancelScrubbing()
    return
  }
  const seconds = resolveSeekSecondsByClientX(event.clientX)
  if (seconds === null) return
  scheduleSeek(seconds)
}

const cancelScrubbing = () => {
  const prevPointerId = activeScrubPointerId
  scrubbing.value = false
  activeScrubPointerId = null
  const track = trackRef.value
  if (track && prevPointerId !== null) {
    try {
      if (track.hasPointerCapture?.(prevPointerId)) {
        track.releasePointerCapture(prevPointerId)
      }
    } catch {}
  }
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
  try {
    trackRef.value?.setPointerCapture?.(event.pointerId)
  } catch {}
  scheduleSeek(seconds, true)
  window.addEventListener('pointermove', handlePointerMove, { passive: true })
  window.addEventListener('pointerup', handlePointerUp, { passive: true })
  window.addEventListener('pointercancel', handlePointerCancel, { passive: true })
  window.addEventListener('blur', cancelScrubbing)
}

const handlePointerDown = (event: PointerEvent) => {
  if (
    scrubbing.value ||
    event.isPrimary === false ||
    event.button !== 0 ||
    !props.song ||
    totalSeconds.value <= 0
  )
    return
  beginScrubbing(event)
  event.preventDefault()
}

const handleTrackKeydown = (event: KeyboardEvent) => {
  if (
    !props.song ||
    totalSeconds.value <= 0 ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    trackRef.value?.blur()
    return
  }
  const duration = totalSeconds.value
  const current = Math.max(0, Math.min(duration, Number(props.currentSeconds) || 0))
  const step = Math.max(1, duration * (event.shiftKey ? 0.05 : 0.02))
  let nextSec: number | null = null
  if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
    nextSec = Math.max(0, current - step)
  } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
    nextSec = Math.min(duration, current + step)
  } else if (event.key === 'PageDown') {
    nextSec = Math.max(0, current - duration * 0.1)
  } else if (event.key === 'PageUp') {
    nextSec = Math.min(duration, current + duration * 0.1)
  } else if (event.key === 'Home') {
    nextSec = 0
  } else if (event.key === 'End') {
    nextSec = duration
  }
  if (nextSec === null) return
  event.preventDefault()
  event.stopPropagation()
  scheduleSeek(nextSec, true)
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
  if (!source.value || totalSeconds.value <= 0) {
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
      playedPercent: (Number(props.currentSeconds) || 0) / totalSeconds.value
    }
  )
}

const drawWaveform = () => {
  const track = trackRef.value
  const canvas = canvasRef.value
  if (!track || !canvas) return

  const width = Math.max(1, track.clientWidth)
  const height = Math.max(1, track.clientHeight)
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  resizeCanvas(canvas, ctx, width, height)

  const waveform = loadedWaveform.value
  if (waveform?.kind === 'rekordbox') {
    drawStoredOverview(
      ctx,
      width,
      height,
      waveform.data,
      resolveWaveformTimelineTickThemeVariant(runtime.setting?.themeMode)
    )
    return
  }

  if (waveform?.kind === 'serato') {
    drawSongListSeratoOverview(ctx, width, height, waveform.data, 0, 'transparent', {
      isHalf: useHalfWaveform(),
      themeVariant: resolveWaveformTimelineTickThemeVariant(runtime.setting?.themeMode)
    })
    return
  }

  if (waveform?.kind === 'compactVisual') {
    drawSongListCompactVisualWaveform(ctx, width, height, waveform.data, {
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
      waveformLayout: useHalfWaveform() ? 'top-half' : 'full',
      themeVariant: resolveWaveformTimelineTickThemeVariant(runtime.setting?.themeMode)
    })
    return
  }

  drawTimelineTicks(ctx, width, height)
}

const overviewFilePath = computed(() => String(source.value?.filePath || '').trim())
const previewListRoot = computed(() => props.preview?.waveformPreviewListRoot || undefined)
const externalKind = computed(() => source.value?.externalLibraryKind)
const externalRootPath = computed(() => {
  const libraryKind = externalKind.value
  if (!libraryKind) return ''
  if (props.preview) return props.preview.externalWaveformRootPath?.trim() || ''
  const activeLibrary = runtime.externalDjLibrary
  const selectedPath =
    activeLibrary.selectedKind === libraryKind ? activeLibrary.selectedSourcePath : ''
  return String(props.song?.externalWaveformRootPath || selectedPath || '').trim()
})
const rekordboxOverviewSource = computed(() => {
  if (externalKind.value) return null
  if (props.preview) return resolveSongExternalWaveformSource(props.preview)
  return resolveSongExternalWaveformSource(props.song, {
    rootPath: runtime.pioneerDeviceLibrary.selectedSourceRootPath,
    sourceKind: runtime.pioneerDeviceLibrary.selectedSourceKind || undefined
  })
})

const readOverviewWaveform = async (isCurrent: () => boolean): Promise<OverviewWaveform | null> => {
  const filePath = overviewFilePath.value
  const libraryKind = externalKind.value
  const libraryRoot = externalRootPath.value
  const rekordbox = rekordboxOverviewSource.value
  if (!filePath) return null

  const external = Boolean(libraryKind || rekordbox)
  const overview = await loadWaveformGlobalOverviewData(
    filePath,
    previewListRoot.value,
    external
  ).catch(() => null)
  if (!isCurrent()) return null
  if (overview) return { kind: 'globalOverview', data: overview }

  if (libraryKind) {
    if (!libraryRoot) return null
    const entries = await loadExternalLibraryOverviews(libraryKind, libraryRoot, [filePath])
    return entries.get(filePath) ?? null
  }
  if (!rekordbox) return null
  const response = (await window.electron.ipcRenderer.invoke(
    getRekordboxPreviewWaveformRequestChannel(rekordbox.sourceKind),
    rekordbox.rootPath,
    [rekordbox.analyzePath],
    runtime.setting.rekordboxWaveformStyle
  )) as PioneerPreviewWaveformResponse | null
  const preview = response?.items?.find((item) =>
    sameRendererFilePath(item.analyzePath, rekordbox.analyzePath)
  )?.data
  return preview ? { kind: 'rekordbox', data: preview } : null
}

const loadWaveform = async (refresh = false) => {
  const token = ++loadToken
  const isCurrent = () => token === loadToken
  if (!refresh) {
    loadedWaveform.value = null
    drawWaveform()
  }
  const result = await readOverviewWaveform(isCurrent).catch(() => null)
  if (!isCurrent() || (refresh && !result)) return
  loadedWaveform.value = result
  drawWaveform()
}

watch(
  [
    overviewFilePath,
    previewListRoot,
    externalKind,
    externalRootPath,
    () => rekordboxOverviewSource.value?.sourceKind,
    () => rekordboxOverviewSource.value?.rootPath,
    () => rekordboxOverviewSource.value?.analyzePath
  ],
  () => {
    cancelScrubbing()
    void loadWaveform()
  },
  { immediate: true }
)

watch(
  () => runtime.setting.rekordboxWaveformStyle,
  () => {
    const source = rekordboxOverviewSource.value
    if (source && !source.analyzePath.startsWith('engine-dj/')) void loadWaveform(true)
  }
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
    if (!loadedWaveform.value) drawWaveform()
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
  if (!isSameHorizontalBrowseSongFilePath(filePath, overviewFilePath.value)) return
  void loadWaveform(true)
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
  <div v-if="preview" class="overview-waveform is-preview" aria-hidden="true">
    <div ref="trackRef" class="overview-waveform__track">
      <canvas ref="canvasRef" class="overview-waveform__canvas"></canvas>
      <HotCueMarkersLayer
        :hot-cues="preview.hotCues"
        :visible-duration-sec="totalSeconds"
        show-loop-range
        anchor="top"
        size="compact"
      />
      <MemoryCueMarkersLayer
        :memory-cues="preview.memoryCues"
        :visible-duration-sec="totalSeconds"
        show-loop-range
        anchor="bottom"
        size="compact"
      />
      <span v-if="!loadedWaveform && !totalSeconds" class="preview-empty">
        {{ t('tracks.waveformPreviewUnavailable') }}
      </span>
    </div>
  </div>
  <div
    v-else
    class="overview-waveform"
    :class="{
      'is-scrubbing': scrubbing,
      'is-interactive': Boolean(props.song) && totalSeconds > 0
    }"
    @pointerdown.stop="handlePointerDown"
  >
    <div
      ref="trackRef"
      class="overview-waveform__track"
      role="slider"
      :tabindex="props.song && totalSeconds > 0 ? 0 : -1"
      :aria-label="
        props.song
          ? props.song.title || props.song.fileName || t('player.playbackProgress')
          : t('player.playbackProgress')
      "
      :aria-valuemin="0"
      :aria-valuemax="Math.round(totalSeconds)"
      :aria-valuenow="
        Math.round(Math.max(0, Math.min(totalSeconds, Number(props.currentSeconds) || 0)))
      "
      @keydown="handleTrackKeydown"
      @lostpointercapture="cancelScrubbing"
    >
      <canvas ref="canvasRef" class="overview-waveform__canvas"></canvas>
      <HorizontalBrowseDropMarkers
        v-if="cuePreview"
        :preview="cuePreview"
        :duration="totalSeconds"
      />
      <MemoryCueMarkersLayer
        :memory-cues="props.memoryCues || []"
        :preview-source="cuePreview ? CUE_TEMPLATE_SOURCE : undefined"
        :offset-px="cuePreview && props.hotCues?.length ? 13 : 0"
        :clickable="!!cuePreview"
        :visible-duration-sec="totalSeconds"
        show-loop-range
        :anchor="props.markerAnchor || 'top'"
        size="compact"
        @marker-click="cuePreview?.audition($event.sec)"
      />
      <HotCueMarkersLayer
        :hot-cues="props.hotCues || []"
        :preview-source="cuePreview ? CUE_TEMPLATE_SOURCE : undefined"
        :clickable="!!cuePreview"
        :visible-duration-sec="totalSeconds"
        show-loop-range
        :anchor="props.markerAnchor || 'top'"
        size="compact"
        @marker-click="cuePreview?.audition($event.sec)"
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
        v-if="audioEditStartPosition !== null"
        class="overview-waveform__line overview-waveform__audio-edit-bound"
        :style="{ '--overview-line-position': audioEditStartPosition }"
      ></div>
      <div
        v-if="audioEditEndPosition !== null"
        class="overview-waveform__line overview-waveform__audio-edit-bound"
        :style="{ '--overview-line-position': audioEditEndPosition }"
      ></div>
      <div
        v-if="cueMarkerLeft !== null"
        class="overview-waveform__cue"
        :class="
          cueMarkerAnchor === 'bottom'
            ? 'overview-waveform__cue--bottom'
            : 'overview-waveform__cue--top'
        "
        :style="{ left: cueMarkerLeft }"
        aria-hidden="true"
      >
        <span class="overview-waveform__cue-line"></span>
        <svg
          class="overview-waveform__cue-triangle"
          width="10"
          height="7"
          viewBox="0 0 10 7"
          aria-hidden="true"
        >
          <polygon
            :points="
              cueMarkerAnchor === 'bottom' ? '5,0.75 9.25,6.5 0.75,6.5' : '0.75,0.5 9.25,0.5 5,6.25'
            "
          />
        </svg>
      </div>
      <div
        v-if="playheadLeft !== null"
        class="overview-waveform__line overview-waveform__playhead"
        :style="{ '--overview-line-position': playheadLeft }"
      ></div>
    </div>
    <PlayerStructureRail
      class="overview-waveform__structure"
      :timeline="phraseTimeline"
      :action-hint="cuePreview ? dropActionHint : undefined"
      :song="props.song ?? null"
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

.overview-waveform.is-preview {
  padding: 1px 9px 7px;
  background: var(--waveform-bg);
  isolation: isolate;
  cursor: inherit;
  touch-action: auto;

  :deep(.memorycue-marker) {
    bottom: -6px;
    pointer-events: auto;
    filter: drop-shadow(0 0 1px var(--waveform-bg));
  }
  :deep(.memorycue-marker::after) {
    content: '';
    position: absolute;
    bottom: 100%;
    left: 50%;
    width: 1px;
    height: 6px;
    background: var(--memorycue-marker-color);
  }
  :deep(.hotcue-marker.is-compact .hotcue-marker__label) {
    font-size: 9px;
  }
  :deep(.hotcue-marker::before) {
    content: '';
    position: absolute;
    inset: 12px auto 0 0;
    width: 1px;
    background: var(--hotcue-marker-color);
    opacity: 0.8;
  }
  :deep(.hotcue-marker__loop.is-compact),
  :deep(.memorycue-marker__loop.is-compact) {
    min-width: 2px;
    height: auto;
    top: 12px;
    bottom: 0;
  }
}
.preview-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 12px;
  color: var(--text-weak);
}

.overview-waveform.is-interactive .overview-waveform__track {
  cursor: pointer;
}

.overview-waveform.is-scrubbing .overview-waveform__track {
  cursor: ew-resize;
}

.overview-waveform__track:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
  border-radius: 2px;
}

.overview-waveform__canvas {
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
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

.overview-waveform__line {
  position: absolute;
  top: 0;
  bottom: 0;
  left: clamp(0px, calc(var(--overview-line-position) - 1px), calc(100% - 2px));
  width: 2px;
  pointer-events: none;
}

.overview-waveform__audio-edit-bound {
  z-index: 9;
  background: color-mix(in srgb, var(--accent) 80%, #fff);
}

:global(.theme-light) .overview-waveform__audio-edit-bound {
  background: color-mix(in srgb, var(--accent) 88%, #0f172a);
}

.overview-waveform__cue {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 0;
  z-index: 6;
  pointer-events: none;
}

.overview-waveform__cue-line {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 1px;
  transform: translateX(-50%);
  background: color-mix(in srgb, var(--shell-cue-accent, #d98921) 82%, transparent);
}

.overview-waveform__cue-triangle {
  position: absolute;
  left: 0;
  display: block;
  overflow: visible;
  transform: translateX(-50%);

  polygon {
    fill: var(--shell-cue-accent, #d98921);
    stroke: var(--shell-waveform-bg, var(--waveform-bg));
    stroke-width: 1.8px;
    stroke-linejoin: round;
    paint-order: stroke fill;
  }
}

.overview-waveform__cue--bottom .overview-waveform__cue-triangle {
  bottom: 0;
}

.overview-waveform__cue--top .overview-waveform__cue-triangle {
  top: 0;
}

.overview-waveform__playhead {
  z-index: 10;
  background: var(--shell-playhead-bg, var(--waveform-playhead-needle));
}
</style>
