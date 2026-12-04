import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startOutputStream } from './mixtapeOutputStream'

vi.mock('../ffmpeg', () => ({}))
vi.mock('./mixtapeStemSeparationShared', () => ({}))
vi.mock('./mixtapeOutput', () => ({}))

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mixtape-stream-test-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

it('sums overlapping voices before measuring the peak and preserves the exact frame across disk blocks', async () => {
  const rate = 48000,
    at = 65535
  const mix = await startOutputStream(
    { outputPath: dir, outputFormat: 'wav', outputFilename: 'mix' },
    rate,
    at + 8
  )
  try {
    await mix.add(at, new Float32Array([0.8, -0.6, 0.9, -0.7, 0.2, 0.3]))
    await mix.add(at + 1, new Float32Array([0.5, -0.7, -0.2, -0.3]))
    const { peak, sec } = await mix.peak()
    expect(peak).toBeCloseTo(1.4)
    expect(sec).toBe((at + 1) / rate)
    await expect(mix.add(at, new Float32Array([0, 0]))).rejects.toThrow()
  } finally {
    await mix.close()
  }
  expect(await readdir(dir)).toEqual([])
})
it('abandons a partial file on cancellation and rejects a block outside the master', async () => {
  const mix = await startOutputStream(
    { outputPath: dir, outputFormat: 'mp3', outputFilename: 'mix' },
    48000,
    128
  )
  try {
    await expect(mix.add(127, new Float32Array(4))).rejects.toThrow()
    await mix.add(1, new Float32Array([0.4, 0.2]))
    mix.abort()
    await expect(mix.peak()).rejects.toThrow('mixtape.outputCancelled')
  } finally {
    await mix.close()
  }
  expect(await readdir(dir)).toEqual([])
})
