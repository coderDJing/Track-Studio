import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import { getTrackMetadata } from 'serato-connect'
import os from 'node:os'
import path from 'node:path'

const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>()
}))

vi.mock('../services/externalLibrary/seratoCrateWriter', () => ({
  mutateSeratoCrate: vi.fn(async () => ({ addedCount: 1 }))
}))
import { mutateSeratoCrate } from '../services/externalLibrary/seratoCrateWriter'
import { assertSeratoClosed } from '../services/externalLibrary/seratoPresence'
import {
  registerExternalAnalysisContext,
  reconcileExternalAnalysisCacheEntries
} from '../libraryCacheDb'

vi.mock('../services/externalLibrary/seratoPresence', () => ({
  assertSeratoClosed: vi.fn(async () => {})
}))
vi.mock('../services/externalLibrary/desktopWaveformSource', () => ({
  loadEngineExportOverview: vi.fn(),
  desktopAudioPreview: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => {
      handlers.set(channel, handler)
    }
  }
}))

vi.mock('../log', () => ({ log: { error: vi.fn() } }))

vi.mock('../libraryCacheDb', () => ({
  touchExternalAnalysisDevice: vi.fn(async () => {}),
  reconcileExternalAnalysisCacheEntries: vi.fn(async () => {}),
  pruneStaleExternalAnalysisDevices: vi.fn(async () => {}),
  registerExternalAnalysisContext: vi.fn()
}))

vi.mock('../services/externalLibrary/analysisCache', () => ({
  hydrateExternalLibraryTracksFromAnalysisCache: vi.fn(async (tracks) => tracks)
}))

vi.mock('../services/externalLibrary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/externalLibrary')>()
  return {
    ...actual,
    readSeratoLibrary: async (sourcePath: string) => {
      const contents = await fs.readFile(path.join(sourcePath, 'Subcrates', '4444.crate'), 'utf8')
      const storedTrack = contents.startsWith('track:') ? contents.slice('track:'.length) : ''
      const hasTrack = contents === 'with-track' || !!storedTrack
      const trackId = 'serato-track:1'
      return {
        kind: 'serato',
        rootPath: sourcePath,
        libraryPath: sourcePath,
        tracks: hasTrack
          ? [{ id: trackId, filePath: storedTrack || 'C:\\Music\\Track.mp3', cues: [] }]
          : [],
        playlists: [
          {
            id: 'serato:4444',
            name: '4444',
            parentId: null,
            isFolder: false,
            trackIds: hasTrack ? [trackId] : [],
            order: 0
          }
        ],
        warnings: []
      }
    }
  }
})

vi.mock('../services/externalLibrary/serato', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/externalLibrary/serato')>()
  return {
    ...actual,
    hydrateSeratoTracks: async (tracks: unknown[]) => ({ tracks, warnings: [] })
  }
})

import { registerExternalLibraryHandlers } from './externalLibraryHandlers'

const collectionXml = (entries: string) => `<?xml version="1.0" encoding="UTF-8"?>
<NML VERSION="20">
  <COLLECTION ENTRIES="1">
    <ENTRY TITLE="Track" ARTIST="Artist" PLAYTIME="240">
      <LOCATION VOLUME="C:" DIR="/:Music/:" FILE="Track.mp3"/>
    </ENTRY>
  </COLLECTION>
  <PLAYLISTS>
    <NODE TYPE="FOLDER" NAME="Root">
      <SUBNODES COUNT="1">
        <NODE TYPE="PLAYLIST" NAME="4444">
          <PLAYLIST ENTRIES="${entries ? 1 : 0}" TYPE="LIST" UUID="4444">
            ${entries}
          </PLAYLIST>
        </NODE>
      </SUBNODES>
    </NODE>
  </PLAYLISTS>
</NML>`

