import type { MixtapeMixFormat } from './mixtapeStudioExport'

export type MixtapeExportDeckBusId = 'deckA' | 'deckB' | 'samples'
export type MixtapeExportStemBusId = 'vocal' | 'drums' | 'bass' | 'inst'
export type MixtapeExportBusId = MixtapeExportDeckBusId | MixtapeExportStemBusId

export const MIXTAPE_EXPORT_STEM_BUSES: readonly MixtapeExportStemBusId[] = [
  'vocal',
  'drums',
  'bass',
  'inst'
]

export const MIXTAPE_EXPORT_BUS_ORDER: readonly MixtapeExportBusId[] = [
  'deckA',
  'deckB',
  'samples',
  'vocal',
  'drums',
  'bass',
  'inst'
]

const BUS_BASE_NAMES: Record<MixtapeExportBusId, string> = {
  deckA: '01-Deck-A',
  deckB: '02-Deck-B',
  samples: '03-Samples',
  vocal: '04-Vocals',
  drums: '05-Drums',
  bass: '06-Bass',
  inst: '07-Inst'
}

export function isValidMixtapeExportBus(value: unknown): value is MixtapeExportBusId {
  return typeof value === 'string' && Object.hasOwn(BUS_BASE_NAMES, value)
}

export function resolveMixtapeExportBusFileName(
  bus: MixtapeExportBusId,
  format: Exclude<MixtapeMixFormat, 'mp4'>
): string {
  return `${BUS_BASE_NAMES[bus]}.${format}`
}

export function assignEntryExportBus(
  entry: { trackId: string; sampleClip?: true },
  trackDeckMap: Map<string, 'deckA' | 'deckB'>
): MixtapeExportDeckBusId {
  if (entry.sampleClip) return 'samples'
  const existing = trackDeckMap.get(entry.trackId)
  if (existing) return existing
  const assigned: 'deckA' | 'deckB' = trackDeckMap.size % 2 === 0 ? 'deckA' : 'deckB'
  trackDeckMap.set(entry.trackId, assigned)
  return assigned
}
