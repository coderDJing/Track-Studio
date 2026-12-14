import { describe, expect, it } from 'vitest'
import {
  assignEntryExportBus,
  isValidMixtapeExportBus,
  resolveMixtapeExportBusFileName
} from './mixtapeExportBuses'

describe('mixtapeExportBuses', () => {
  it('alternates main tracks across Deck A and Deck B while keeping slices on the same deck', () => {
    const map = new Map<string, 'deckA' | 'deckB'>()
    expect(assignEntryExportBus({ trackId: 't1' }, map)).toBe('deckA')
    expect(assignEntryExportBus({ trackId: 't1' }, map)).toBe('deckA')
    expect(assignEntryExportBus({ trackId: 't2' }, map)).toBe('deckB')
    expect(assignEntryExportBus({ trackId: 't3' }, map)).toBe('deckA')
    expect(assignEntryExportBus({ trackId: 's1', sampleClip: true }, map)).toBe('samples')
    expect(assignEntryExportBus({ trackId: 't2' }, map)).toBe('deckB')
  })

  it('validates bus identifiers and resolves deterministic DAW-friendly filenames', () => {
    expect(isValidMixtapeExportBus('deckA')).toBe(true)
    expect(isValidMixtapeExportBus('deckB')).toBe(true)
    expect(isValidMixtapeExportBus('samples')).toBe(true)
    expect(isValidMixtapeExportBus('vocal')).toBe(true)
    expect(isValidMixtapeExportBus('drums')).toBe(true)
    expect(isValidMixtapeExportBus('bass')).toBe(true)
    expect(isValidMixtapeExportBus('inst')).toBe(true)
    expect(isValidMixtapeExportBus('other')).toBe(false)
    expect(resolveMixtapeExportBusFileName('deckA', 'wav')).toBe('01-Deck-A.wav')
    expect(resolveMixtapeExportBusFileName('deckB', 'flac')).toBe('02-Deck-B.flac')
    expect(resolveMixtapeExportBusFileName('samples', 'mp3')).toBe('03-Samples.mp3')
    expect(resolveMixtapeExportBusFileName('vocal', 'wav')).toBe('04-Vocals.wav')
    expect(resolveMixtapeExportBusFileName('drums', 'wav')).toBe('05-Drums.wav')
    expect(resolveMixtapeExportBusFileName('bass', 'wav')).toBe('06-Bass.wav')
    expect(resolveMixtapeExportBusFileName('inst', 'wav')).toBe('07-Inst.wav')
  })
})