describe('Traktor collection snapshot', () => {
  let tempDir = ''

  afterEach(async () => {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true })
    tempDir = ''
  })

  it('reads newly added playlist tracks without restarting before cache TTL expires', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-traktor-snapshot-'))
    const collectionPath = path.join(tempDir, 'collection.nml')
    await fs.writeFile(collectionPath, collectionXml(''))
    registerExternalLibraryHandlers()
    const loadTracks = handlers.get('external-library:load-playlist-tracks')
    const loadTree = handlers.get('external-library:load-tree')
    const readRevision = handlers.get('external-library:source-revision')
    expect(loadTracks).toBeDefined()
    expect(loadTree).toBeDefined()
    expect(readRevision).toBeDefined()
    const source = { kind: 'traktor', path: collectionPath }
    const tree = (await loadTree?.(undefined, source)) as {
      treeNodes: Array<{ id: number; name: string }>
    }
    const playlistId = tree.treeNodes.find((node) => node.name === '4444')?.id
    expect(playlistId).toBeDefined()
    const request = { ...source, playlistId }
    const revisionBefore = (await readRevision?.(undefined, request)) as { revision: string }

    const before = (await loadTracks?.(undefined, request)) as { tracks: unknown[] }
    expect(before.tracks).toHaveLength(0)

    await fs.writeFile(
      collectionPath,
      collectionXml('<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="C:/:Music/:Track.mp3"/></ENTRY>')
    )
    const revisionAfter = (await readRevision?.(undefined, request)) as { revision: string }
    expect(revisionAfter.revision).not.toBe(revisionBefore.revision)
    const after = (await loadTracks?.(undefined, request)) as { tracks: unknown[] }
    expect(after.tracks).toHaveLength(1)
  })

  it('uses each collection path to isolate registration and full-library reconciliation', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-traktor-sources-'))
    registerExternalLibraryHandlers()
    const ids = new Set<string>()
    for (const name of ['First', 'Second']) {
      const sourcePath = path.join(tempDir, name, 'collection.nml')
      await fs.mkdir(path.dirname(sourcePath))
      await fs.writeFile(sourcePath, collectionXml(''))
      await handlers.get('external-library:load-playlist-tracks')!(undefined, {
        kind: 'traktor',
        path: sourcePath,
        playlistId: 1
      })
      const context = vi.mocked(registerExternalAnalysisContext).mock.lastCall?.[0]
      expect(context?.rootPath).toBe(sourcePath)
      expect(context?.sourceId).toBeTruthy()
      ids.add(context!.sourceId!)
      expect(reconcileExternalAnalysisCacheEntries).toHaveBeenCalledWith(
        'external-playback',
        context!.sourceId,
        expect.any(Array),
        expect.any(Number),
        'external-library:traktor'
      )
    }
    expect(ids.size).toBe(2)
  })
})

