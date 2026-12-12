import type { SongStructureSectionKind } from './songStructure'
import { isProductSectionKind } from './songStructureEngine/sectionNames'

// Project-local annotations use decoded source time. Null follows the library,
// while an empty list means the user intentionally removed all annotations.
export type StudioPhrase = {
  kind: SongStructureSectionKind
  variant: number
  startSec: number
  endSec: number
  fillStartSec?: number
}

export function readStudioPhrases(input: unknown): StudioPhrase[] | null {
  if (!Array.isArray(input) || input.length > 4096) return null
  const result: StudioPhrase[] = []
  let last = 0
  for (const row of input) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null
    const { kind, variant, startSec, endSec, fillStartSec } = row as Partial<StudioPhrase>
    if (
      (!isProductSectionKind(kind) && kind !== 'groove' && kind !== 'drop') ||
      typeof variant !== 'number' ||
      !Number.isSafeInteger(variant) ||
      variant < 0 ||
      typeof startSec !== 'number' ||
      !Number.isFinite(startSec) ||
      startSec < last ||
      typeof endSec !== 'number' ||
      !Number.isFinite(endSec) ||
      endSec <= startSec ||
      (fillStartSec !== undefined &&
        (!Number.isFinite(fillStartSec) || fillStartSec < startSec || fillStartSec >= endSec))
    )
      return null
    const phrase: StudioPhrase = { kind, variant, startSec, endSec }
    if (fillStartSec !== undefined) phrase.fillStartSec = fillStartSec
    result.push(phrase)
    last = endSec
  }
  return result
}
