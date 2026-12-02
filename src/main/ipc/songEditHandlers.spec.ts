// Run: pnpm exec vitest run src/main/ipc/songEditHandlers.spec.ts
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { registerSongEditHandlers } from './songEditHandlers'

const mocks = vi.hoisted(() => ({
  store: { databaseDir: '' },
  handle:
    vi.fn<(key: string, run: (event: unknown, payload: unknown) => Promise<unknown>) => void>(),
  hot: vi.fn(),
  memory: vi.fn(),
  decode: vi.fn()
}))
vi.mock('electron', () => ({
  app: { getPath: () => mocks.store.databaseDir },
  ipcMain: { handle: mocks.handle }
}))
vi.mock('../store', () => ({ default: mocks.store }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../coreLibraries', () => ({ getCoreFsDirName: (name: string) => name }))
vi.mock('../services/sharedSongHotCues', () => ({ persistSharedSongHotCueDefinition: mocks.hot }))
vi.mock('../services/sharedSongMemoryCues', () => ({
  persistSharedSongMemoryCueDefinition: mocks.memory
}))
vi.mock('../mixtapeDb', () => ({
  upsertMixtapeItemHotCuesByFilePath: vi.fn(),
  upsertMixtapeItemMemoryCuesByFilePath: vi.fn()
}))
vi.mock('../services/songHotCueEvents', () => ({ emitSongHotCuesUpdated: vi.fn() }))
vi.mock('../services/songMemoryCueEvents', () => ({ emitSongMemoryCuesUpdated: vi.fn() }))
vi.mock('../services/audioDecodePool', () => ({ decodeAudioShared: mocks.decode }))
vi.mock('../cloudSyncScheduler', () => ({ scheduleCuratedLibrarySyncIfUnderCurated: vi.fn() }))
vi.mock('../utils', () => ({ resolveLibraryPath: vi.fn() }))
vi.mock('../ffmpeg', () => ({ resolveBundledFfmpegPath: vi.fn(), ensureExecutableOnMac: vi.fn() }))
vi.mock('../services/childProcessRegistry', () => ({ registerChildProcess: vi.fn() }))
vi.mock('../services/playlistTrackNumbers', () => ({ setSongListTrackNumbersByOrder: vi.fn() }))
vi.mock('../services/trackVersions', () => ({
  listTrackVersions: vi.fn(),
  recordTrackVersion: vi.fn()
}))

it('persists both cue collections without decoding or replacing the source audio for a cue-only overwrite', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'frkb-shift-test-'))
  try {
    mocks.store.databaseDir = root
    const dir = path.join(root, 'library', 'FilterLibrary')
    await mkdir(dir, { recursive: true })
    const sourceFilePath = path.join(dir, 'track.mp3')
    const source = Buffer.from('original encoded audio')
    await writeFile(sourceFilePath, source)
    registerSongEditHandlers()
    const commit = mocks.handle.mock.calls.find(([key]) => key === 'song-edit:commit')?.[1]
    if (!commit) throw Error('missing commit handler')
    const hotCue = { slot: 0, sec: 1.02 }
    const loop = { sec: 2.02, isLoop: true, loopEndSec: 3.02 }
    const result = await commit(null, {
      sessionId: 'test-session',
      sourceFilePath,
      target: 'overwrite',
      outputFormat: 'original',
      identityTimeline: true,
      clips: [{ sourceStartSec: 0, sourceEndSec: 10 }],
      hotCues: [hotCue],
      memoryCues: [loop]
    })
    expect(result).toMatchObject({ outputFilePath: sourceFilePath, overwritten: true })
    expect(mocks.hot).toHaveBeenCalledWith({
      filePath: sourceFilePath,
      hotCues: [expect.objectContaining(hotCue)]
    })
    expect(mocks.memory).toHaveBeenCalledWith({
      filePath: sourceFilePath,
      memoryCues: [expect.objectContaining(loop)]
    })
    expect(mocks.decode).not.toHaveBeenCalled()
    expect(await readFile(sourceFilePath)).toEqual(source)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
