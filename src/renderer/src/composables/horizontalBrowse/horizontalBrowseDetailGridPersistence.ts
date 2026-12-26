import type { Ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { SongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import {
  PREVIEW_DOWNBEAT_BEAT_INTERVAL,
  PREVIEW_BPM_TAP_RESET_MS,
  normalizeBeatOffset
} from '@renderer/components/MixtapeBeatAlignDialog.constants'
import { buildHorizontalBrowseRawWaveformGridSignature } from '@renderer/composables/horizontalBrowse/horizontalBrowseRawWaveformGridSignature'
import {
  createSongBeatGridMapV2FromFixedGrid,
  normalizeSongBeatGridMapV2,
  projectSongBeatGridMapV2ToFixedGrid
} from '@shared/songBeatGridMapV2'
import { isRekordboxExternalPlaybackSource } from '@renderer/utils/rekordboxExternalSource'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { toIpcCloneablePayload } from '@renderer/utils/ipcCloneablePayload'

export const writeHorizontalBrowseBeatGrid = (
  filePath: string,
  beatGridMap: SongBeatGridMapV2 | null,
  rebuildWaveform: boolean,
  timeBasisOffsetMs?: number
) =>
  window.electron.ipcRenderer.invoke(
    'mixtape:update-grid-definition',
    toIpcCloneablePayload({
      filePath,
      beatGridMap,
      ...(timeBasisOffsetMs !== undefined ? { timeBasisOffsetMs } : {}),
      enqueueAnalysis: !rebuildWaveform,
      rebuildWaveform
    })
  )

type HorizontalBrowseDetailGridPersistenceParams = {
  song: () => ISongInfo | null
  previewBpm: Ref<number>
  previewFirstBeatMs: Ref<number>
  previewDownbeatBeatOffset: Ref<number>
  previewTimeBasisOffsetMs: Ref<number>
  previewBeatGridMap?: Ref<SongBeatGridMapV2 | null>
  resolvePreviewDurationSec?: () => number
  bpmTapTimestamps: Ref<number[]>
  deferPersistToDisk?: () => boolean
  onDirtyChange?: (dirty: boolean) => void
  resolvePersistBeatGridMap?: () => SongBeatGridMapV2 | null
}

export const createHorizontalBrowseDetailGridPersistence = (
  params: HorizontalBrowseDetailGridPersistenceParams
) => {
  let persistTimer: ReturnType<typeof setTimeout> | null = null
  let bpmTapResetTimer: ReturnType<typeof setTimeout> | null = null
  let pendingLocalGridSignature = ''
  let pendingLocalGridStartedAt = 0
  let unsavedGridDraft = false
  const PENDING_LOCAL_GRID_SYNC_HOLD_MS = 5000

  const clearPersistTimer = () => {
    if (!persistTimer) return
    clearTimeout(persistTimer)
    persistTimer = null
  }

  const clearBpmTapResetTimer = () => {
    if (!bpmTapResetTimer) return
    clearTimeout(bpmTapResetTimer)
    bpmTapResetTimer = null
  }

  const buildPreviewGridSignature = () => {
    const projection = projectSongBeatGridMapV2ToFixedGrid(params.previewBeatGridMap?.value)
    return buildHorizontalBrowseRawWaveformGridSignature({
      bpm: projection?.bpm ?? params.previewBpm.value,
      firstBeatMs: projection?.firstBeatMs ?? params.previewFirstBeatMs.value,
      downbeatBeatOffset: projection?.downbeatBeatOffset ?? params.previewDownbeatBeatOffset.value,
      timeBasisOffsetMs: params.previewTimeBasisOffsetMs.value,
      beatGridMapSignature: params.previewBeatGridMap?.value?.signature
    })
  }

  const buildSongGridSignature = () => {
    const song = params.song()
    const projection = projectSongBeatGridMapV2ToFixedGrid(song?.beatGridMap)
    return buildHorizontalBrowseRawWaveformGridSignature({
      bpm: projection?.bpm ?? song?.bpm,
      firstBeatMs: projection?.firstBeatMs ?? song?.firstBeatMs,
      downbeatBeatOffset: projection?.downbeatBeatOffset ?? song?.downbeatBeatOffset,
      timeBasisOffsetMs: song?.timeBasisOffsetMs,
      beatGridMapSignature: song?.beatGridMap?.signature
    })
  }

  const resetPreviewBpmTap = () => {
    clearBpmTapResetTimer()
    params.bpmTapTimestamps.value = []
  }

  const schedulePreviewBpmTapReset = () => {
    clearBpmTapResetTimer()
    bpmTapResetTimer = setTimeout(() => {
      bpmTapResetTimer = null
      params.bpmTapTimestamps.value = []
    }, PREVIEW_BPM_TAP_RESET_MS)
  }

  const persistGridDefinition = async (filePathOverride?: string) => {
    clearPersistTimer()
    const song = params.song()
    if (isRekordboxExternalPlaybackSource('', song)) return
    const filePath = String(filePathOverride || song?.filePath || '').trim()
    if (!filePath) return
    pendingLocalGridSignature = buildPreviewGridSignature()
    pendingLocalGridStartedAt = Date.now()
    if (!filePathOverride && params.deferPersistToDisk?.()) {
      unsavedGridDraft = pendingLocalGridSignature !== buildSongGridSignature()
      params.onDirtyChange?.(unsavedGridDraft)
      return
    }
    const previewBeatGridMap = normalizeSongBeatGridMapV2(
      params.resolvePersistBeatGridMap?.() ?? params.previewBeatGridMap?.value,
      {
        durationSec: params.resolvePreviewDurationSec?.(),
        allowSingleClip: true
      }
    )
    const beatGridProjection = projectSongBeatGridMapV2ToFixedGrid(previewBeatGridMap)
    const firstBeatMs = Number(params.previewFirstBeatMs.value)
    const fallbackBpm = Number(params.previewBpm.value) || 0
    const fallbackFirstBeatMs = Number.isFinite(firstBeatMs) ? firstBeatMs : 0
    const fallbackDownbeatBeatOffset = normalizeBeatOffset(
      params.previewDownbeatBeatOffset.value,
      PREVIEW_DOWNBEAT_BEAT_INTERVAL
    )
    const beatGridMap =
      previewBeatGridMap ??
      createSongBeatGridMapV2FromFixedGrid({
        bpm: beatGridProjection?.bpm ?? fallbackBpm,
        firstBeatMs: beatGridProjection?.firstBeatMs ?? fallbackFirstBeatMs,
        downbeatBeatOffset: beatGridProjection?.downbeatBeatOffset ?? fallbackDownbeatBeatOffset,
        source: 'manual'
      })
    if (!beatGridMap) {
      if (filePathOverride) throw new Error('Missing beat grid for save')
      return
    }
    const submittedSignature = pendingLocalGridSignature
    try {
      await writeHorizontalBrowseBeatGrid(filePath, beatGridMap, Boolean(filePathOverride))
      if (
        sameRendererFilePath(params.song()?.filePath, song?.filePath) &&
        buildPreviewGridSignature() === submittedSignature
      ) {
        unsavedGridDraft = false
        params.onDirtyChange?.(false)
      }
    } catch (error) {
      console.error('[horizontal-browse] persist grid definition failed', error)
      if (filePathOverride) throw error
    }
  }

  const schedulePersistGridDefinition = () => {
    clearPersistTimer()
    pendingLocalGridSignature = buildPreviewGridSignature()
    pendingLocalGridStartedAt = Date.now()
    const dirty = pendingLocalGridSignature !== buildSongGridSignature()
    unsavedGridDraft = dirty && params.deferPersistToDisk?.() === true
    params.onDirtyChange?.(dirty)
    if (params.deferPersistToDisk?.()) return
    persistTimer = setTimeout(() => {
      persistTimer = null
      void persistGridDefinition()
    }, 120)
  }

  const shouldDeferSongGridSync = (songGridSignature = buildSongGridSignature()) => {
    if (!pendingLocalGridSignature) return false
    if (songGridSignature !== pendingLocalGridSignature) {
      if (
        unsavedGridDraft ||
        Date.now() - pendingLocalGridStartedAt <= PENDING_LOCAL_GRID_SYNC_HOLD_MS
      ) {
        return true
      }
      pendingLocalGridSignature = ''
      pendingLocalGridStartedAt = 0
      return true
    }
    pendingLocalGridSignature = ''
    pendingLocalGridStartedAt = 0
    return false
  }

  return {
    buildPreviewGridSignature,
    buildSongGridSignature,
    clearPendingLocalGridSignature: () => {
      unsavedGridDraft = false
      pendingLocalGridSignature = ''
      pendingLocalGridStartedAt = 0
    },
    clearPersistTimer,
    clearBpmTapResetTimer,
    resetPreviewBpmTap,
    schedulePreviewBpmTapReset,
    persistGridDefinition,
    schedulePersistGridDefinition,
    shouldDeferSongGridSync,
    resolvePreviewGridDirty: () => buildPreviewGridSignature() !== buildSongGridSignature()
  }
}
