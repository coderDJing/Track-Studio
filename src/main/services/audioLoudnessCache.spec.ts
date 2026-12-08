import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { closeLibraryDb, getLibraryDb, initLibraryDb } from '../libraryDb'
import store from '../store'
import { registerFilePathComparison } from '../filePathComparison'
import {
  isLoudnessCacheFresh,
  loadLoudnessCache,
  lookupFreshLoudnessCacheSync,
  writeLoudnessCache
} from './audioLoudnessCache'
import { studioLoudnessGain } from '../../shared/mixtapeStudioMaster'

const temporaryRoots: string[] = []
const previousDatabaseDir = store.databaseDir

const createTemporaryRoot = async (): Promise<string> => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-loudness-cache-'))
  temporaryRoots.push(root)
  return root
}

afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previousDatabaseDir
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))
  )
})

describe('audio loudness cache', () => {
  it('persists successful measurements and rejects stale size or mtime', async () => {
    const root = await createTemporaryRoot()
    await fs.mkdir(path.join(root, 'library'))
    store.databaseDir = root
    initLibraryDb(root)
    const db = getLibraryDb()
    if (!db) throw new Error('no db')
    registerFilePathComparison(db)

    writeLoudnessCache({
      filePath: 'C:/music/a.flac',
      size: 100,
      mtimeMs: 10,
      integratedLufs: -14.2,
      peakDb: -3.1
    })
    const loaded = loadLoudnessCache('C:/music/a.flac')
    expect(loaded?.integratedLufs).toBeCloseTo(-14.2)
    expect(loaded?.peakDb).toBeCloseTo(-3.1)
    expect(isLoudnessCacheFresh(loaded!, 100, 10)).toBe(true)
    expect(isLoudnessCacheFresh(loaded!, 101, 10)).toBe(false)
    expect(isLoudnessCacheFresh(loaded!, 100, 12)).toBe(false)
  })

  it('does not persist non-finite failed measurements', async () => {
    const root = await createTemporaryRoot()
    await fs.mkdir(path.join(root, 'library'))
    store.databaseDir = root
    initLibraryDb(root)
    const db = getLibraryDb()
    if (!db) throw new Error('no db')
    registerFilePathComparison(db)

    writeLoudnessCache({
      filePath: 'C:/music/bad.mp3',
      size: 10,
      mtimeMs: 1,
      integratedLufs: Number.NaN,
      peakDb: -1
    })
    expect(loadLoudnessCache('C:/music/bad.mp3')).toBeNull()
  })

  it('looks up fresh cached loudness synchronously and ignores stale files', async () => {
    const root = await createTemporaryRoot()
    await fs.mkdir(path.join(root, 'library'))
    const audioPath = path.join(root, 'sample.wav')
    await fs.writeFile(audioPath, Buffer.from('1234567890'))
    const stat = await fs.stat(audioPath)
    store.databaseDir = root
    initLibraryDb(root)
    const db = getLibraryDb()
    if (!db) throw new Error('no db')
    registerFilePathComparison(db)

    expect(lookupFreshLoudnessCacheSync(audioPath)).toBeNull()

    writeLoudnessCache({
      filePath: audioPath,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      integratedLufs: -12.5,
      peakDb: -0.8
    })
    const hit = lookupFreshLoudnessCacheSync(audioPath)
    expect(hit?.integratedLufs).toBeCloseTo(-12.5)
    expect(hit?.peakDb).toBeCloseTo(-0.8)

    await fs.writeFile(audioPath, Buffer.from('123456789012345'))
    expect(lookupFreshLoudnessCacheSync(audioPath)).toBeNull()
  })

  it('keeps mixtape studio -10 LUFS gain policy unchanged', () => {
    expect(studioLoudnessGain(-10)).toBeCloseTo(1)
    expect(studioLoudnessGain(-22)).toBeCloseTo(10 ** (12 / 20))
    expect(studioLoudnessGain(null)).toBe(1)
  })
})
