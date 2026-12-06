import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { storeMashupPart } from './mixtapeMashupAssets'
import { backingSwapFrames, blendBacking, readBackingSwap } from '../../shared/mixtapeBackingSwap'
import { readMixtapeSampleClips } from '../../shared/mixtapeSampleClips'
import store from '../store'

vi.mock('./mixtapeStemSeparationShared', () => ({ runProcess: vi.fn() }))
vi.mock('../ffmpeg', () => ({ resolveBundledFfmpegPath: vi.fn() }))

const previous = store.databaseDir
let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'frkb-swap-'))
  store.databaseDir = root
})
afterEach(async () => {
  store.databaseDir = previous
  await rm(root, { recursive: true, force: true })
})

it('re-edits the same aligned stereo backing across disk block boundaries and preserves the chosen beat through clip parsing', async () => {
  const rate = 16000,
    length = rate * 8
  const channels = (left: number, right: number) =>
    [left, right].map((v) => new Float32Array(length).fill(v))
  const first = channels(0.25, -0.3),
    last = channels(-0.5, 0.125)
  const save = (channels: Float32Array[]) =>
    storeMashupPart({ role: 'instrumental', channels, rate })
  const [fromPath, toPath] = await Promise.all([save(first), save(last)])
  const beats = [
    0, 0.61, 1.22, 1.82, 2.41, 3, 3.58, 4.15, 4.71, 5.26, 5.8, 6.33, 6.85, 7.36, 7.86, 8
  ]
  for (const beat of [0, 5, 10]) {
    const swap = { fromPath, toPath, beat, beats }
    const preview = channels(0, 0)
    for (const ch of [0, 1])
      blendBacking(first[ch], last[ch], preview[ch], backingSwapFrames(beats, beat, rate))
    const filePath = await storeMashupPart({ role: 'instrumental', backingSwap: swap })
    expect(filePath).toBe(await save(preview))
    const bytes = await readFile(filePath)
    expect(bytes.readFloatLE(44)).toBe(0.25)
    expect(bytes.readFloatLE(bytes.length - 4)).toBe(0.125)
    const item = {
      id: 'x',
      trackId: '',
      kind: 'full',
      externalSource: { filePath, durationSec: 8, backingSwap: swap },
      startSec: 2,
      sourceStartSec: 1,
      sourceEndSec: 7,
      gainDb: -1
    }
    expect(readMixtapeSampleClips([item])[0]).toEqual(item)
  }
  await expect(
    storeMashupPart({
      role: 'instrumental',
      backingSwap: { fromPath, toPath: join(root, 'wrong.wav'), beat: 0, beats }
    })
  ).rejects.toThrow()
  expect(readBackingSwap({ fromPath, toPath, beats, beat: 12 }, 8)).toBeUndefined()
})

it('switches only the bass at the musical midpoint, including after moving the handoff and reopening it', async () => {
  const rate = 16000
  const beats = [0, 0.6, 1.15, 1.65, 2.1, 2.52, 2.92, 3.3, 3.66, 4]
  const save = (value: number) =>
    storeMashupPart({
      role: 'instrumental',
      rate,
      channels: [value, -value].map((v) => new Float32Array(rate * 4).fill(v))
    })
  const [fromPath, toPath, fromBass, toBass] = await Promise.all(
    [0.25, 0.375, 0.125, -0.25].map(save)
  )
  const bass = { fromPath: fromBass, toPath: toBass }
  for (const beat of [0, 2, 5]) {
    const swap = { fromPath, toPath, bass, beats, beat }
    const restored = readBackingSwap(JSON.parse(JSON.stringify(swap)), 4)!
    expect(restored).toEqual(swap)
    const wav = await readFile(
      await storeMashupPart({ role: 'instrumental', backingSwap: restored })
    )
    const left = Math.round(rate * beats[beat]),
      right = Math.round(rate * beats[beat + 4])
    const endCut = Math.round(rate * beats[beat + 2])
    const beginCut = Math.round(rate * (beats[beat + 2] * 0.99 + beats[beat + 1] * 0.01))
    for (const i of [
      0,
      left,
      beginCut,
      Math.floor((beginCut + endCut) / 2),
      endCut,
      right - 1,
      rate * 4 - 1
    ]) {
      const fade = Math.max(0, Math.min(1, (i - left) / (right - left)))
      const cut = Math.max(0, Math.min(1, (i - beginCut) / (endCut - beginCut)))
      const expected = 0.25 + fade * 0.125 + 0.125 - cut * 0.375
      expect(wav.readFloatLE(44 + i * 8)).toBeCloseTo(expected, 7)
      expect(wav.readFloatLE(48 + i * 8)).toBeCloseTo(-expected, 7)
    }
  }
  const missing = { fromPath, toPath, beat: 0, beats, bass: { fromPath: fromBass } }
  expect(readBackingSwap(missing, 4)).toBeUndefined()
  await expect(
    storeMashupPart({
      role: 'instrumental',
      backingSwap: {
        fromPath,
        toPath,
        beat: 0,
        beats,
        bass: { fromPath: join(root, 'outside.wav'), toPath: toBass }
      }
    })
  ).rejects.toThrow('MIXTAPE_INVALID_MATCH')
})
