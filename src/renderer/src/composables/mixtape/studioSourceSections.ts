import type { StudioPhrase } from '@shared/mixtapeStudioPhrases'
import type { SongStructureAnalysis } from '@shared/songStructure'
import { sectionPhraseRoles } from '@shared/mixtapePhraseRoles'
import { PLAYBACK_RANGE_SECTION_LABELS } from '@shared/playbackRange'

// Projected v3 timestamps include the library playback offset. The editor
// maps decoded source seconds, just like resolveMixtapeAudioBeatGridMap.
export function sourceAnnotations(structure?: SongStructureAnalysis): StudioPhrase[] {
  if (!structure) return []
  const offset = 'input' in structure ? structure.input.timeBasisOffsetMs / 1000 : 0
  const source = (sec: number) => Math.max(0, sec - offset)
  return structure.sections.flatMap((s) => {
    const { kind } = s
    const startSec = source(s.startSec),
      endSec = source(s.endSec)
    if (endSec <= startSec) return []
    const variant = 'variant' in s ? s.variant : 0
    const fillStartSec =
      'fill' in s &&
      s.fill &&
      s.fillStartSec !== null &&
      s.fillStartSec >= s.startSec &&
      s.fillStartSec < s.endSec
        ? source(s.fillStartSec)
        : undefined
    return [{ kind, variant, startSec, endSec, fillStartSec }]
  })
}
export function studioSourceSections(structure?: SongStructureAnalysis, manual?: StudioPhrase[]) {
  return (manual ?? sourceAnnotations(structure)).map((s, index) => {
    const name = PLAYBACK_RANGE_SECTION_LABELS[s.kind]
    return {
      ...s,
      index,
      role: sectionPhraseRoles(s.kind).backing,
      label: s.variant ? name + ' ' + s.variant : name
    }
  })
}
export function finalOutroStart(sections: ReturnType<typeof studioSourceSections>) {
  let i = sections.length - 1
  while (i >= 0 && sections[i].role !== 'outro') i--
  if (i < 0) return
  while (
    i > 0 &&
    sections[i - 1].role === 'outro' &&
    sections[i - 1].endSec >= sections[i].startSec - 0.01
  )
    i--
  return sections[i].startSec
}
