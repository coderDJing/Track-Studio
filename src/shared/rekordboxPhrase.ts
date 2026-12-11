import type { SectionKind } from './songStructureEngine/sectionResult'

export interface RekordboxPhraseEntry {
  kind: SectionKind
  variant: number
  startBeat: number
  endBeat: number
  fillStartBeat: number | null
}

export interface RekordboxPhraseTimeline {
  source: 'rekordbox'
  durationSec: number
  sections: (RekordboxPhraseEntry & {
    startSec: number
    endSec: number
    fillStartSec: number | null
  })[]
}

export function projectRekordboxPhrase(
  rows: readonly RekordboxPhraseEntry[],
  grid: readonly { timeMs: number; bpm: number }[]
): RekordboxPhraseTimeline | undefined {
  const last = grid.at(-1)
  if (!last || !rows.length) return undefined
  // Some devices put the exclusive end on the first beat beyond PQTZ.
  const seconds = (beat: number) => {
    const entry = grid[beat - 1]
    if (entry) return entry.timeMs / 1000
    if (beat === grid.length + 1 && last.bpm > 0) return last.timeMs / 1000 + 60 / last.bpm
    return NaN
  }
  const sections: RekordboxPhraseTimeline['sections'] = []
  for (const row of rows) {
    const startSec = seconds(row.startBeat)
    const endSec = seconds(row.endBeat)
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec >= endSec)
      return undefined
    const fillBeat = row.fillStartBeat
    const fillStartSec =
      fillBeat !== null && fillBeat >= row.startBeat && fillBeat < row.endBeat
        ? seconds(fillBeat)
        : null
    sections.push({ ...row, startSec, endSec, fillStartSec })
  }
  return { source: 'rekordbox', sections, durationSec: sections[sections.length - 1].endSec }
}
