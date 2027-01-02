import { analyzeStructure } from '../../shared/songStructureEngine/analyze'
import { trackTempo } from '../../shared/songStructureEngine/beatGridInput'
import { analysisPcmBeats, usesAnalysisPcm } from '../services/structurePcmGrid'
import type { StructureKernels } from '../../shared/songStructureEngine/dspKernels'
import {
  projectStructure,
  structureAlgorithmVersion,
  structureFormatVersion,
  type ProjectedStructure,
  type StructureAttempt,
  structureIdentity
} from '../../shared/songStructureEngine/projection'
import {
  createSongBeatGridMapV2FromFixedGrid,
  type SongBeatGridMapV2
} from '../../shared/songBeatGridMapV2'

export interface StructureWorkerOptions {
  fileSize?: number
  fileMtimeMs?: number
  structureTrackBpm?: number
  analyzedTimeBasisOffsetMs?: number
  cachedBeatGridMap?: SongBeatGridMapV2
}

export type StructureBinding = StructureKernels & {
  decodeAudioFileNativePcm: typeof import('rust_package').decodeAudioFileNativePcm
  decodeStructureAudio(path: string): { samples: Int16Array; rate: number; channels: number }
}

interface GridResult {
  bpm?: number
  firstBeatMs?: number
  downbeatBeatOffset?: number
  bpmError?: string
}

export function analyzeWorkerStructure(
  filePath: string,
  options: StructureWorkerOptions,
  result: GridResult,
  dynamicMap: SongBeatGridMapV2 | null,
  attemptedDynamic: boolean,
  binding: () => StructureBinding
): {
  songStructure?: ProjectedStructure
  structureAttempt?: StructureAttempt
  structureBeatGridMap?: SongBeatGridMapV2
  songStructureError?: string
} {
  const { fileSize, fileMtimeMs, analyzedTimeBasisOffsetMs: offset } = options
  if (
    typeof offset !== 'number' ||
    !Number.isFinite(offset) ||
    offset < 0 ||
    fileSize === undefined ||
    fileMtimeMs === undefined
  )
    return { songStructureError: 'Structure analysis input identity is unavailable' }
  const cached = options.cachedBeatGridMap
  let map = cached
  if (cached?.source !== 'manual') {
    if (attemptedDynamic) {
      if (!dynamicMap) return { songStructureError: 'Dynamic analysis grid is unavailable' }
      map = dynamicMap
    } else if (
      result.bpm !== undefined &&
      result.firstBeatMs !== undefined &&
      result.downbeatBeatOffset !== undefined
    ) {
      map =
        createSongBeatGridMapV2FromFixedGrid({
          bpm: result.bpm,
          firstBeatMs: result.firstBeatMs + offset,
          downbeatBeatOffset: result.downbeatBeatOffset,
          source: 'analysis'
        }) ?? undefined
    } else if (result.bpmError) return { songStructureError: 'Analysis grid is unavailable' }
  }
  if (!map) return { songStructureError: 'Structure analysis requires a beat grid' }
  const trackBpm = map.clips.length > 1 ? options.structureTrackBpm : undefined
  const input = structureIdentity({ size: fileSize, mtimeMs: fileMtimeMs }, map, offset, trackBpm)
  const attempt = (status: 'omitted' | 'failed', reason: string): StructureAttempt => ({
    status,
    reason,
    input,
    formatVersion: structureFormatVersion,
    algorithmVersion: structureAlgorithmVersion
  })
  try {
    const dsp = binding()
    const audio = dsp.decodeStructureAudio(filePath)
    const aligned = usesAnalysisPcm(filePath, map)
      ? analysisPcmBeats(filePath, map, offset, audio, dsp.decodeAudioFileNativePcm)
      : null
    const output = analyzeStructure(
      aligned
        ? {
            kind: 'beats',
            beats: aligned.beats,
            trackBpm:
              trackBpm ??
              trackTempo(map, audio.samples.length / (2 * audio.rate) + aligned.playbackOffsetSec)
          }
        : { kind: 'timeline', map, trackBpm, timeBasisOffsetMs: offset },
      () => audio,
      dsp
    )
    if (output.status === 'omitted')
      return { structureBeatGridMap: map, structureAttempt: attempt('omitted', output.reason) }
    const grid = aligned
      ? { ...output.grid, playbackOffsetSec: aligned.playbackOffsetSec }
      : output.grid
    return {
      structureBeatGridMap: map,
      songStructure: projectStructure(output.structure, grid, output.durationSec, input)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      structureBeatGridMap: map,
      structureAttempt: attempt('failed', message),
      songStructureError: message
    }
  }
}
