import {
  readStudioSourceGrid,
  studioSourceGridRevision,
  type StudioSourceGrid
} from '@shared/mixtapeStudioSourceGrid'
import { setStudioGridFixedBpm } from '@shared/studioInlineBeatGridEdit'
import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM } from './gainEnvelope'
import { detectTransitionBassClash, detectTransitionClash } from './studioTransitionClash'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeEnvelopeParamId, MixtapeTrack } from './types'

export const STUDIO_TRACK_EDITOR_TOOLS = [
  { id: 'position', label: 'mixtape.mixParamPosition' },
  { id: 'sample', label: 'mixtape.studio.rangeEdit' },
  { id: 'loop', label: 'mixtape.mixParamLoop' },
  { id: 'gain', label: 'mixtape.mixParamGain' },
  { id: 'volume', label: 'mixtape.mixParamVolume' },
  { id: 'low', label: 'mixtape.mixParamLow' },
  { id: 'mid', label: 'mixtape.mixParamMid' },
  { id: 'high', label: 'mixtape.mixParamHigh' }
] as const

export type StudioTrackEditorToolId = (typeof STUDIO_TRACK_EDITOR_TOOLS)[number]['id']

export const STUDIO_STEM_ISOLATE_MODES = [
  { id: 'full', label: 'mixtape.studio.stemIsolateFull' },
  { id: 'instrumental', label: 'mixtape.studio.stemIsolateInstrumental' },
  { id: 'acapella', label: 'mixtape.studio.stemIsolateAcapella' },
  { id: 'noDrums', label: 'mixtape.studio.stemIsolateNoDrums' }
] as const

export function hasStudioTrackToolEdit(
  track: MixtapeTrack | undefined,
  toolId: StudioTrackEditorToolId
): boolean {
  if (!track) return false
  if (toolId === 'loop') return !!track.loopSegments?.length
  if (
    toolId === 'gain' ||
    toolId === 'volume' ||
    toolId === 'low' ||
    toolId === 'mid' ||
    toolId === 'high'
  ) {
    const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[toolId as MixtapeEnvelopeParamId]
    return !!track[field]?.some((point) => Math.abs(point.gain - 1) > 0.001)
  }
  return false
}

export function computePhraseBarCount(startSec: number, endSec: number, bpmRaw: unknown): number {
  const bpm = Number(bpmRaw)
  if (!Number.isFinite(bpm) || bpm <= 0 || !(endSec > startSec)) return 0
  return Math.max(1, Math.round(((endSec - startSec) * bpm) / 240))
}

export function resolveActiveTrackCueKey(params: {
  trackStartSec: number
  trackDurationSec: number
  playheadSec: number
  cues: ReadonlyArray<{ key: string; localSec: number }>
}): string {
  const { trackStartSec, trackDurationSec, playheadSec, cues } = params
  if (!cues.length || trackDurationSec <= 0) return ''
  const end = trackStartSec + trackDurationSec
  if (playheadSec < trackStartSec - 0.15 || playheadSec > end) return ''
  let active = ''
  for (const cue of cues) {
    if (trackStartSec + cue.localSec <= playheadSec + 0.15) active = cue.key
    else break
  }
  return active
}

export function hasUnresolvedTransitionRowClash(
  row: TransitionDirectoryRow | undefined,
  resolveSourceDuration: (track: MixtapeTrack) => number,
  resolveDuration: (track: MixtapeTrack) => number
): boolean {
  if (!row || row.items.length !== 2) return false
  const vocal = detectTransitionClash(row, resolveSourceDuration, resolveDuration)
  const bass = detectTransitionBassClash(row, resolveDuration)
  return Boolean((vocal && !vocal.resolved) || (bass && !bass.resolved))
}

export function resolveStudioTrackGridStatus(
  track: MixtapeTrack | undefined,
  rawItems: ReadonlyArray<{
    id?: string
    originalSourceGrid?: StudioSourceGrid | null
    studioGridPinned?: boolean
  }>
) {
  if (!track) return null
  const raw = rawItems.find((r) => r.id === track.id)
  const currentGrid = readStudioSourceGrid(track)
  const originalGrid =
    raw?.originalSourceGrid &&
    currentGrid &&
    studioSourceGridRevision(raw.originalSourceGrid) !== studioSourceGridRevision(currentGrid)
      ? raw.originalSourceGrid
      : undefined
  return {
    pinned: !!raw?.studioGridPinned,
    currentGrid,
    originalGrid,
    edited: !!originalGrid,
    dynamic: (currentGrid?.beatGridMap.clips.length ?? 0) > 1
  }
}

export function buildScaledFixedStudioGrid(params: {
  currentGrid: StudioSourceGrid
  baseBpm: number
  factor: 0.5 | 1 | 2
  durationSec: number
}): StudioSourceGrid | null {
  const { currentGrid, baseBpm, factor, durationSec } = params
  if (!Number.isFinite(baseBpm) || baseBpm <= 0) return null
  const nextBpm = Number((baseBpm * factor).toFixed(2))
  if (nextBpm < 20 || nextBpm > 300) return null
  return setStudioGridFixedBpm(
    currentGrid,
    nextBpm,
    currentGrid.beatGridMap.clips[0]?.anchorSec ?? 0,
    durationSec
  )
}
