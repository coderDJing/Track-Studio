import { studioSourceSections } from './studioSourceSections'
import { resolveStudioSourceWindow } from '@shared/mixtapeStudioSourceWindow'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { buildMixtapeTrackLoopSections } from './mixtapeTrackLoop'
import { createTrackTimeMap } from './trackTimeMapFactory'
import type { MixtapeTrack } from './types'

export function studioTrackPhrases(track: MixtapeTrack, sourceDurationSec: number) {
  const phrases = studioSourceSections(track.studioSongStructure, track.studioPhrases)
  if (!phrases.length || !(sourceDurationSec > 0)) return []
  const runtime = buildTrackRuntimeTempoSnapshot({ track, sourceDurationSec })
  const map = createTrackTimeMap({
    ...runtime.timeMapInput,
    localCuts: undefined,
    loopSegments: undefined,
    loopSegment: undefined
  })
  const window = resolveStudioSourceWindow(track.studioSourceWindow, sourceDurationSec)
  const source = phrases.flatMap(({ index, startSec, endSec, kind, label, role, fillStartSec }) => {
    const first = Math.max(window.startSec, startSec),
      last = Math.min(window.endSec, endSec)
    if (last <= first) return []
    const fill =
      fillStartSec !== undefined && fillStartSec < last
        ? map.mapSourceToLocal(Math.max(first, fillStartSec))
        : undefined
    return [
      {
        index,
        kind,
        label,
        role,
        fill,
        first: map.mapSourceToLocal(first),
        last: map.mapSourceToLocal(last)
      }
    ]
  })
  const length = Math.min(runtime.durationSec, track.mixOutSec ?? Infinity)
  const sections = buildMixtapeTrackLoopSections(
    runtime.baseDurationSec,
    track.loopSegments ?? track.loopSegment,
    runtime.timeMapInput.localCuts
  )
  return sections.flatMap((section, passage) =>
    source.flatMap(({ index, kind, label, role, fill, first, last }) => {
      const offset = section.displayStartSec - section.baseStartSec
      const start = Math.max(section.baseStartSec, first) + offset
      const end = Math.min(length, Math.min(section.baseEndSec, last) + offset)
      return end > start + 0.0001
        ? [
            {
              start,
              end,
              passage,
              index,
              kind,
              label,
              role,
              fillStart:
                fill !== undefined && fill + offset < end
                  ? Math.max(start, fill + offset)
                  : undefined,
              left: start / length,
              width: (end - start) / length
            }
          ]
        : []
    })
  )
}
