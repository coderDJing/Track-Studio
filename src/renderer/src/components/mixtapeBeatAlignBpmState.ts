import { computed, ref, type Ref } from 'vue'
import {
  createSongBeatGridMapV2FromFixedGrid,
  projectSongBeatGridMapV2ToFixedGrid,
  type SongBeatGridMapV2
} from '@shared/songBeatGridMapV2'
import {
  PREVIEW_BPM_MAX,
  PREVIEW_BPM_MIN,
  PREVIEW_BPM_TAP_MAX_COUNT,
  PREVIEW_BPM_TAP_MAX_DELTA_MS,
  PREVIEW_BPM_TAP_MIN_DELTA_MS,
  PREVIEW_BPM_TAP_RESET_MS,
  PREVIEW_DOWNBEAT_BEAT_INTERVAL,
  formatPreviewBpm,
  normalizeBeatOffset,
  normalizePreviewBpm,
  parsePreviewBpmInput
} from './MixtapeBeatAlignDialog.constants'

export function computeTappedPreviewBpm(timestamps: readonly number[]): number | null {
  if (timestamps.length < 2) return null
  const deltas: number[] = []
  for (let i = 1; i < timestamps.length; i += 1) {
    const delta = timestamps[i] - timestamps[i - 1]
    if (delta > PREVIEW_BPM_TAP_MIN_DELTA_MS && delta < PREVIEW_BPM_TAP_MAX_DELTA_MS) {
      deltas.push(delta)
    }
  }
  if (!deltas.length) return null
  const avgMs = deltas.reduce((sum, delta) => sum + delta, 0) / deltas.length
  if (!Number.isFinite(avgMs) || avgMs <= 0) return null
  return normalizePreviewBpm(60000 / avgMs)
}

export function computeOctaveScaledPreviewBpm(
  currentBpm: number,
  kind: 'half' | 'double'
): number | null {
  const numeric = Number(currentBpm)
  if (!Number.isFinite(numeric) || numeric <= 0) return null
  const raw = kind === 'half' ? numeric * 0.5 : numeric * 2
  if (raw < PREVIEW_BPM_MIN || raw > PREVIEW_BPM_MAX) return null
  const normalized = normalizePreviewBpm(raw)
  return Math.abs(normalized - numeric) >= 0.0001 ? normalized : null
}

export function buildSavedBeatGridMap(params: {
  previewBeatGridMap: SongBeatGridMapV2 | null
  previewBpm: number
  previewFirstBeatMs: number
  previewDownbeatBeatOffset: number
}): SongBeatGridMapV2 | null {
  const dynamicProjection = projectSongBeatGridMapV2ToFixedGrid(params.previewBeatGridMap)
  return (
    params.previewBeatGridMap ??
    createSongBeatGridMapV2FromFixedGrid({
      bpm: dynamicProjection?.bpm ?? normalizePreviewBpm(params.previewBpm),
      firstBeatMs:
        dynamicProjection?.firstBeatMs ??
        (Number.isFinite(Number(params.previewFirstBeatMs))
          ? Number(params.previewFirstBeatMs)
          : 0),
      downbeatBeatOffset:
        dynamicProjection?.downbeatBeatOffset ??
        normalizeBeatOffset(params.previewDownbeatBeatOffset, PREVIEW_DOWNBEAT_BEAT_INTERVAL),
      source: 'manual'
    })
  )
}

