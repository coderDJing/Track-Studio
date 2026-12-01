import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { it, expect, vi } from 'vitest'
import { decodeCueAudition } from './cueAudition'
import { alignedCueTimelines, decodeCueTimeline } from './cueTimeline'
import { resolveBundledFfmpegPath } from '../../ffmpeg'

vi.mock('electron', () => ({ app: { isPackaged: false } }))

it('verifies a real lossy re-encode and detects shifted audio of the same length', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-cue-timing-'))
  try {
    const flac = path.join(dir, 'original.flac'),
      mp3 = path.join(dir, 'copy.mp3')
    const generate = (args: string[]) =>
      execFileSync(resolveBundledFfmpegPath(), ['-nostdin', '-v', 'error', ...args], {
        windowsHide: true
      })
    generate(['-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=3:seed=42', flac])
    generate(['-i', flac, '-b:a', '320k', mp3])
    const first = await decodeCueAudition(flac, 0, 0.6)
    expect(first.wav.slice(0, 4)).toEqual(new Uint8Array([82, 73, 70, 70]))
    expect(first.start).toBe(0)
    expect(first.loopEnd).toBe(0.6)
    expect(first.waveform.surfaceKind).toBe('listPreview')
    expect(first.waveform.duration).toBeCloseTo(first.duration, 2)
    expect(Math.max(...first.waveform.detailPeakTop)).toBeGreaterThan(0)
    expect(first.waveform.colorLow).not.toEqual(first.waveform.colorHigh)
    const last = await decodeCueAudition(mp3, 2.8)
    expect(last.start).toBeCloseTo(1.3)
    expect(last.duration).toBeCloseTo(1.7, 1)
    await expect(decodeCueAudition(flac, 10)).rejects.toThrow()
    const original = await decodeCueTimeline(flac),
      copy = await decodeCueTimeline(mp3)
    expect(alignedCueTimelines(original, copy)).toBe(true)
    expect(
      alignedCueTimelines(
        original,
        Buffer.concat([Buffer.alloc(100), copy.subarray(0, copy.length - 100)])
      )
    ).toBe(false)
    expect(alignedCueTimelines(Buffer.alloc(400), Buffer.alloc(400))).toBe(false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
