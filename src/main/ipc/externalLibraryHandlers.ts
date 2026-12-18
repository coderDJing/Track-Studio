import {
  captureSourceVersions,
  recyclableSources
} from '../services/externalLibrary/sourceRetention'
import { assertSeratoClosed } from '../services/externalLibrary/seratoPresence'
import {
  checkSeratoRootWrite,
  canStoreSeratoRootTracks,
  checkSeratoRootTrackFiles,
  mutateSeratoRoot
} from '../services/externalLibrary/seratoRootWriter'
import {
  loadEngineExportOverview,
  desktopAudioPreview
} from '../services/externalLibrary/desktopWaveformSource'
import { engineSmartlistMembers, smartPrefix } from '../services/externalLibrary/engineSmartlists'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { readSeratoLibrary, readTraktorCollection } from '../services/externalLibrary'
import { hydrateSeratoTracks } from '../services/externalLibrary/serato'
import { loadTraktorStripePreviews } from '../services/externalLibrary/traktorStripe'
import { hydrateTraktorTrackTimeBases } from '../services/externalLibrary/traktorAudioTimeBasis'
import {
  readEngineDesktop,
  withEngineDb,
  engineRoot,
  hydrateEngineTracks,
  loadEngineOverviews
} from '../services/externalLibrary/engineDesktop'
import { assertEngineClosed } from '../services/externalLibrary/engineDesktopPresence'
import { mutateEngineDesktop } from '../services/externalLibrary/engineDesktopWriter'
import { getEngineDesktopPath, probeExternalLibraries } from '../services/externalLibrary/detect'
import { isSeratoV4SourcePath } from '../services/externalLibrary/seratoV4'
import {
  buildExternalLibraryBrowserTracks,
  buildExternalLibraryBrowserTree,
  buildSeratoWaveformOverviews,
  collectExternalFolderPlaylists,
  collectExternalPlaylistTrackIds,
  isExternalLibraryKind
} from '../services/externalLibrary/browserAdapter'
import type {
  ExternalLibraryKind,
  ExternalLibraryMutationResponse,
  ExternalLibrarySnapshot,
  ExternalLibraryTrack,
  ExternalTrackMetadata
} from '../../shared/externalLibrary'
import * as LibraryCacheDb from '../libraryCacheDb'
import { hydrateExternalLibraryTracksFromAnalysisCache } from '../services/externalLibrary/analysisCache'
import { mutateSeratoCrate } from '../services/externalLibrary/seratoCrateWriter'
import {
  copyExternalLibraryImport,
  cleanupExternalLibraryImport
} from '../services/externalLibrary/importTracks'
import type { ExternalLibraryImportRequest } from '../../shared/externalLibrary'
import {
  assertTraktorClosed,
  mutateTraktorCollection
} from '../services/externalLibrary/traktorCollectionWriter'
import {
  writeSeratoTrackTags,
  seratoTagExtensions,
  type SeratoTrackTags,
  type SeratoHotCue
} from '../services/externalLibrary/seratoMarkersWriter'
import { getPlaylistNumericId } from '../services/externalLibrary/browserAdapter'
import { log } from '../log'
import store from '../store'

const SERATO_TRACK_METADATA_CACHE_TTL_MS = 5 * 60_000
const snapshotCache = new Map<string, { snapshot: ExternalLibrarySnapshot; sourceStamp?: string }>()
const snapshotRequests = new Map<string, Promise<ExternalLibrarySnapshot>>()
const analysisReconcileRequests = new Map<string, Promise<void>>()
const seratoTrackMetadataCache = new Map<
  string,
  { track: ExternalLibraryTrack; updatedAt: number }
>()

