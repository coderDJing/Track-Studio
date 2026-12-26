import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { it, expect, vi } from 'vitest'
import { decodeCueAudition } from './cueAudition'
import { alignedCueTimelines, decodeCueTimeline, measureCueShiftMs } from './cueTimeline'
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
    generate([
      '-f',
      'lavfi',
      '-i',
      'anoisesrc=color=pink:sample_rate=48000:duration=3:seed=42',
      flac
    ])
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
    expect(await measureCueShiftMs(original, copy)).toBe(0)
    const extraSilence = Buffer.alloc(126 * 4)
    expect(await measureCueShiftMs(Buffer.concat([extraSilence, original]), copy)).toBe(126)
    expect(await measureCueShiftMs(copy, Buffer.concat([extraSilence, original]))).toBe(-126)
    const delayedFlac = path.join(dir, 'delayed.flac')
    generate(['-i', flac, '-af', 'adelay=126:all=1', delayedFlac])
    const delayed = await decodeCueTimeline(delayedFlac)
    expect(alignedCueTimelines(delayed.subarray(4 * 126), copy)).toBe(true)
    expect(await measureCueShiftMs(delayed, copy)).toBe(126)
    const fractional = path.join(dir, 'fractional.flac')
    generate(['-i', flac, '-af', 'adelay=6060S:all=1', fractional])
    const betweenSamples = await decodeCueTimeline(fractional)
    expect(await measureCueShiftMs(betweenSamples, copy)).toBe(126)
    expect(await measureCueShiftMs(copy, betweenSamples)).toBe(-126)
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

// 2 kHz mono PCM, seeded so repeated frames and edits can be placed precisely.
const noise = (seconds: number, seed = 42) => {
  const data = Buffer.alloc(4000 * seconds)
  let state = seed
  for (let i = 0; i < data.length; i += 2) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    data.writeInt16LE(state >> 16, i)
  }
  return data
}

it('requires the same unambiguous offset in separated windows and validates between them', async () => {
  const signal = noise(60)
  const delayed = Buffer.concat([Buffer.alloc(4 * 220), signal, Buffer.alloc(4 * 80)])
  expect(await measureCueShiftMs(delayed, signal)).toBe(220)
  expect(await measureCueShiftMs(signal, delayed)).toBe(-220)
  const drift = Buffer.concat([
    delayed.subarray(0, 32 * 4000),
    Buffer.alloc(40),
    delayed.subarray(32 * 4000)
  ])
  expect(await measureCueShiftMs(drift, signal)).toBeNull()
  const edit = Buffer.from(delayed)
  edit.fill(0, 4 * 4000, 5 * 4000)
  expect(await measureCueShiftMs(edit, signal)).toBeNull()
  const clipped = delayed.subarray(0, signal.length)
  expect(await measureCueShiftMs(clipped, signal)).toBeNull()
  expect(await measureCueShiftMs(noise(60, 55), signal)).toBeNull()
})

it('does not shift on periodic audio, insufficient signal, or padding beyond the search', async () => {
  const repeated = Buffer.concat(Array(50).fill(noise(0.5)))
  expect(await measureCueShiftMs(Buffer.concat([Buffer.alloc(400), repeated]), repeated)).toBeNull()
  expect(await measureCueShiftMs(Buffer.alloc(40000), Buffer.alloc(41000))).toBeNull()
  const tiny = noise(1)
  expect(await measureCueShiftMs(tiny, Buffer.concat([Buffer.alloc(400), tiny]))).toBeNull()
  expect(await measureCueShiftMs(noise(9), noise(15))).toBeNull()
})

it('verifies the full recording beyond the first processing slice', async () => {
  const signal = noise(301)
  const keeper = Buffer.concat([Buffer.alloc(4 * 128), signal])
  expect(await measureCueShiftMs(keeper, signal)).toBe(128)
  keeper.fill(0, keeper.length - 1000)
  expect(await measureCueShiftMs(keeper, signal)).toBeNull()
})
