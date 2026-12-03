import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  countSongListTracksBatchOffMainThread,
  countSongListTracksOffMainThread
} from './songListTrackCount'

// 用构建后的 worker 验证跨线程结果，先运行 pnpm run build。
vi.mock('../workerPath', () => ({
  resolveMainWorkerPath: (_dirname: string, filename: string) =>
    path.resolve('out/main/workers', filename)
}))

it('distinguishes an unreadable playlist from an empty one in single and batched counts', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-track-count-'))
  const missing = path.join(root, 'missing')
  const empty = path.join(root, 'empty')
  const populated = path.join(root, 'populated')
  const audioExt = ['.mp3']
  try {
    await Promise.all([fs.mkdir(empty), fs.mkdir(populated)])
    await fs.writeFile(path.join(populated, 'track.mp3'), 'audio')

    await expect(
      countSongListTracksOffMainThread({ scanPath: missing, audioExt })
    ).resolves.toBeNull()
    await expect(countSongListTracksOffMainThread({ scanPath: empty, audioExt })).resolves.toBe(0)
    await expect(
      countSongListTracksBatchOffMainThread({ scanPaths: [missing, populated, empty], audioExt })
    ).resolves.toEqual([null, 1, 0])
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