export function formatBeatAlignClockSec(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function useMixtapeBeatAlignBpmState(options: {
  getPropBpm: () => number
  getTrackTitle: () => string
  getTrackKey: () => string
  bpmLabel: () => string
  keyLabel: () => string
  canAdjustGrid: () => boolean
  applyDynamicBpm: (bpm: number) => boolean
}) {
  const previewBpm: Ref<number> = ref(128)
  const previewBpmInput: Ref<string> = ref('128.00')
  const bpmTapTimestamps: Ref<number[]> = ref([])
  let bpmTapResetTimer: ReturnType<typeof setTimeout> | null = null

  const bpmDisplay = computed(() => {
    const bpmValue = Number(previewBpm.value)
    if (!Number.isFinite(bpmValue) || bpmValue <= 0) return 'N/A'
    return formatPreviewBpm(bpmValue)
  })

  const trackKeyDisplay = computed(() => {
    const raw = String(options.getTrackKey() || '').trim()
    if (!raw) return ''
    return raw.toLowerCase() === 'o' ? '-' : raw
  })

  const trackMetaDisplay = computed(() => {
    const chunks = [`${options.bpmLabel()} ${bpmDisplay.value}`]
    if (trackKeyDisplay.value) {
      chunks.push(`${options.keyLabel()} ${trackKeyDisplay.value}`)
    }
    return chunks.join(' · ')
  })

  const trackNameTitle = computed(() => {
    const title = String(options.getTrackTitle() || '').trim()
    const meta = trackMetaDisplay.value
    if (!title) return meta
    return meta ? `${title} · ${meta}` : title
  })

  const clearBpmTapResetTimer = () => {
    if (!bpmTapResetTimer) return
    clearTimeout(bpmTapResetTimer)
    bpmTapResetTimer = null
  }

  const resetPreviewBpmTap = () => {
    clearBpmTapResetTimer()
    bpmTapTimestamps.value = []
  }

  const schedulePreviewBpmTapReset = () => {
    clearBpmTapResetTimer()
    bpmTapResetTimer = setTimeout(() => {
      bpmTapResetTimer = null
      bpmTapTimestamps.value = []
    }, PREVIEW_BPM_TAP_RESET_MS)
  }

  const syncPreviewBpmFromProps = () => {
    previewBpm.value = normalizePreviewBpm(options.getPropBpm())
    previewBpmInput.value = formatPreviewBpm(previewBpm.value)
    resetPreviewBpmTap()
  }

  const applyBpmValue = (nextBpm: number) => {
    const normalized = normalizePreviewBpm(nextBpm)
    if (options.applyDynamicBpm(normalized)) {
      resetPreviewBpmTap()
      return
    }
    previewBpm.value = normalized
    previewBpmInput.value = formatPreviewBpm(normalized)
    resetPreviewBpmTap()
  }

  const handlePreviewBpmInputUpdate = (value: string) => {
    const parsed = parsePreviewBpmInput(value)
    if (parsed === null) {
      previewBpmInput.value = formatPreviewBpm(previewBpm.value)
      return
    }
    applyBpmValue(parsed)
  }

  const handlePreviewBpmInputBlur = () => {
    previewBpmInput.value = formatPreviewBpm(previewBpm.value)
  }

  const handleScalePreviewDensity = (kind: 'half' | 'double') => {
    if (!options.canAdjustGrid()) return
    const scaled = computeOctaveScaledPreviewBpm(previewBpm.value, kind)
    if (scaled === null) return
    applyBpmValue(scaled)
  }

  const handlePreviewBpmTap = () => {
    if (!options.canAdjustGrid()) return
    const now = Date.now()
    const lastTap = bpmTapTimestamps.value[bpmTapTimestamps.value.length - 1]
    if (lastTap && now - lastTap > PREVIEW_BPM_TAP_RESET_MS) {
      bpmTapTimestamps.value = []
    }
    bpmTapTimestamps.value.push(now)
    if (bpmTapTimestamps.value.length > PREVIEW_BPM_TAP_MAX_COUNT) {
      bpmTapTimestamps.value = bpmTapTimestamps.value.slice(-PREVIEW_BPM_TAP_MAX_COUNT)
    }
    schedulePreviewBpmTapReset()
    const tapped = computeTappedPreviewBpm(bpmTapTimestamps.value)
    if (tapped === null) return
    if (options.applyDynamicBpm(tapped)) return
    previewBpm.value = tapped
    previewBpmInput.value = formatPreviewBpm(previewBpm.value)
  }

  return {
    previewBpm,
    previewBpmInput,
    bpmDisplay,
    trackKeyDisplay,
    trackMetaDisplay,
    trackNameTitle,
    resetPreviewBpmTap,
    syncPreviewBpmFromProps,
    handlePreviewBpmInputUpdate,
    handlePreviewBpmInputBlur,
    handleScalePreviewDensity,
    handlePreviewBpmTap
  }
}