describe('Serato crate snapshot', () => {
  let tempDir = ''

  afterEach(async () => {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true })
    tempDir = ''
    vi.mocked(mutateSeratoCrate).mockClear()
  })

  it('checks Serato before copying and rolls back only new files on a late crate error', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-serato-import-'))
    const filePath = path.join(tempDir, 'Track.mp3')
    const targetRootDir = path.join(tempDir, 'storage')
    const sourcePath = path.join(tempDir, '_Serato_')
    await fs.mkdir(path.join(sourcePath, 'Subcrates'), { recursive: true })
    await fs.writeFile(path.join(sourcePath, 'Subcrates', '4444.crate'), 'with-track')
    const original = path.join(targetRootDir, 'Track.mp3')
    await fs.writeFile(filePath, 'source audio')
    await fs.mkdir(targetRootDir)
    await fs.writeFile(original, 'existing audio')
    registerExternalLibraryHandlers()
    const request = {
      kind: 'serato',
      path: sourcePath,
      targetRootDir,
      externalId: 'serato:Target',
      tracks: [{ filePath }]
    }
    const send = vi.fn()
    const event = { sender: { send, isDestroyed: () => false } }
    const submit = () => handlers.get('external-library:import-tracks')!(event, request)
    vi.mocked(assertSeratoClosed).mockRejectedValueOnce(new Error('busy'))
    await expect(submit()).resolves.toMatchObject({ ok: false })
    expect(send).not.toHaveBeenCalled()
    vi.mocked(mutateSeratoCrate).mockImplementationOnce(async (input) => {
      expect(await fs.readFile(input.trackPaths![0], 'utf8')).toBe('source audio')
      throw new Error('target changed')
    })
    await expect(submit()).resolves.toMatchObject({
      ok: false,
      summary: { errorMessage: 'target changed' }
    })
    expect(await fs.readdir(targetRootDir)).toEqual(['Track.mp3'])
    expect(await fs.readFile(original, 'utf8')).toBe('existing audio')
    expect(await fs.readFile(filePath, 'utf8')).toBe('source audio')
    await expect(submit()).resolves.toMatchObject({ ok: true })
    expect(await fs.readFile(path.join(targetRootDir, 'Track(1).mp3'), 'utf8')).toBe('source audio')
  })

  it('reports a committed write even when the target can no longer be refreshed', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-serato-refresh-'))
    const sourcePath = path.join(tempDir, '_Serato_')
    const targetRootDir = path.join(tempDir, 'storage')
    const crate = path.join(sourcePath, 'Subcrates', '4444.crate')
    const filePath = path.join(tempDir, 'Track.mp3')
    await fs.mkdir(path.dirname(crate), { recursive: true })
    await fs.writeFile(crate, 'without-track')
    await fs.writeFile(filePath, 'original audio')
    registerExternalLibraryHandlers()
    vi.mocked(mutateSeratoCrate).mockImplementationOnce(async () => {
      await fs.rename(crate, crate + '.unavailable')
      return { addedCount: 1, externalId: 'serato:4444' }
    })

    const event = { sender: { send: vi.fn(), isDestroyed: () => false } }
    const result = await handlers.get('external-library:import-tracks')!(event, {
      kind: 'serato',
      path: sourcePath,
      externalId: 'serato:4444',
      targetRootDir,
      tracks: [{ filePath }],
      returnStoredPaths: true
    })

    expect(result).toEqual({
      ok: true,
      summary: {
        errorMessage: '',
        addedCount: 1,
        externalId: 'serato:4444',
        refreshFailed: true,
        skippedGridCount: 0
      }
    })
    expect(await fs.readFile(path.join(targetRootDir, 'Track.mp3'), 'utf8')).toBe('original audio')
    expect(await fs.readFile(filePath, 'utf8')).toBe('original audio')
  })

  it('does not offer to recycle an original changed after the copy was made', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-serato-retention-'))
    const sourcePath = path.join(tempDir, '_Serato_')
    const targetRootDir = path.join(tempDir, 'storage')
    const crate = path.join(sourcePath, 'Subcrates', '4444.crate')
    const filePath = path.join(tempDir, 'Track.mp3')
    await fs.mkdir(path.dirname(crate), { recursive: true })
    await fs.writeFile(crate, 'without-track')
    await fs.writeFile(filePath, 'old source')
    registerExternalLibraryHandlers()
    const event = { sender: { send: vi.fn(), isDestroyed: () => false } }
    const submit = () =>
      handlers.get('external-library:import-tracks')!(event, {
        kind: 'serato',
        path: sourcePath,
        externalId: 'serato:4444',
        targetRootDir,
        tracks: [{ filePath }],
        returnStoredPaths: true
      })
    vi.mocked(mutateSeratoCrate).mockImplementationOnce(async ({ trackPaths }) => {
      await fs.writeFile(crate, 'track:' + trackPaths![0])
      await fs.writeFile(filePath, 'updated source after staging')
      return { addedCount: 1, externalId: 'serato:4444' }
    })
    await expect(submit()).resolves.toMatchObject({
      ok: true,
      summary: { recyclableSourcePaths: [] }
    })

    vi.mocked(mutateSeratoCrate).mockImplementationOnce(async ({ trackPaths }) => {
      await fs.writeFile(crate, 'track:' + trackPaths![0])
      return { addedCount: 1, externalId: 'serato:4444' }
    })
    await expect(submit()).resolves.toMatchObject({
      ok: true,
      summary: {
        recyclableSourcePaths: [filePath],
        recyclePlan: {
          libraryDir: expect.any(String),
          files: [
            {
              filePath,
              version: expect.any(String),
              destinations: [
                { filePath: path.join(targetRootDir, 'Track(1).mp3'), version: expect.any(String) }
              ]
            }
          ]
        }
      }
    })
    expect(await fs.readFile(filePath, 'utf8')).toBe('updated source after staging')
  })

  it('does not send legacy crate writes into a Serato 4 SQLite source', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-serato-v4-write-'))
    const libraryPath = path.join(tempDir, 'Serato', 'Library')
    await fs.mkdir(libraryPath, { recursive: true })
    await fs.writeFile(path.join(libraryPath, 'master.sqlite'), '')
    registerExternalLibraryHandlers()
    const request = { kind: 'serato', path: libraryPath, operation: 'create-playlist', name: 'Set' }
    await expect(
      handlers.get('external-library:check-write')?.(undefined, request)
    ).rejects.toThrow('请先打开 Serato DJ 完成曲库初始化')
    const response = (await handlers.get('external-library:mutate')?.(undefined, request)) as {
      ok: boolean
    }
    expect(response.ok).toBe(false)
    expect(mutateSeratoCrate).not.toHaveBeenCalled()
  })

  it('keeps Serato 4 crate sources writable through the existing playlist actions', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-serato-v4-crates-'))
    const sourcePath = path.join(tempDir, '_Serato_')
    const cratePath = path.join(sourcePath, 'Subcrates', '4444.crate')
    await fs.mkdir(path.dirname(cratePath), { recursive: true })
    await fs.writeFile(cratePath, 'with-track')
    registerExternalLibraryHandlers()
    const request = { kind: 'serato', path: sourcePath, operation: 'create-playlist', name: 'Set' }
    await expect(handlers.get('external-library:check-write')?.(undefined, request)).resolves.toBe(
      true
    )
    const response = (await handlers.get('external-library:mutate')?.(undefined, request)) as {
      ok: boolean
    }
    expect(response.ok).toBe(true)
    expect(mutateSeratoCrate).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'create-playlist', sourcePath })
    )
  })

  it('writes memory-only exports and preserves every source on a batch capacity failure', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-serato-memory-'))
    const sourcePath = path.join(tempDir, '_Serato_')
    await fs.mkdir(path.join(sourcePath, 'Subcrates'), { recursive: true })
    await fs.writeFile(path.join(sourcePath, 'Subcrates', '4444.crate'), 'with-track')
    const files = ['a.wav', 'b.wav'].map((name) => path.join(tempDir, name))
    const wave = Buffer.from(
      'UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==',
      'base64'
    )
    for (const file of files) await fs.writeFile(file, wave)
    registerExternalLibraryHandlers()
    const write = handlers.get('external-library:mutate')!
    const request = {
      kind: 'serato',
      path: sourcePath,
      operation: 'write-tracks',
      externalId: 'serato:4444',
      trackPaths: files,
      sourcePathsForRetention: files,
      returnStoredPaths: true
    }
    const track = { storedPath: files[0], memoryCues: [{ sec: 0.75, comment: 'Verse' }] }
    const overflow = {
      storedPath: files[1],
      memoryCues: Array.from({ length: 9 }, (_, i) => ({ sec: i }))
    }
    expect(await write(undefined, { ...request, trackMetadata: [track, overflow] })).toMatchObject({
      ok: false,
      summary: { errorMessage: expect.stringContaining('槽位已满') }
    })
    expect(mutateSeratoCrate).not.toHaveBeenCalled()
    for (const file of files) expect(await fs.readFile(file)).toEqual(wave)
    expect(await fs.readdir(tempDir)).toHaveLength(3)
    expect(await write(undefined, { ...request, trackMetadata: [track] })).toMatchObject({
      ok: true,
      summary: { mappedMemoryCueCount: 1 }
    })
    expect((await getTrackMetadata(files[0]))?.markers?.cuePoints).toMatchObject([
      { index: 0, position: 750, name: 'Verse' }
    ])
  })

  it('reconciles source tracks from disk before a drop and rejects a stale source without writing', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-serato-drop-'))
    const sourcePath = path.join(tempDir, '_Serato_')
    const cratePath = path.join(sourcePath, 'Subcrates', '4444.crate')
    await fs.mkdir(path.dirname(cratePath), { recursive: true })
    await fs.writeFile(cratePath, 'with-track')
    registerExternalLibraryHandlers()
    const request = {
      kind: 'serato',
      path: sourcePath,
      operation: 'append-existing-tracks',
      externalId: 'serato:4444',
      sourcePlaylistId: 1,
      trackPaths: ['C:\\Music\\Track.mp3']
    }
    await handlers.get('external-library:read')!(undefined, request)
    await fs.writeFile(cratePath, '')
    const result = (await handlers.get('external-library:mutate')!(undefined, request)) as {
      ok: boolean
    }
    expect(result.ok).toBe(false)
    expect(mutateSeratoCrate).not.toHaveBeenCalled()
    await fs.writeFile(cratePath, 'with-track')
    const added = (await handlers.get('external-library:mutate')!(undefined, request)) as {
      ok: boolean
    }
    expect(added.ok).toBe(true)
    expect(mutateSeratoCrate).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'write-tracks', trackPaths: request.trackPaths })
    )
  })

  it('reads a changed crate immediately while the previous snapshot is still within its TTL', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-serato-snapshot-'))
    const seratoRoot = path.join(tempDir, '_Serato_')
    const cratePath = path.join(seratoRoot, 'Subcrates', '4444.crate')
    await fs.mkdir(path.dirname(cratePath), { recursive: true })
    await fs.writeFile(cratePath, '')
    registerExternalLibraryHandlers()
    const loadTracks = handlers.get('external-library:load-playlist-tracks')
    const loadTree = handlers.get('external-library:load-tree')
    const readRevision = handlers.get('external-library:source-revision')
    expect(loadTracks).toBeDefined()
    expect(loadTree).toBeDefined()
    expect(readRevision).toBeDefined()
    const source = { kind: 'serato', path: seratoRoot }
    const tree = (await loadTree?.(undefined, source)) as {
      treeNodes: Array<{ id: number; name: string }>
    }
    const playlistId = tree.treeNodes.find((node) => node.name === '4444')?.id
    expect(playlistId).toBeDefined()
    const request = { ...source, playlistId }
    const revisionBefore = (await readRevision?.(undefined, request)) as { revision: string }

    const before = (await loadTracks?.(undefined, request)) as { tracks: unknown[] }
    expect(before.tracks).toHaveLength(0)

    await fs.writeFile(cratePath, 'with-track')
    const revisionAfter = (await readRevision?.(undefined, request)) as { revision: string }
    expect(revisionAfter.revision).not.toBe(revisionBefore.revision)
    const after = (await loadTracks?.(undefined, request)) as { tracks: unknown[] }
    expect(after.tracks).toHaveLength(1)
  })
})
