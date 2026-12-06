import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { readStemWindow } from './mixtapeStemWindow'
import { runStemSeparation } from './mixtapeStemSeparationRun'

vi.mock('../ffmpeg', () => ({ resolveBundledFfmpegPath: () => 'ffmpeg' }))
vi.mock('./mixtapeStemSeparationRun', () => ({
  runStemSeparation: vi.fn(async () => ({
    instPath: 'inst',
    vocalPath: 'vocal',
    drumsPath: 'drums',
    bassPath: 'bass'
  }))
}))
vi.mock('./mixtapeStemSeparationShared', () => ({
  runProcess: async (_command: string, args: string[]) => {
    const path = args.at(-1)!
    if (path.endsWith('.pcm')) await writeFile(path, Buffer.alloc(44100 * 8))
  }
}))

it('isolates preview and both export models, reusing a contained window only at matching quality', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mixtape-window-test-'))
  const req = { filePath: join(dir, 'song.wav'), start: 1, end: 2 }
  try {
    await writeFile(req.filePath, '')
    await readStemWindow(req)
    for (const profile of ['quality', 'ultra'] as const) {
      await readStemWindow({ ...req, profile })
      const subrange = await readStemWindow({ ...req, profile, start: 1.5, end: 1.75 })
      expect(subrange.vocal.length).toBe((44100 * 8) / 4)
    }
    expect(
      vi.mocked(runStemSeparation).mock.calls.map(([args]) => [args.model, args.window?.preview])
    ).toEqual([
      ['htdemucs@quality', true],
      ['htdemucs@quality', false],
      ['htdemucs_ft@ultra', false]
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
