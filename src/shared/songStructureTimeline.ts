import type { ISongInfo } from 'src/types/globals'
import {
  buildAudioEditPlaybackSequence,
  roundAudioEditSec,
  type AudioEditClip
} from './audioEditTimeline'
import {
  isPlaybackSectionRangeMode,
  resolvePlaybackSectionTargets,
  sectionDisplayLabels,
  type PlaybackRangeSettingsLike
} from './playbackRange'
import { projectRekordboxPhrase } from './rekordboxPhrase'
import { resolveUsableSongStructure, type SongStructureSectionKind } from './songStructure'
import { productSectionKind } from './songStructureEngine/sectionNames'

export type ResolvedSongStructureSection = {
  key: string
  kind: SongStructureSectionKind
  name: string
  startSec: number
  endSec: number
  fillStartSec: number | null
  confidence: number
}

export type ResolvedSongStructureTimeline = {
  durationSec: number
  sections: ResolvedSongStructureSection[]
}

export const findActiveStructureSection = (
  timeline: ResolvedSongStructureTimeline,
  position: number
) =>
  timeline.sections.find(
    ({ startSec, endSec }) =>
      position >= startSec &&
      (position < endSec || (position === timeline.durationSec && position === endSec))
  )

export const resolveSectionJumpSeconds = (
  timeline: ResolvedSongStructureTimeline,
  position: number,
  direction: -1 | 1,
  setting: PlaybackRangeSettingsLike,
  song?: ISongInfo | null
): number | undefined => {
  // 自动播放合并重叠区间，手动跳转保留每个不同的试听起点。
  const sections = isPlaybackSectionRangeMode(setting)
    ? resolvePlaybackSectionTargets(
        timeline.sections,
        setting,
        timeline.durationSec,
        song?.songStructure,
        song?.beatGridMap
      )
    : timeline.sections
  if (direction === 1) return sections.find((section) => section.startSec > position)?.startSec

  // 提前播放时，高亮可能还在上一段。已到达的最近落点才是当前试听段。
  let activeStart: number | undefined
  for (let i = sections.length - 1; i >= 0; i--) {
    const { startSec, endSec } = sections[i]
    if (startSec > position) continue
    if (activeStart !== undefined) {
      if (startSec < activeStart) return startSec
      continue
    }
    if (position < endSec || (position === endSec && endSec === timeline.durationSec)) {
      activeStart = startSec
    } else {
      return startSec
    }
  }
}

type RawStructureSection = {
  startSec: number
  endSec: number
  kind: SongStructureSectionKind
  fillStartSec: number | null
  confidence: number
}

const resolveBaseSongStructure = (
  song: ISongInfo | null | undefined
): { durationSec: number; sections: RawStructureSection[] } | null => {
  if (!song) return null
  // 用户对 U 盘曲目主动执行过 FRKB 段落分析时，优先显示本机结果。
  const native =
    song.externalSourceKind === 'usb' && !song.frkbAnalysis?.fields.includes('structure')
      ? song.rekordboxPhrase
      : undefined
  if (native) {
    // A native grid edit moves the same PSSI beat positions on the playback timeline.
    const timeline = song.rekordboxGridEntries?.length
      ? projectRekordboxPhrase(native.sections, song.rekordboxGridEntries)
      : native
    if (timeline) {
      return {
        durationSec: timeline.durationSec,
        sections: timeline.sections.map((section) => ({
          startSec: section.startSec,
          endSec: section.endSec,
          kind: productSectionKind(section.kind),
          fillStartSec: section.fillStartSec,
          confidence: 0.76
        }))
      }
    }
  }

  const local = resolveUsableSongStructure(song)
  if (!local) return null
  return {
    durationSec: local.durationSec,
    sections: local.sections.map((section) => ({
      startSec: section.startSec,
      endSec: section.endSec,
      kind: section.kind,
      fillStartSec:
        'fill' in section &&
        section.fill &&
        section.fillStartSec !== null &&
        section.fillStartSec >= section.startSec &&
        section.fillStartSec < section.endSec
          ? section.fillStartSec
          : null,
      confidence: 'confidence' in section ? section.confidence : 0.76
    }))
  }
}

export const resolveSongStructureTimeline = (options: {
  song: ISongInfo | null | undefined
  durationSeconds?: number
  audioEditClips?: readonly AudioEditClip[] | null
}): ResolvedSongStructureTimeline => {
  const base = resolveBaseSongStructure(options.song)
  const durationSeconds = Number(options.durationSeconds)
  const totalSeconds =
    Number.isFinite(durationSeconds) && durationSeconds > 0
      ? durationSeconds
      : (base?.durationSec ?? 0)
  if (!base || totalSeconds <= 0) {
    return {
      durationSec: Math.max(0, totalSeconds),
      sections: []
    }
  }

  const mappedSections: RawStructureSection[] = options.audioEditClips?.length
    ? buildAudioEditPlaybackSequence(options.audioEditClips).segments.flatMap((segment) =>
        base.sections.flatMap((section) => {
          const startSec = Math.max(section.startSec, segment.sourceStartSec)
          const endSec = Math.min(section.endSec, segment.sourceEndSec)
          if (endSec <= startSec) return []
          return [
            {
              ...section,
              fillStartSec:
                section.fillStartSec !== null && section.fillStartSec < endSec
                  ? roundAudioEditSec(
                      segment.planStartSec +
                        Math.max(startSec, section.fillStartSec) -
                        segment.sourceStartSec
                    )
                  : null,
              startSec: roundAudioEditSec(segment.planStartSec + startSec - segment.sourceStartSec),
              endSec: roundAudioEditSec(segment.planStartSec + endSec - segment.sourceStartSec)
            }
          ]
        })
      )
    : base.sections

  const labels = sectionDisplayLabels(mappedSections)
  const sections: ResolvedSongStructureSection[] = mappedSections.flatMap((section, index) => {
    const startSec = section.startSec
    const endSec = Math.min(totalSeconds, section.endSec)
    if (endSec <= startSec) return []
    const fillStart = section.fillStartSec
    const validFillStart =
      fillStart !== null && fillStart >= startSec && fillStart < endSec ? fillStart : null
    return [
      {
        key: `${section.kind}-${startSec}-${index}`,
        kind: section.kind,
        name: labels[index],
        startSec,
        endSec,
        fillStartSec: validFillStart,
        confidence: section.confidence
      }
    ]
  })

  return {
    durationSec: totalSeconds,
    sections
  }
}
