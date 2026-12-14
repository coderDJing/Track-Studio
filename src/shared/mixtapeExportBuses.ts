import type { MixtapeMixFormat } from './mixtapeStudioExport'

export type MixtapeExportBusId = 'deckA' | 'deckB' | 'samples'

export const MIXTAPE_EXPORT_BUS_ORDER: readonly MixtapeExportBusId[] = ['deckA', 'deckB', 'samples']

const BUS_BASE_NAMES: Record<MixtapeExportBusId, string> = {
  deckA: '01-Deck-A',
  deckB: '02-Deck-B',
  samples: '03-Samples'
}

export function isValidMixtapeExportBus(value: unknown): value is MixtapeExportBusId {
  return value === 'deckA' || value === 'deckB' || value === 'samples'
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
): MixtapeExportBusId {
  if (entry.sampleClip) return 'samples'
  const existing = trackDeckMap.get(entry.trackId)
  if (existing) return existing
  const assigned: 'deckA' | 'deckB' = trackDeckMap.size % 2 === 0 ? 'deckA' : 'deckB'
  trackDeckMap.set(entry.trackId, assigned)
  return assigned
}
