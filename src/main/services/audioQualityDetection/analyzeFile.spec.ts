// Run: pnpm exec vitest run src/main/services/audioQualityDetection/analyzeFile.spec.ts
import { describe, expect, it, vi } from 'vitest'
import path from 'node:path'

vi.mock('electron', () => ({
  app: { isPackaged: false }
}))

vi.mock('../../ffmpeg', async () => {
  const actualPath = path.resolve(process.cwd(), 'vendor/ffmpeg/darwin-arm64/ffmpeg')
  return {
    resolveBundledFfmpegPath: () => actualPath,
    ensureExecutableOnMac: async () => undefined
  }
})

import { analyzeAudioQualityFile } from './analyzeFile'

const fixture = (...parts: string[]) =>
  path.resolve(process.cwd(), 'tmp/audio-quality-fixtures', ...parts)

describe('analyzeAudioQualityFile', () => {
  it('flags band-limited content inside flac as fake lossless or inconclusive, not pass-only', async () => {
    const result = await analyzeAudioQualityFile(fixture('fake_like.flac'))
    const check = result.checks.find((item) => item.kind === 'fakeLossless')
    expect(check).toBeTruthy()
    expect(['fail', 'inconclusive']).toContain(check!.verdict)
    expect(result.spectrum.length).toBeGreaterThan(32)
  }, 30000)

  it('keeps fuller-band flac from hard-failing fake lossless', async () => {
    const result = await analyzeAudioQualityFile(fixture('full.flac'))
    const check = result.checks.find((item) => item.kind === 'fakeLossless')
    expect(check?.verdict).not.toBe('fail')
  }, 30000)
})
