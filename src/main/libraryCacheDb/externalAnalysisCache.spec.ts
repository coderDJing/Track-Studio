import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { closeLibraryDb, initLibraryDb } from '../libraryDb'
import store from '../store'
import { buildLiteSongInfo } from '../services/songInfoLite'
import { createSongBeatGridMapV2FromFixedGrid } from '../../shared/songBeatGridMapV2'
import {
  loadExternalAnalysisCacheEntry,
  reconcileExternalAnalysisCacheEntries,
  registerExternalAnalysisContext,
  resolveExternalAnalysisContext,
  unregisterExternalAnalysisContexts,
  upsertExternalAnalysisCacheEntry
} from './externalAnalysisCache'

const temporaryRoots: string[] = []
const previousDatabaseDir = store.databaseDir

const createLibraryRoot = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-external-analysis-'))
  temporaryRoots.push(root)
  await fs.mkdir(path.join(root, 'library'), { recursive: true })
  store.databaseDir = root
  expect(initLibraryDb(root)).not.toBeNull()
  return root
}

afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previousDatabaseDir
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))
  )
})

describe('reconcileExternalAnalysisCacheEntries', () => {
  it('inherits a legacy manual grid per collection without overwriting newer scoped data', async () => {
    const rootPath = await createLibraryRoot()
    const legacy = {
      sourceKind: 'external-playback' as const,
      sourceId: 'external-library:traktor',
      rootPath,
      relativePath: 'abs:track.mp3',
      filePath: path.join(rootPath, 'track.mp3')
    }
    const stat = { size: 123, mtimeMs: 100 }
    const beatGridMap = createSongBeatGridMapV2FromFixedGrid({
      bpm: 126,
      firstBeatMs: 350,
      source: 'manual'
    })!
    const info = {
      ...buildLiteSongInfo(legacy.filePath),
      beatGridMap,
      title: 'legacy',
      externalBeatGridPreference: 'frkb-manual' as const
    }
    await upsertExternalAnalysisCacheEntry(legacy, stat, info)
    const a = { ...legacy, sourceId: legacy.sourceId + ':a' }
    const b = { ...legacy, sourceId: legacy.sourceId + ':b' }
    const reconcile = (sourceId: string, entries: (typeof legacy)[]) =>
      reconcileExternalAnalysisCacheEntries(
        legacy.sourceKind,
        sourceId,
        entries,
        Date.now(),
        legacy.sourceId
      )
    await reconcile(a.sourceId, [legacy])
    await upsertExternalAnalysisCacheEntry(a, stat, { ...info, title: 'updated' })
    await reconcile(a.sourceId, [legacy])
    await reconcile(b.sourceId, [legacy])
    expect((await loadExternalAnalysisCacheEntry(b, stat))?.info).toMatchObject({
      beatGridMap,
      title: 'legacy',
      externalBeatGridPreference: 'frkb-manual'
    })
    await reconcile(b.sourceId, [])
    expect(await loadExternalAnalysisCacheEntry(b, stat)).toBeNull()
    expect((await loadExternalAnalysisCacheEntry(a, stat))?.info.title).toBe('updated')
  })
  it('keeps current Serato tracks and removes tracks deleted from the full library snapshot', async () => {
    const root = await createLibraryRoot()
    const sourceId = 'external-library:serato'
    const keptPath = path.join(root, 'music', 'kept.mp3')
    const removedPath = path.join(root, 'music', 'removed.mp3')
    const keptContext = registerExternalAnalysisContext({
      sourceKind: 'external-playback',
      sourceId,
      rootPath: root,
      relativePath: 'abs:kept.mp3',
      filePath: keptPath
    })
    const removedContext = registerExternalAnalysisContext({
      sourceKind: 'external-playback',
      sourceId,
      rootPath: root,
      relativePath: 'abs:removed.mp3',
      filePath: removedPath
    })
    expect(keptContext).not.toBeNull()
    expect(removedContext).not.toBeNull()
    if (!keptContext || !removedContext) throw new Error('external context fixture failed')

    const makeInfo = (filePath: string) => ({
      filePath,
      fileName: path.basename(filePath),
      fileFormat: 'MP3',
      cover: null,
      title: path.basename(filePath, '.mp3'),
      artist: undefined,
      album: undefined,
      duration: '03:00',
      genre: undefined,
      label: undefined,
      bitrate: undefined,
      container: 'MPEG'
    })
    await upsertExternalAnalysisCacheEntry(
      keptContext,
      { size: 10, mtimeMs: 100 },
      makeInfo(keptPath)
    )
    await upsertExternalAnalysisCacheEntry(
      removedContext,
      { size: 20, mtimeMs: 200 },
      makeInfo(removedPath)
    )

    const removed = await reconcileExternalAnalysisCacheEntries('external-playback', sourceId, [
      { relativePath: keptContext.relativePath, filePath: keptPath }
    ])

    expect(removed).toBe(1)
    expect(await loadExternalAnalysisCacheEntry(keptContext)).not.toBeNull()
    expect(await loadExternalAnalysisCacheEntry(removedContext)).toBeNull()
    expect(resolveExternalAnalysisContext(keptPath)).not.toBeNull()
    expect(resolveExternalAnalysisContext(removedPath)).toBeNull()
    unregisterExternalAnalysisContexts([keptPath, removedPath])
  })
})
