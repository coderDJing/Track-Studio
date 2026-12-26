import type { ISongInfo } from 'src/types/globals'
import {
  buildAudioEditPlaybackSequence,
  roundAudioEditSec,
  type AudioEditClip
} from './audioEditTimeline'
import {
  isPlaybackSectionRangeMode,
  pickPlaybackRangeSections,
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
  setting: PlaybackRangeSettingsLike
): number | undefined => {
  // 以当前高亮段的起点为准，按上一段时即使已听到段中也不重播本段。
  const anchor = findActiveStructureSection(timeline, position)?.startSec ?? position
  // 自动播放会合并相邻区间，手动跳转仍保留段落条上的每个落点。
  const sections = isPlaybackSectionRangeMode(setting)
    ? pickPlaybackRangeSections(timeline.sections, setting)
    : timeline.sections
  if (direction === 1) return sections.find((section) => section.startSec > anchor)?.startSec
  for (let i = sections.length - 1; i >= 0; i--) {
    if (sections[i].startSec < anchor) return sections[i].startSec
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
