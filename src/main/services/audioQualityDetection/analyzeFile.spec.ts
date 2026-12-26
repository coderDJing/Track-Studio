// Run: pnpm exec vitest run src/main/services/audioQualityDetection/analyzeFile.spec.ts
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { ensureExecutableOnMac, resolveBundledFfmpegPath } from '../../ffmpeg'
import path from 'node:path'

vi.mock('electron', () => ({
  app: { isPackaged: false }
}))

import { analyzeAudioQualityFile } from './analyzeFile'

let fixtureDir: string
const fixture = (name: string) => path.join(fixtureDir, name)

beforeAll(async () => {
  fixtureDir = await mkdtemp(path.join(tmpdir(), 'frkb-quality-'))
  const ffmpeg = resolveBundledFfmpegPath()
  await ensureExecutableOnMac(ffmpeg)
  const noise = 'anoisesrc=color=white:sample_rate=48000:duration=6:amplitude=0.5:seed=7'
  const input = ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', noise]
  execFileSync(ffmpeg, [...input, '-c:a', 'flac', fixture('full.flac')])
  execFileSync(ffmpeg, [
    ...input,
    '-af',
    'aresample=22050,aresample=48000',
    '-c:a',
    'flac',
    fixture('fake_like.flac')
  ])
})

afterAll(async () => {
  if (fixtureDir) await rm(fixtureDir, { recursive: true, force: true })
})

describe('analyzeAudioQualityFile', () => {
  it('flags band-limited content inside flac as fake lossless or inconclusive, not pass-only', async () => {
    const result = await analyzeAudioQualityFile(
      fixture('fake_like.flac'),
      resolveBundledFfmpegPath()
    )
    const check = result.checks.find((item) => item.kind === 'fakeLossless')
    expect(check).toBeTruthy()
    expect(['fail', 'inconclusive']).toContain(check!.verdict)
    expect(result.spectrum.length).toBeGreaterThan(32)
  }, 30000)

  it('keeps fuller-band flac from hard-failing fake lossless', async () => {
    const result = await analyzeAudioQualityFile(fixture('full.flac'), resolveBundledFfmpegPath())
    const check = result.checks.find((item) => item.kind === 'fakeLossless')
    expect(check?.verdict).not.toBe('fail')
  }, 30000)
})
