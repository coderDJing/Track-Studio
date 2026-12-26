// Run: pnpm exec vitest run src/main/services/setTransitionAudition.spec.ts
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { encodeInterleavedPcmToWavBytes } from '../../shared/audioEditPcm'
import { SET_TRANSITION_RATE } from '../../shared/setTransitionAudition'
import * as childProcesses from './childProcessRegistry'
import { decodeSetTransition } from './setTransitionAudition'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))

describe('local SET transition decoder', () => {
  let dir: string
  let long: string
  let short: string
  const samplesPerSecond = SET_TRANSITION_RATE * 2
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'frkb-set-transition-'))
    long = join(dir, 'long.wav')
    short = join(dir, 'short.wav')
    // A step in the signal lets us identify which part of the file FFmpeg decoded.
    const samples = new Float32Array(samplesPerSecond * 18)
    samples.fill(0.25, 0, samplesPerSecond * 9)
    samples.fill(-0.5, samplesPerSecond * 9)
    await writeFile(long, encodeInterleavedPcmToWavBytes(samples, SET_TRANSITION_RATE, 2))
    await writeFile(
      short,
      encodeInterleavedPcmToWavBytes(samples.subarray(0, samplesPerSecond), SET_TRANSITION_RATE, 2)
    )
  })
  afterAll(async () => {
    await unlink(long)
    await unlink(short)
    await rmdir(dir)
  })

  it('extracts only the tail and head, even when both SET rows use the same file', async () => {
    const { outgoing, incoming } = await decodeSetTransition(
      long,
      long,
      new AbortController().signal
    )
    expect(outgoing).toHaveLength(samplesPerSecond * 8)
    expect(incoming).toHaveLength(samplesPerSecond * 8)
    expect(outgoing[0]).toBeCloseTo(-0.5)
    expect(outgoing.at(-1)).toBeCloseTo(-0.5)
    expect(incoming[0]).toBeCloseTo(0.25)
    expect(incoming.at(-1)).toBeCloseTo(0.25)
  })
  it('uses the true duration when either source is shorter than the preview window', async () => {
    const clips = await decodeSetTransition(short, short, new AbortController().signal)
    expect(clips.outgoing).toHaveLength(samplesPerSecond)
    expect(clips.incoming).toHaveLength(samplesPerSecond)
  })
  it('aborts a running decoder and closes its pipes', async () => {
    const controller = new AbortController()
    const register = childProcesses.registerChildProcess
    let closed: Promise<void> | undefined
    const spy = vi
      .spyOn(childProcesses, 'registerChildProcess')
      .mockImplementationOnce((child, label) => {
        const cleanup = register(child, label)
        closed = new Promise((done) => child.once('close', () => done()))
        controller.abort()
        return cleanup
      })
    try {
      await expect(decodeSetTransition(long, short, controller.signal)).rejects.toMatchObject({
        name: 'AbortError'
      })
      expect(spy).toHaveBeenCalledOnce()
      await closed
    } finally {
      spy.mockRestore()
    }
  })
  it('rejects URLs, UNC paths, nonfiles and already cancelled requests', async () => {
    for (const path of [
      'https://example.invalid/song.wav',
      '//network/song.wav',
      'relative.wav',
      dir
    ]) {
      await expect(decodeSetTransition(path, path, new AbortController().signal)).rejects.toThrow(
        'audition-local-file-required'
      )
    }
    await expect(decodeSetTransition(long, short, AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError'
    })
  })
})