const normalizeAbsolutePathKey = (filePath: string) => {
  const resolved = path.resolve(String(filePath || '').trim()).replace(/\\/g, '/')
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

const getDatabaseFileStamp = async (sourcePath: string) => {
  const stat = await fs.stat(sourcePath)
  return `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`
}

const getOptionalFileStamp = async (filePath: string) => {
  try {
    const stat = await fs.stat(filePath)
    return `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return 'missing'
    }
    throw error
  }
}

const getSeratoSourceStamp = async (sourcePath: string) => {
  if (isSeratoV4SourcePath(sourcePath)) {
    const files = ['master.sqlite', 'master.sqlite-wal', 'root.sqlite', 'root.sqlite-wal']
    const stamps = await Promise.all(
      files.map(
        async (name) => `${name}:${await getOptionalFileStamp(path.join(sourcePath, name))}`
      )
    )
    return createHash('sha256').update(stamps.join('|')).digest('hex')
  }
  const root =
    path.basename(path.normalize(sourcePath)).toLowerCase() === '_serato_'
      ? sourcePath
      : path.join(sourcePath, '_Serato_')
  const subcratesPath = path.join(root, 'Subcrates')
  let crateNames: string[] = []
  try {
    crateNames = (await fs.readdir(subcratesPath, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && /\.crate$/i.test(entry.name))
      .map((entry) => entry.name)
      .sort()
  } catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') {
      throw error
    }
  }
  const files = [
    path.join(root, 'database V2'),
    path.join(root, 'FRKB folders.json'),
    path.join(root, 'neworder.pref'),
    ...crateNames.map((name) => path.join(subcratesPath, name))
  ]
  const stamps = await Promise.all(
    files.map(
      async (filePath) => `${path.relative(root, filePath)}:${await getOptionalFileStamp(filePath)}`
    )
  )
  return createHash('sha256').update(stamps.join('|')).digest('hex')
}

const getExternalSourceStamp = (kind: ExternalLibraryKind, sourcePath: string) =>
  kind === 'engineDj'
    ? Promise.all([
        getDatabaseFileStamp(sourcePath),
        getOptionalFileStamp(sourcePath + '-wal'),
        getOptionalFileStamp(path.join(engineRoot(sourcePath), 'Stems'))
      ]).then((stamps) => stamps.join('|'))
    : kind === 'traktor'
      ? getDatabaseFileStamp(sourcePath).then((stamp) => stamp + ':' + new Date().toDateString())
      : getSeratoSourceStamp(sourcePath)

const resolveExternalLibraryAnalysisSourceId = (kind: ExternalLibraryKind, sourcePath: string) =>
  `external-library:${kind}:${createHash('sha256').update(normalizeAbsolutePathKey(sourcePath)).digest('hex')}`

const buildSeratoTrackMetadataCacheKey = (sourcePath: string, filePath: string) =>
  `${normalizeAbsolutePathKey(sourcePath)}::${normalizeAbsolutePathKey(filePath)}`

const clearSeratoTrackMetadataCache = (sourcePath: string) => {
  const prefix = `${normalizeAbsolutePathKey(sourcePath)}::`
  for (const key of seratoTrackMetadataCache.keys()) {
    if (key.startsWith(prefix)) seratoTrackMetadataCache.delete(key)
  }
}

const hydrateSeratoTrackSubset = async (
  sourcePath: string,
  sourceTracks: ExternalLibraryTrack[]
) => {
  const now = Date.now()
  for (const [cacheKey, cached] of seratoTrackMetadataCache) {
    if (now - cached.updatedAt > SERATO_TRACK_METADATA_CACHE_TTL_MS) {
      seratoTrackMetadataCache.delete(cacheKey)
    }
  }
  const resolvedTracks = new Map<string, ExternalLibraryTrack>()
  const uncachedTracks: ExternalLibraryTrack[] = []

  for (const track of sourceTracks) {
    const cacheKey = buildSeratoTrackMetadataCacheKey(sourcePath, track.filePath)
    const cached = seratoTrackMetadataCache.get(cacheKey)
    if (cached && now - cached.updatedAt <= SERATO_TRACK_METADATA_CACHE_TTL_MS) {
      resolvedTracks.set(track.id, { ...track, ...cached.track, id: track.id })
    } else {
      if (cached) seratoTrackMetadataCache.delete(cacheKey)
      uncachedTracks.push(track)
    }
  }

  if (uncachedTracks.length) {
    const hydrated = await hydrateSeratoTracks(uncachedTracks)
    for (const track of hydrated.tracks) {
      resolvedTracks.set(track.id, track)
      seratoTrackMetadataCache.set(buildSeratoTrackMetadataCacheKey(sourcePath, track.filePath), {
        track,
        updatedAt: Date.now()
      })
    }
  }

  return sourceTracks.map((track) => resolvedTracks.get(track.id) || track)
}

const selectSnapshotTracks = (snapshot: ExternalLibrarySnapshot, playlistId: number) => {
  if (playlistId === 1) return snapshot.tracks
  const selectedIds = new Set(collectExternalPlaylistTrackIds(snapshot, playlistId))
  if (!selectedIds.size) return []
  return snapshot.tracks.filter((track) => selectedIds.has(track.id))
}

const buildExternalLibraryAnalysisEntry = (filePath: string) => ({
  relativePath: `abs:${normalizeAbsolutePathKey(filePath)}`,
  filePath
})

const reconcileExternalLibraryAnalysisCache = async (
  kind: ExternalLibraryKind,
  sourcePath: string,
  snapshot: ExternalLibrarySnapshot
) => {
  const sourceId = resolveExternalLibraryAnalysisSourceId(kind, sourcePath)
  const activeEntries = snapshot.tracks.flatMap((track) => {
    const filePath = String(track.filePath || '').trim()
    return filePath ? [buildExternalLibraryAnalysisEntry(filePath)] : []
  })
  await LibraryCacheDb.touchExternalAnalysisDevice('external-playback', sourceId, sourcePath)
  await LibraryCacheDb.reconcileExternalAnalysisCacheEntries(
    'external-playback',
    sourceId,
    activeEntries,
    Date.now(),
    `external-library:${kind}`
  )
  await LibraryCacheDb.pruneStaleExternalAnalysisDevices()
}

const scheduleExternalLibraryAnalysisReconcile = (
  kind: ExternalLibraryKind,
  sourcePath: string,
  snapshot: ExternalLibrarySnapshot
) => {
  const requestKey = `${kind}:${normalizeAbsolutePathKey(sourcePath)}`
  const previousRequest = analysisReconcileRequests.get(requestKey) || Promise.resolve()
  const request = previousRequest
    .catch(() => {})
    .then(() => reconcileExternalLibraryAnalysisCache(kind, sourcePath, snapshot))
  analysisReconcileRequests.set(requestKey, request)
  void request
    .finally(() => {
      if (analysisReconcileRequests.get(requestKey) === request) {
        analysisReconcileRequests.delete(requestKey)
      }
    })
    .catch(() => {})
}

const registerExternalLibraryAnalysisContexts = (
  kind: ExternalLibraryKind,
  sourcePath: string,
  tracks: Array<{ filePath?: unknown }>
) => {
  const sourceId = resolveExternalLibraryAnalysisSourceId(kind, sourcePath)
  void LibraryCacheDb.touchExternalAnalysisDevice('external-playback', sourceId, sourcePath)
  for (const track of tracks) {
    const filePath = String(track?.filePath || '').trim()
    if (!filePath) continue
    LibraryCacheDb.registerExternalAnalysisContext({
      sourceKind: 'external-playback',
      sourceId,
      rootPath: sourcePath,
      relativePath: buildExternalLibraryAnalysisEntry(filePath).relativePath,
      filePath
    })
  }
}

const readCurrentLibrary = (kind: ExternalLibraryKind, sourcePath: string) =>
  kind === 'serato'
    ? readSeratoLibrary(sourcePath, { hydrateTracks: false })
    : kind === 'engineDj'
      ? readEngineDesktop(sourcePath)
      : readTraktorCollection(path.resolve(sourcePath))

const readLibrary = async (
  kind: ExternalLibraryKind,
  sourcePath: string,
  preferCached = false,
  refreshAttempt = 0
) => {
  const cacheKey = `${kind}:${normalizeAbsolutePathKey(sourcePath)}`
  const sourceStamp =
    kind === 'serato' && preferCached ? undefined : await getExternalSourceStamp(kind, sourcePath)
  const cached = snapshotCache.get(cacheKey)
  if (cached && (kind === 'serato' && preferCached ? true : cached.sourceStamp === sourceStamp)) {
    return cached.snapshot
  }
  if (kind === 'serato' && cached && cached.sourceStamp !== sourceStamp) {
    clearSeratoTrackMetadataCache(sourcePath)
  }
  const activeRequest = snapshotRequests.get(cacheKey)
  if (activeRequest) {
    await activeRequest
    return await readLibrary(kind, sourcePath, preferCached)
  }

  const request = readCurrentLibrary(kind, sourcePath)
  snapshotRequests.set(cacheKey, request)
  let snapshot: ExternalLibrarySnapshot
  try {
    snapshot = await request
    snapshotCache.set(cacheKey, { snapshot, sourceStamp })
  } finally {
    if (snapshotRequests.get(cacheKey) === request) snapshotRequests.delete(cacheKey)
  }
  const sourceChangedDuringRead =
    (kind !== 'serato' || !preferCached) &&
    (await getExternalSourceStamp(kind, sourcePath)) !== sourceStamp
  if (sourceChangedDuringRead) {
    if (snapshotCache.get(cacheKey)?.snapshot === snapshot) snapshotCache.delete(cacheKey)
    if (refreshAttempt < 2) {
      return await readLibrary(kind, sourcePath, preferCached, refreshAttempt + 1)
    }
    return snapshot
  }
  scheduleExternalLibraryAnalysisReconcile(kind, sourcePath, snapshot)
  return snapshot
}

export const invalidateExternalLibrarySnapshot = (
  kind: ExternalLibraryKind,
  sourcePath: string
) => {
  const cacheKey = `${kind}:${normalizeAbsolutePathKey(sourcePath)}`
  snapshotCache.delete(cacheKey)
  if (kind === 'serato') clearSeratoTrackMetadataCache(sourcePath)
}

const parseRequest = (request: { kind?: ExternalLibraryKind; path?: string } | undefined) => {
  const kind = request?.kind
  const sourcePath = String(request?.path || '').trim()
  if (!sourcePath || !isExternalLibraryKind(kind)) {
    throw new Error('外部库类型或路径无效。')
  }
  if (
    kind === 'engineDj' &&
    normalizeAbsolutePathKey(sourcePath) !== normalizeAbsolutePathKey(getEngineDesktopPath())
  )
    throw new Error('请选择本机 Engine DJ 桌面曲库。')
  return { kind, sourcePath }
}

async function findMissingRows(kind: ExternalLibraryKind, sourcePath: string, externalId: string) {
  const snapshot = await readCurrentLibrary(kind, sourcePath)
  const playlist = snapshot.playlists.find((p) => p.id === externalId)
  if (!playlist || playlist.isFolder || playlist.isSmartPlaylist)
    throw new Error('请选择普通歌单。')
  const rows = buildExternalLibraryBrowserTracks(snapshot, getPlaylistNumericId(playlist)).tracks
  const missing: string[] = []
  for (const row of rows) {
    if (!path.isAbsolute(row.filePath)) continue
    try {
      await fs.stat(row.filePath)
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        (error.code === 'ENOENT' || error.code === 'ENOTDIR')
      ))
        throw error
      // Do not clean membership on an unplugged disk.
      const volume =
        process.platform === 'win32'
          ? path.parse(row.filePath).root
          : row.filePath.match(/^\/Volumes\/[^/]+/)?.[0]
      if (volume) await fs.stat(volume)
      missing.push(row.rowKey)
    }
  }
  return missing
}

export function registerExternalLibraryHandlers() {
  ipcMain.handle('external-library:probe', async () => await probeExternalLibraries())

  ipcMain.handle('external-library:import-tracks', (event, request: ExternalLibraryImportRequest) =>
    mutateExternalLibrary(event, {
      kind: request.kind,
      path: request.path,
      operation: 'write-tracks',
      externalId: request.externalId,
      returnStoredPaths: request.returnStoredPaths,
      importRequest: request
    })
  )

  ipcMain.handle(
    'external-library:source-revision',
    async (_event, request: { kind?: ExternalLibraryKind; path?: string }) => {
      const { kind, sourcePath } = parseRequest(request)
      return { revision: await getExternalSourceStamp(kind, sourcePath) }
    }
  )

  ipcMain.handle('external-library:missing-rows', async (_event, request) => {
    const { kind, sourcePath } = parseRequest(request)
    return findMissingRows(kind, sourcePath, request.externalId)
  })

  ipcMain.handle(
    'external-library:check-write',
    async (_event, request: { kind?: ExternalLibraryKind; path?: string; storageDir?: string }) => {
      const { kind, sourcePath } = parseRequest(request)
      if (kind === 'serato' && isSeratoV4SourcePath(sourcePath)) {
        await checkSeratoRootWrite(sourcePath)
        if (request.storageDir !== undefined)
          return canStoreSeratoRootTracks(sourcePath, request.storageDir)
      } else if (kind === 'serato') await assertSeratoClosed()
      if (kind === 'traktor') await assertTraktorClosed()
      if (kind === 'engineDj') await assertEngineClosed()
      return true
    }
  )

  ipcMain.handle(
    'external-library:read',
    async (_event, request: { kind?: ExternalLibraryKind; path?: string }) => {
      const { kind, sourcePath } = parseRequest(request)
      return await readLibrary(kind, sourcePath)
    }
  )

  const mutateExternalLibrary = async (
    event: IpcMainInvokeEvent,
    request: {
      kind?: ExternalLibraryKind
      path?: string
      operation?:
        | 'create-playlist'
        | 'create-folder'
        | 'rename'
        | 'move'
        | 'delete'
        | 'remove-tracks'
        | 'reorder-tracks'
        | 'write-tracks'
        | 'append-existing-tracks'
      externalId?: string
      parentExternalId?: string
      name?: string
      missingOnly?: boolean
      rowKeys?: string[]
      targetIndex?: number
      seq?: number
      playlistId?: number
      sourcePlaylistId?: number
      storageDir?: string
      sourcePathsForRetention?: string[]
      returnStoredPaths?: boolean
      trackPaths?: string[]
      trackPathMappings?: Array<{ sourcePath: string; storedPath: string }>
      trackCueMappings?: Array<{ storedPath: string; hotCues?: SeratoHotCue[] }>
      trackMetadata?: ExternalTrackMetadata[]
      importRequest?: ExternalLibraryImportRequest
    }
  ): Promise<ExternalLibraryMutationResponse> => {
    const { kind, sourcePath } = parseRequest(request)
    const libraryDir = store.databaseDir
    let copiedPaths: string[] = []
    try {
      const seratoRoot = kind === 'serato' && isSeratoV4SourcePath(sourcePath)
      if (seratoRoot) await checkSeratoRootWrite(sourcePath)
      else if (kind === 'serato') await assertSeratoClosed()
      const importedTracks = request.importRequest?.tracks
      const inputPaths = request.importRequest
        ? Array.isArray(importedTracks)
          ? importedTracks.map((track) => track?.filePath)
          : []
        : request.trackPaths
      const requestedSources = request.sourcePathsForRetention
      const retentionSources =
        request.returnStoredPaths &&
        request.operation === 'write-tracks' &&
        Array.isArray(inputPaths) &&
        inputPaths.every((file) => typeof file === 'string' && file.trim()) &&
        (request.importRequest ||
          (Array.isArray(requestedSources) &&
            requestedSources.length === inputPaths.length &&
            inputPaths.every(
              (file, index) =>
                typeof requestedSources[index] === 'string' &&
                normalizeAbsolutePathKey(file) === normalizeAbsolutePathKey(requestedSources[index])
            )))
          ? inputPaths
          : []
      const sourceVersions = retentionSources.length
        ? await captureSourceVersions(retentionSources)
        : undefined
      if (request.importRequest) {
        if (kind === 'engineDj') throw new Error('Engine DJ 使用曲库自身的导入流程。')
        if (kind === 'traktor') await assertTraktorClosed()
        if (
          seratoRoot &&
          !canStoreSeratoRootTracks(sourcePath, request.importRequest.targetRootDir)
        )
          throw new Error('请选择本机 Serato 曲库所在磁盘上的曲目存放目录。')
        const copied = await copyExternalLibraryImport(request.importRequest, (progress) => {
          if (!event.sender.isDestroyed()) event.sender.send('progressSet', progress)
        })
        if (!copied.ok) return { ok: false, summary: copied.summary }
        const tracks = request.importRequest.tracks
        copiedPaths = copied.summary.copiedTracks.map((track) => track.filePath)
        request = {
          ...request,
          trackPaths: copiedPaths,
          trackMetadata: tracks.map(({ filePath, ...track }, index) => ({
            ...track,
            storedPath: copiedPaths[index]
          })),
          trackPathMappings:
            kind === 'serato'
              ? tracks.map((track, index) => ({
                  sourcePath: track.filePath,
                  storedPath: copiedPaths[index]
                }))
              : undefined
        }
      }
      const operation =
        request.operation === 'append-existing-tracks'
          ? 'write-tracks'
          : request.operation || 'rename'
      if (kind !== 'engineDj' && request.operation === 'append-existing-tracks') {
        // Writes reconcile the source against disk, never against the view snapshot.
        const source =
          kind === 'serato'
            ? await readSeratoLibrary(sourcePath, { hydrateTracks: false })
            : await readTraktorCollection(path.resolve(sourcePath))
        const sourcePlaylistId = Number(request.sourcePlaylistId)
        const requestedPaths = Array.isArray(request.trackPaths) ? request.trackPaths : []
        const sourcePaths = new Set(
          selectSnapshotTracks(source, sourcePlaylistId).map((track) =>
            normalizeAbsolutePathKey(track.filePath)
          )
        )
        if (
          !Number.isSafeInteger(sourcePlaylistId) ||
          sourcePlaylistId <= 0 ||
          !requestedPaths.length ||
          requestedPaths.some((filePath) => !sourcePaths.has(normalizeAbsolutePathKey(filePath)))
        ) {
          throw new Error('来源歌单的曲目已变化，请刷新后重试。')
        }
        const target = source.playlists.find((playlist) => playlist.id === request.externalId)
        if (!target || target.isFolder || target.isSmartPlaylist)
          throw new Error('目标必须是普通歌单。')
        if (
          request.trackCueMappings?.length ||
          request.trackMetadata?.length ||
          request.trackPathMappings?.length
        ) {
          throw new Error('库内添加曲目不能修改音频文件或曲目分析信息。')
        }
      }
      if (request.missingOnly) {
        if (operation !== 'remove-tracks' || !request.externalId)
          throw new Error('无效的清理请求。')
        const missing = new Set(await findMissingRows(kind, sourcePath, request.externalId))
        request.rowKeys = request.rowKeys?.filter((key) => missing.has(key))
        if (!request.rowKeys?.length)
          return { ok: true, summary: { errorMessage: '', removedCount: 0 } }
      }
      let summary: Omit<ExternalLibraryMutationResponse['summary'], 'errorMessage'>
      let skippedGridCount = 0
      if (kind === 'serato') {
        const metadata = new Map(request.trackMetadata?.map((m) => [m.storedPath, m]))
        const cuesByPath = new Map(request.trackCueMappings?.map((m) => [m.storedPath, m.hotCues]))
        let mappedMemoryCueCount = 0
        const pending: SeratoTrackTags[] = []
        const targets = new Set([...metadata.keys(), ...cuesByPath.keys()])
        const trackPaths = new Set(request.trackPaths?.map(normalizeAbsolutePathKey))
        for (const target of targets) {
          if (operation !== 'write-tracks' || !trackPaths.has(normalizeAbsolutePathKey(target)))
            throw new Error('标记写入目标与本次导出的曲目不一致。')
        }
        for (const storedPath of targets) {
          const meta = metadata.get(storedPath)
          const hot = cuesByPath.get(storedPath) ?? meta?.hotCues ?? []
          const memory = meta?.memoryCues ?? []
          const grid = meta?.beatGridMap
          if (
            grid &&
            !hot.length &&
            !memory.length &&
            !seratoTagExtensions.has(path.extname(storedPath).toLowerCase())
          ) {
            skippedGridCount++
            continue
          }
          pending.push({ filePath: storedPath, cues: hot, grid, memory })
          mappedMemoryCueCount += memory.length
        }
        if (pending.length && isSeratoV4SourcePath(sourcePath))
          checkSeratoRootTrackFiles(sourcePath, request.trackPaths ?? [])
        await writeSeratoTrackTags(pending)
        summary = isSeratoV4SourcePath(sourcePath)
          ? await mutateSeratoRoot({
              ...request,
              sourcePath,
              operation,
              existingOnly: request.operation === 'append-existing-tracks'
            })
          : await mutateSeratoCrate({
              operation,
              sourcePath,
              externalId: request.externalId,
              parentExternalId: request.parentExternalId,
              name: request.name,
              rowKeys: request.rowKeys,
              targetIndex: request.targetIndex,
              seq: request.seq,
              trackPaths: request.trackPaths,
              trackPathMappings: request.trackPathMappings
            })
        if (mappedMemoryCueCount) summary.mappedMemoryCueCount = mappedMemoryCueCount
      } else if (kind === 'engineDj') {
        const append = request.operation === 'append-existing-tracks'
        if (
          append &&
          (!Number.isSafeInteger(request.sourcePlaylistId) ||
            Number(request.sourcePlaylistId) <= 0 ||
            !request.trackPaths?.length ||
            request.trackMetadata?.length ||
            request.trackCueMappings?.length ||
            request.trackPathMappings?.length)
        )
          throw new Error('来源歌单或曲目无效。')
        summary = await mutateEngineDesktop(
          {
            ...request,
            operation,
            sourcePath,
            sourcePlaylistId: append ? request.sourcePlaylistId : undefined
          },
          loadEngineExportOverview
        )
      } else {
        summary = await mutateTraktorCollection({
          operation,
          sourcePath,
          externalId: request.externalId,
          parentExternalId: request.parentExternalId,
          name: request.name,
          rowKeys: request.rowKeys,
          targetIndex: request.targetIndex,
          seq: request.seq,
          trackPaths: request.trackPaths,
          trackMetadata: request.trackMetadata
        })
      }
      const writtenSummary = { errorMessage: '', ...summary, skippedGridCount }
      try {
        invalidateExternalLibrarySnapshot(kind, sourcePath)
        const snapshot = request.returnStoredPaths
          ? await readCurrentLibrary(kind, sourcePath)
          : await readLibrary(kind, sourcePath, false)
        const selected = summary.externalId
          ? snapshot.playlists.find((item) => item.id === summary.externalId)
          : undefined
        const written =
          request.returnStoredPaths && request.operation === 'write-tracks'
            ? kind === 'engineDj'
              ? summary.storedPaths
              : request.trackPaths
            : undefined
        const reusableSources =
          !skippedGridCount && written && selected && sourceVersions
            ? await recyclableSources(
                retentionSources,
                written,
                selectSnapshotTracks(snapshot, getPlaylistNumericId(selected)).map(
                  (t) => t.filePath
                ),
                sourceVersions,
                snapshot.tracks.map((track) => track.filePath)
              )
            : undefined
        const parent = summary.parentExternalId
          ? snapshot.playlists.find((item) => item.id === summary.parentExternalId)
          : undefined
        return {
          ok: true,
          summary: {
            ...writtenSummary,
            recyclableSourcePaths: reusableSources?.map((file) => file.filePath),
            recyclePlan: reusableSources?.length
              ? { libraryDir, files: reusableSources }
              : undefined,
            playlistId: selected ? getPlaylistNumericId(selected) : undefined,
            parentExternalId: parent?.id || summary.parentExternalId
          }
        }
      } catch (error) {
        log.error('[external-library] failed to refresh after a committed write', error)
        return { ok: true, summary: { ...writtenSummary, refreshFailed: true } }
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        summary: {
          errorMessage: await cleanupExternalLibraryImport(copiedPaths, errorMessage)
        }
      }
    }
  }
  ipcMain.handle('external-library:mutate', (event, request) => {
    // The internal import payload is accepted only by the dedicated import channel.
    return mutateExternalLibrary(event, { ...request, importRequest: undefined })
  })

  ipcMain.handle(
    'external-library:load-tree',
    async (_event, request: { kind?: ExternalLibraryKind; path?: string }) => {
      const { kind, sourcePath } = parseRequest(request)
      return buildExternalLibraryBrowserTree(await readLibrary(kind, sourcePath))
    }
  )

  ipcMain.handle(
    'external-library:load-playlist-tracks',
    async (
      _event,
      request: { kind?: ExternalLibraryKind; path?: string; playlistId?: number; fresh?: boolean }
    ) => {
      const { kind, sourcePath } = parseRequest(request)
      const playlistId = Math.max(0, Number(request?.playlistId) || 0)
      if (!playlistId) throw new Error('外部库歌单无效。')
      const snapshot = request.fresh
        ? await readCurrentLibrary(kind, sourcePath)
        : await readLibrary(kind, sourcePath)
      const targetPlaylist =
        kind === 'engineDj'
          ? snapshot.playlists.find((p) => getPlaylistNumericId(p) === playlistId)
          : undefined
      const engineSmartTargets =
        kind === 'engineDj' && targetPlaylist
          ? targetPlaylist.isFolder
            ? collectExternalFolderPlaylists(snapshot, playlistId).filter((p) => p.isSmartPlaylist)
            : targetPlaylist.isSmartPlaylist
              ? [targetPlaylist]
              : []
          : []
      const view = engineSmartTargets.length
        ? (() => {
            const resolvedById = withEngineDb(
              sourcePath,
              false,
              (db) =>
                new Map(
                  engineSmartTargets.map((smart) => [
                    smart.id,
                    engineSmartlistMembers(
                      db,
                      engineRoot(sourcePath),
                      smart.id.slice(smartPrefix.length)
                    )
                  ])
                )
            )
            return {
              ...snapshot,
              playlists: snapshot.playlists.map((item) =>
                resolvedById.has(item.id) ? { ...item, trackIds: resolvedById.get(item.id)! } : item
              )
            }
          })()
        : snapshot
      const selectedTracks = selectSnapshotTracks(view, playlistId)
      const browserSnapshot = {
        ...view,
        tracks:
          kind === 'serato'
            ? request.fresh
              ? (await hydrateSeratoTracks(selectedTracks)).tracks
              : await hydrateSeratoTrackSubset(sourcePath, selectedTracks)
            : kind === 'engineDj'
              ? hydrateEngineTracks(sourcePath, selectedTracks)
              : await hydrateTraktorTrackTimeBases(selectedTracks)
      }
      const result = buildExternalLibraryBrowserTracks(browserSnapshot, playlistId)
      registerExternalLibraryAnalysisContexts(kind, sourcePath, result.tracks)
      return {
        ...result,
        tracks: await hydrateExternalLibraryTracksFromAnalysisCache(result.tracks)
      }
    }
  )

  ipcMain.handle(
    'external-library:load-waveform-overviews',
    async (
      _event,
      request: { kind?: ExternalLibraryKind; path?: string; filePaths?: string[] }
    ) => {
      const { kind, sourcePath } = parseRequest(request)
      const filePaths = Array.from(
        new Set(
          (Array.isArray(request?.filePaths) ? request.filePaths : [])
            .map((filePath) => String(filePath || '').trim())
            .filter(Boolean)
        )
      ).slice(0, 128)
      if (!filePaths.length) return { items: [] }
      const snapshot = await readLibrary(kind, sourcePath, true)
      const requestedPathSet = new Set(filePaths.map(normalizeAbsolutePathKey))
      const requestedTracks = snapshot.tracks.filter((track) =>
        requestedPathSet.has(normalizeAbsolutePathKey(track.filePath))
      )
      const native =
        kind === 'engineDj'
          ? loadEngineOverviews(snapshot, filePaths)
          : kind === 'traktor'
            ? await loadTraktorStripePreviews(snapshot, filePaths)
            : buildSeratoWaveformOverviews(
                {
                  ...snapshot,
                  tracks: await hydrateSeratoTrackSubset(sourcePath, requestedTracks)
                },
                filePaths
              )
      const tracksByPath = new Map(
        requestedTracks.map((track) => [normalizeAbsolutePathKey(track.filePath), track.filePath])
      )
      const items = []
      for (const item of native) {
        const file = tracksByPath.get(normalizeAbsolutePathKey(item.filePath))
        const data = item.data ?? (file ? await desktopAudioPreview(file) : null)
        items.push({ filePath: item.filePath, data })
      }
      return { items }
    }
  )
}
