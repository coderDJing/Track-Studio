import { describe, expect, it } from 'vitest'
import {
  estimateMixtapeExportBytes,
  formatExportFileSize,
  formatPeakTimestamp,
  summarizeExportPeakTrim
} from './mixtapeStudioExport'

describe('mixtapeStudioExport', () => {
  it('estimates export byte size and formats human-readable units', () => {
    const wavBytes = estimateMixtapeExportBytes(60, 'wav24')
    expect(wavBytes).toBeGreaterThan(estimateMixtapeExportBytes(60, 'mp3'))
    expect(formatExportFileSize(0)).toBe('0 MB')
    expect(formatExportFileSize(15 * 1024 * 1024)).toBe('15 MB')
    expect(formatExportFileSize(1.5 * 1024 * 1024 * 1024)).toBe('1.50 GB')
  })

  it('computes safe ceiling headroom trim for clipped master peaks', () => {
    // linear 1.25 ~= +1.94 dBFS -> ceiling -0.1 dBFS requires <= -2.04 dB -> floor to -2.1 dB
    const summary = summarizeExportPeakTrim(1.25, -0.1)
    expect(summary.peakDb).toBeCloseTo(1.94, 2)
    expect(summary.trimDb).toBe(-2.1)
    expect(summary.formattedPeakDb).toBe('1.94')
    expect(summary.formattedTrimDb).toBe('-2.1')
  })

  it('formats peak timestamp with zero-padded millisecond precision', () => {
    expect(formatPeakTimestamp(65.04)).toBe('1:05.040')
    expect(formatPeakTimestamp(-2)).toBe('0:00.000')
  })
})
