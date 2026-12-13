import { describe, expect, it } from 'vitest'
import { estimateMixtapeExportBytes, formatExportFileSize } from './mixtapeStudioExport'

describe('mixtapeStudioExport size estimation', () => {
  it('estimates bytes accurately across wav, flac, and mp3 formats', () => {
    const wav16 = estimateMixtapeExportBytes(60, 'wav')
    const wav24 = estimateMixtapeExportBytes(60, 'wav24')
    const wav32f = estimateMixtapeExportBytes(60, 'wav32f')
    const flac = estimateMixtapeExportBytes(60, 'flac')
    const mp3 = estimateMixtapeExportBytes(60, 'mp3')
    expect(wav16).toBe(44100 * 4 * 60)
    expect(wav24).toBe(44100 * 6 * 60)
    expect(wav32f).toBe(44100 * 8 * 60)
    expect(flac).toBeLessThan(wav24)
    expect(flac).toBeGreaterThan(mp3)
    expect(mp3).toBe(40000 * 60)
    expect(estimateMixtapeExportBytes(0, 'wav')).toBe(0)
    expect(estimateMixtapeExportBytes(-5, 'mp3')).toBe(0)
  })

  it('formats human-readable MB and GB labels', () => {
    expect(formatExportFileSize(0)).toBe('0 MB')
    expect(formatExportFileSize(2.4 * 1024 * 1024)).toBe('2.4 MB')
    expect(formatExportFileSize(447 * 1024 * 1024)).toBe('447 MB')
    expect(formatExportFileSize(1.5 * 1024 * 1024 * 1024)).toBe('1.50 GB')
  })
})
