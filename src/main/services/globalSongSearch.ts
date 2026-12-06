import path from 'node:path'
import fs from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { isMainThread } from 'node:worker_threads'
import { getLibraryDb, type SqliteDatabase } from '../libraryDb'
import { loadLibraryNodes, type LibraryNodeRow } from '../libraryTreeDb'
import { resolveCacheFilePath, resolveCacheListRootAbs } from '../libraryCacheDb'
import store from '../store'
import { getCoreFsDirName } from '../utils'
import type { ISongInfo } from '../../types/globals'
import { log } from '../log'
import { isPackagedRcMainProcess } from './rcDiagnosticEnvironment'
import { beginMainThreadActivity, endMainThreadActivity } from './mainProcessActivityTraceState'
import { scanSongListOffMainThread, verifyPlaylistCacheOffMainThread } from './songListScanWorker'
import type { SetMatchTrack } from '../../shared/pastedSet'
import { waitForForegroundSongCacheRead } from './foregroundSongCacheRead'
import {
  readSongSearchPageResilient,
  releaseSongSearchRebuildConnection
} from './songSearchRebuildWorker'
import {
  foldSongSearchText,
  normalizeSongSearchText,
  songSearchTerm
} from '../../shared/songSearchText'
import { collectSongSearchTerms } from './songSearchProjection'
import { RECYCLE_BIN_UUID } from '../../shared/recycleBin'

type CoreLibraryName = 'FilterLibrary' | 'CuratedLibrary' | 'MixtapeLibrary' | 'RecycleBin'

type SearchDoc = {
  id: string
  filePath: string
  fileName: string
  title: string
  artist: string
  album: string
  genre: string
  label: string
  duration: string
  keyText: string
  bpm?: number
  container: string
  songListUUID: string
  songListName: string
  songListPath: string
  libraryName: CoreLibraryName
  searchText: string
  searchCompact: string
  searchFolded: string
  titleNorm: string
  artistNorm: string
  albumNorm: string
  genreNorm: string
  labelNorm: string
  keyNorm: string
  containerNorm: string
  fileNameNorm: string
  songListNameNorm: string
  pathNorm: string
}

type PlaylistMeta = {
  uuid: string
  dirName: string
  relPath: string
  absPath: string
  normalizedAbsPath: string
  libraryName: CoreLibraryName
}

type GlobalSongSearchResultItem = {
  id: string
  filePath: string
  fileName: string
  title: string
  artist: string
  album: string
  genre: string
  label: string
  duration: string
  keyText: string
  bpm?: number
  container: string
  songListUUID: string
  songListName: string
  songListPath: string
  libraryName: CoreLibraryName
  score: number
}

type GlobalSongSearchQueryResult = {
  items: GlobalSongSearchResultItem[]
  matchedCount: number
  tookMs: number
  indexedCount: number
  snapshotAt: number
}

type PlaylistFastLoadResult = {
  hit: boolean
  items: ISongInfo[]
  missingWaveformFilePaths: string[]
  tookMs: number
  snapshotAt: number
  /** 命中时带上扫描根与文件身份摘要，调用方据此把视图快照补上（见 songSearchHandlers）。 */
  listRoot: string
  identityDigest: string
}

export type MarkGlobalSongSearchDirtyOptions = {
  songListUUID?: string
  songListUUIDs?: string[]
}

const SEARCH_MAX_LIMIT = 200
const DEFAULT_LIMIT = 80
const AUTO_REBUILD_AGE_MS = 20000
const SEARCH_REBUILD_YIELD_EVERY_ROWS = 40
const SEARCH_REBUILD_DB_PAGE_ROWS = 160
const PLAYLIST_SCAN_PAUSE_MS = 15_000

type EnsureReadyOptions = {
  allowAgedStale?: boolean
}

const CORE_LIBRARY_NAME_SET = new Set<CoreLibraryName>([
  'FilterLibrary',
  'CuratedLibrary',
  'MixtapeLibrary',
  'RecycleBin'
])

const normalizePathForCompare = (input: string) => {
  if (!input) return ''
  let resolved = path.resolve(input).replace(/\\/g, '/')
  resolved = resolved.replace(/\/+$/g, '')
  if (process.platform === 'win32') {
    resolved = resolved.toLowerCase()
  }
  return resolved
}

const normalizeText = (input: unknown) => {
  const text = String(input || '').trim()
  if (!text) return ''
  return normalizeSongSearchText(text).replace(/\s+/g, ' ')
}

const compactText = (input: string) => input.replace(/\s+/g, '')

const splitQueryTokens = (input: string) =>
  input
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean)

const buildNgramSet = (input: string, n: number) => {
  const result = new Set<string>()
  if (!input || n <= 0) return result
  if (input.length <= n) {
    result.add(input)
    return result
  }
  for (let i = 0; i <= input.length - n; i += 1) {
    result.add(input.slice(i, i + n))
  }
  return result
}

const addToInvertedIndex = (
  index: Map<string, Set<number>>,
  terms: Iterable<string>,
  docIndex: number
) => {
  for (const term of terms) {
    if (!term) continue
    const bucket = index.get(term)
    if (bucket) {
      bucket.add(docIndex)
    } else {
      index.set(term, new Set<number>([docIndex]))
    }
  }
}

const intersectSets = (a: Set<number>, b: Set<number>) => {
  if (a.size === 0 || b.size === 0) return new Set<number>()
  const [small, large] = a.size <= b.size ? [a, b] : [b, a]
  const result = new Set<number>()
  for (const item of small) {
    if (large.has(item)) result.add(item)
  }
  return result
}

const resolveCoreLibraryName = (value: string): CoreLibraryName => {
  if (CORE_LIBRARY_NAME_SET.has(value as CoreLibraryName)) {
    return value as CoreLibraryName
  }
  return 'FilterLibrary'
}

const buildNodePathMap = (rows: readonly LibraryNodeRow[]) => {
  const childrenByParent = new Map<string, LibraryNodeRow[]>()
  for (const row of rows) {
    if (!row.parentUuid) continue
    const list = childrenByParent.get(row.parentUuid)
    if (list) {
      list.push(row)
    } else {
      childrenByParent.set(row.parentUuid, [row])
    }
  }
  const root = rows.find((row) => row.parentUuid === null && row.nodeType === 'root')
  if (!root) return new Map<string, string>()
  const pathByUuid = new Map<string, string>()
  pathByUuid.set(root.uuid, root.dirName)
  const queue: LibraryNodeRow[] = [root]
  for (let i = 0; i < queue.length; i += 1) {
    const current = queue[i]
    const basePath = pathByUuid.get(current.uuid)
    if (!basePath) continue
    const children = childrenByParent.get(current.uuid) || []
    for (const child of children) {
      const childPath = path.join(basePath, child.dirName)
      if (pathByUuid.has(child.uuid)) continue
      pathByUuid.set(child.uuid, childPath)
      queue.push(child)
    }
  }
  return pathByUuid
}

const resolveLibraryNameByRelativePath = (relativePath: string): CoreLibraryName => {
  const segments = relativePath.replace(/\\/g, '/').split('/').filter(Boolean)
  if (segments.length < 2) return 'FilterLibrary'
  const fsName = segments[1]
  const coreMap = new Map<string, CoreLibraryName>([
    [getCoreFsDirName('FilterLibrary'), 'FilterLibrary'],
    [getCoreFsDirName('CuratedLibrary'), 'CuratedLibrary'],
    [getCoreFsDirName('MixtapeLibrary'), 'MixtapeLibrary'],
    [getCoreFsDirName('RecycleBin'), 'RecycleBin']
  ])
  return coreMap.get(fsName) || resolveCoreLibraryName(fsName)
}

const resolveListRootAbsolute = (listRootRaw: string) => {
  const resolvedFromCache = resolveCacheListRootAbs(listRootRaw)
  if (resolvedFromCache) return resolvedFromCache
  if (path.isAbsolute(listRootRaw)) return listRootRaw
  if (store.databaseDir) return path.join(store.databaseDir, listRootRaw)
  return listRootRaw
}

const yieldToNodeMainLoop = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve)
  })

class GlobalSongSearchEngine {
  private docs: SearchDoc[] = []
  private allDocIndices: number[] = []
  private trigramIndex = new Map<string, Set<number>>()
  private bigramIndex = new Map<string, Set<number>>()
  private charIndex = new Map<string, Set<number>>()
  private indexedPlaylistIds = new Set<string>()
  private knownPlaylists = new Set<string>()

  private dirty = true
  private revision = 0
  private snapshotDb: SqliteDatabase | null = null
  private dirtyPlaylists = new Set<string>()
  private ready = false
  private lastBuiltAt = 0
  private buildingPromise: Promise<void> | null = null

  markDirty(_reason?: string, options?: MarkGlobalSongSearchDirtyOptions) {
    const uuids = [
      ...(typeof options?.songListUUID === 'string' ? [options.songListUUID] : []),
      ...(Array.isArray(options?.songListUUIDs) ? options.songListUUIDs : [])
    ]
      .map((uuid) => String(uuid || '').trim())
      .filter(Boolean)

    this.dirty = true
    this.revision++
    if (uuids.length === 0) {
      for (const uuid of this.knownPlaylists) this.dirtyPlaylists.add(uuid)
      return
    }
    for (const uuid of uuids) this.dirtyPlaylists.add(uuid)
  }

  getStats() {
    return {
      ready: this.ready,
      dirty: this.dirty,
      dirtyPlaylistCount: this.dirtyPlaylists.size,
      indexedCount: this.docs.length,
      playlistCount: this.indexedPlaylistIds.size,
      snapshotAt: this.lastBuiltAt
    }
  }

  async warmup(force = false) {
    await this.ensureReady(force)
    return this.getStats()
  }

  async query(keyword: string, limit = DEFAULT_LIMIT): Promise<GlobalSongSearchQueryResult> {
    const started = Date.now()
    const tokens = [...new Set(splitQueryTokens(normalizeText(keyword)))].map(songSearchTerm)
    if (!tokens.length)
      return { items: [], matchedCount: 0, tookMs: 0, indexedCount: 0, snapshotAt: 0 }
    await this.ensureReady(false, { allowAgedStale: true })

    const safeLimit = Number.isFinite(limit)
      ? Math.max(1, Math.min(SEARCH_MAX_LIMIT, Math.trunc(limit)))
      : DEFAULT_LIMIT
    let candidateSet: Set<number> | null = null
    for (const token of tokens) {
      const indexedCandidates = this.getIndexedCandidatesByToken(token.folded || token.literal)
      if (indexedCandidates) {
        candidateSet = candidateSet
          ? intersectSets(candidateSet, indexedCandidates)
          : indexedCandidates
      }
      if (candidateSet && candidateSet.size === 0) {
        return {
          items: [],
          matchedCount: 0,
          tookMs: Date.now() - started,
          indexedCount: this.docs.length,
          snapshotAt: this.lastBuiltAt
        }
      }
    }

    const candidateIndices = candidateSet ? Array.from(candidateSet) : this.allDocIndices
    const exactMatches: GlobalSongSearchResultItem[] = []
    const foldedMatches: GlobalSongSearchResultItem[] = []
    for (const docIndex of candidateIndices) {
      const doc = this.docs[docIndex]
      if (!doc) continue
      let exact = true
      const matched = tokens.every(({ literal, folded }) => {
        if (doc.searchText.includes(literal) || doc.searchCompact.includes(literal)) return true
        exact = false
        return !!folded && doc.searchFolded.includes(folded)
      })
      if (!matched) continue
      const score = this.calculateScore(doc, tokens, exact)
      const group = exact ? exactMatches : foldedMatches
      group.push({
        id: doc.id,
        filePath: doc.filePath,
        fileName: doc.fileName,
        title: doc.title,
        artist: doc.artist,
        album: doc.album,
        genre: doc.genre,
        label: doc.label,
        duration: doc.duration,
        keyText: doc.keyText,
        bpm: doc.bpm,
        container: doc.container,
        songListUUID: doc.songListUUID,
        songListName: doc.songListName,
        songListPath: doc.songListPath,
        libraryName: doc.libraryName,
        score
      })
    }

    const compare = (a: GlobalSongSearchResultItem, b: GlobalSongSearchResultItem) => {
      if (b.score !== a.score) return b.score - a.score
      const titleCmp = a.title.localeCompare(b.title, 'zh-CN', { sensitivity: 'base' })
      if (titleCmp !== 0) return titleCmp
      const artistCmp = a.artist.localeCompare(b.artist, 'zh-CN', { sensitivity: 'base' })
      if (artistCmp !== 0) return artistCmp
      return a.filePath.localeCompare(b.filePath, 'zh-CN', { sensitivity: 'base' })
    }
    const items = exactMatches.sort(compare).slice(0, safeLimit)
    if (items.length < safeLimit) {
      items.push(...foldedMatches.sort(compare).slice(0, safeLimit - items.length))
    }

    return {
      items,
      matchedCount: exactMatches.length + foldedMatches.length,
      tookMs: Date.now() - started,
      indexedCount: this.docs.length,
      snapshotAt: this.lastBuiltAt
    }
  }

  async validateTarget(
    songListUUID: string,
    filePath: string,
    libraryName: string
  ): Promise<boolean> {
    if (!songListUUID || !path.isAbsolute(filePath)) return false
    const db = getLibraryDb()
    if (!db) return false
    const playlists = this.buildPlaylistMeta().byAbsPath
    const playlist = this.findPlaylistByPrefix(playlists, normalizePathForCompare(filePath))
    if (!playlist || playlist.uuid !== songListUUID || playlist.libraryName !== libraryName)
      return false
    const stats = await fs.stat(filePath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
      throw error
    })
    if (getLibraryDb() !== db || !stats?.isFile()) return false
    const current = this.findPlaylistMetaByUuid(songListUUID)
    return current?.absPath === playlist.absPath && current.libraryName === libraryName
  }

  getManagedSongLists() {
    const libraries = new Set([
      getCoreFsDirName('FilterLibrary'),
      getCoreFsDirName('CuratedLibrary')
    ])
    return [...this.buildPlaylistMeta().byAbsPath.values()].filter((p) =>
      libraries.has(p.relPath.split(path.sep)[1])
    )
  }

  async readManagedSongList(playlist: PlaylistMeta) {
    const databaseDir = store.databaseDir
    const database = getLibraryDb()
    if (path.join(databaseDir, playlist.relPath) !== playlist.absPath)
      throw new Error('Source library changed')
    const result = await scanSongListOffMainThread({
      databaseDir,
      scanPath: playlist.absPath,
      songListUUID: playlist.uuid,
      audioExt: store.settingConfig.audioExt || []
    })
    if (databaseDir !== store.databaseDir || database !== getLibraryDb())
      throw new Error('Source library changed')
    return result.scanData
  }

  async getSetMatchCatalog(isCanceled: () => boolean): Promise<SetMatchTrack[]> {
    const databaseDir = store.databaseDir
    const database = getLibraryDb()
    const catalog: SetMatchTrack[] = []
    for (const playlist of this.getManagedSongLists()) {
      if (isCanceled()) return []
      if (store.databaseDir !== databaseDir || getLibraryDb() !== database)
        throw new Error('Source library changed')
      const songListPath = playlist.relPath.split(path.sep).join('/')
      // The search index only contains previously opened playlists. Scan on the existing worker
      // so a newly imported playlist is also available on the very first paste.
      const songs = await this.readManagedSongList(playlist)
      if (isCanceled()) return []
      if (store.databaseDir !== databaseDir || getLibraryDb() !== database) {
        throw new Error('Source library changed')
      }
      for (const song of songs)
        catalog.push({
          filePath: song.filePath,
          fileName: song.fileName,
          title: song.title?.trim() || song.fileName,
          artist: song.artist?.trim() || '',
          duration: song.duration,
          songListUUID: playlist.uuid,
          songListPath
        })
    }
    return catalog
  }

  async getPlaylistFastLoad(songListUUID: string): Promise<PlaylistFastLoadResult> {
    const started = Date.now()
    const normalizedUuid = String(songListUUID || '').trim()
    const miss = (): PlaylistFastLoadResult => ({
      hit: false,
      items: [],
      missingWaveformFilePaths: [],
      tookMs: Date.now() - started,
      snapshotAt: this.lastBuiltAt,
      listRoot: '',
      identityDigest: ''
    })
    if (!normalizedUuid) return miss()

    // 打开歌单不能等全库索引重建；核对走 worker，搜歌索引在后台补。
    if (!this.ready) this.startBackgroundRebuild('playlist-fast-load-cold')
    else if (this.dirty) this.startBackgroundRebuild('playlist-fast-load-dirty')

    const db = getLibraryDb()
    const playlistMeta = this.findPlaylistMetaByUuid(normalizedUuid)
    if (!db || !playlistMeta?.absPath) return miss()

    try {
      const verified = await verifyPlaylistCacheOffMainThread({
        scanPath: playlistMeta.absPath,
        audioExt: store.settingConfig.audioExt || [],
        songListUUID: normalizedUuid,
        databaseDir: store.databaseDir
      })
      if (
        !verified?.cacheIdentityVerified ||
        getLibraryDb() !== db ||
        this.findPlaylistMetaByUuid(normalizedUuid)?.absPath !== playlistMeta.absPath
      )
        return miss()
      return {
        hit: true,
        items: verified.scanData,
        missingWaveformFilePaths: Array.isArray(verified.missingWaveformFilePaths)
          ? verified.missingWaveformFilePaths
          : [],
        tookMs: Date.now() - started,
        snapshotAt: this.lastBuiltAt,
        listRoot: playlistMeta.absPath,
        identityDigest: String(verified.identityDigest || '')
      }
    } catch {
      return miss()
    }
  }

  private getOrCreateRebuildTask() {
    if (!this.buildingPromise) {
      // 不能从 IPC 调用栈直接进入 rebuild：async 函数会在首个 await 前同步执行，
      // 曾经这里的 SQLite 全量 .all() 会让“打开歌单”连 loading 都来不及画出。
      this.buildingPromise = new Promise<void>((resolve, reject) => {
        setImmediate(() => {
          void this.rebuild().then(resolve, reject)
        })
      }).finally(() => {
        this.buildingPromise = null
      })
    }
    return this.buildingPromise
  }

  private startBackgroundRebuild(reason: string) {
    void this.getOrCreateRebuildTask().catch((error) => {
      log.error(`[song-search] rebuild failed (${reason})`, error)
    })
  }

  private async ensureReady(force = false, options?: EnsureReadyOptions) {
    const currentDb = getLibraryDb()
    if (force || !this.ready || this.dirty || this.snapshotDb !== currentDb) {
      await this.getOrCreateRebuildTask()
      // A rebuild already in flight may belong to the previous database.
      if (this.snapshotDb !== getLibraryDb()) await this.getOrCreateRebuildTask()
      if (this.snapshotDb !== getLibraryDb()) throw new Error('SONG_SEARCH_LIBRARY_CHANGED')
      return
    }

    if (Date.now() - this.lastBuiltAt <= AUTO_REBUILD_AGE_MS) return
    if (options?.allowAgedStale && this.docs.length) this.startBackgroundRebuild('stale')
    else await this.getOrCreateRebuildTask()
    if (this.snapshotDb !== getLibraryDb()) throw new Error('SONG_SEARCH_LIBRARY_CHANGED')
  }

  private async rebuild() {
    const db = getLibraryDb()
    const revision = this.revision
    if (!db) {
      this.snapshotDb = null
      this.docs = []
      this.allDocIndices = []
      this.trigramIndex = new Map()
      this.bigramIndex = new Map()
      this.charIndex = new Map()
      this.indexedPlaylistIds = new Set()
      this.knownPlaylists = new Set()
      this.lastBuiltAt = Date.now()
      this.ready = true
      this.dirty = false
      this.dirtyPlaylists = new Set()
      return
    }

    const playlistInfo = this.buildPlaylistMeta()
    const docs: SearchDoc[] = []
    const trigramIndex = new Map<string, Set<number>>()
    const bigramIndex = new Map<string, Set<number>>()
    const charIndex = new Map<string, Set<number>>()
    const indexedPlaylistIds = new Set<string>()
    const knownPlaylists = new Set<string>(playlistInfo.knownUuids)
    const indexedPaths = new Set<string>()
    const listRoots = new Map<string, string>()

    let processedRows = 0
    let lastRowId = 0
    const readMode = {
      useInProcess: !isMainThread || db.inTransaction || db.memory,
      loggedFailure: false
    }
    const rcDiagnostics =
      isPackagedRcMainProcess() ||
      (process.type === 'browser' && process.env.FRKB_APP_PACKAGED === '0')
    const rebuildStartedAt = performance.now()
    let totalReadMs = 0
    let totalIndexMs = 0
    let lastRebuildProgressLogAt = rebuildStartedAt
    let pageActivityId: number | null = null
    const endPageActivity = () => {
      if (pageActivityId === null) return
      endMainThreadActivity(pageActivityId)
      pageActivityId = null
    }
    // 15 秒是这一次重建的总等待预算。只避开正在读缓存的 worker，扫完后的修复不再占着它。
    const foregroundReadPauseDeadline = Date.now() + PLAYLIST_SCAN_PAUSE_MS
    try {
      while (getLibraryDb() === db) {
        await waitForForegroundSongCacheRead(foregroundReadPauseDeadline)
        if (getLibraryDb() !== db) return
        const queryStartedAt = performance.now()
        const page = await readSongSearchPageResilient(
          db,
          lastRowId,
          SEARCH_REBUILD_DB_PAGE_ROWS,
          readMode
        )
        const queryMs = performance.now() - queryStartedAt
        totalReadMs += queryMs
        if (page.length === 0 || getLibraryDb() !== db) break

        const indexStartedAt = performance.now()
        pageActivityId = beginMainThreadActivity({
          kind: 'sync',
          name: 'song-search:rebuild-page'
        })
        try {
          for (const row of page) {
            processedRows += 1
            if (Number.isFinite(row.rowId) && row.rowId > lastRowId) lastRowId = row.rowId
            if (!row.listRoot) continue

            let listRoot = listRoots.get(row.listRoot)
            if (listRoot === undefined) {
              listRoot = normalizePathForCompare(resolveListRootAbsolute(row.listRoot))
              listRoots.set(row.listRoot, listRoot)
            }
            const cachedPlaylist = this.findPlaylistByPrefix(playlistInfo.byAbsPath, listRoot)
            if (!cachedPlaylist) continue

            const filePath = resolveCacheFilePath(row.listRoot, row.filePathColumn)
            if (!filePath || !path.isAbsolute(filePath)) continue
            const normalizedFile = normalizePathForCompare(filePath)
            const playlist = this.findPlaylistByPrefix(playlistInfo.byAbsPath, normalizedFile)
            if (!playlist || playlist.uuid !== cachedPlaylist.uuid) continue
            const songListUUID = playlist.uuid
            const id = JSON.stringify([songListUUID, normalizedFile])
            if (indexedPaths.has(id)) continue
            indexedPaths.add(id)
            const songListName = playlist.dirName
            const songListPath = playlist.relPath.replace(/\\/g, '/')
            const libraryName = playlist.libraryName
            const fileName = row.fileName || path.basename(filePath)
            const fields = collectSongSearchTerms({
              title: row.title || fileName,
              artist: row.artist,
              album: row.album,
              genre: row.genre,
              label: row.label,
              fileName,
              fileFormat: row.fileFormat,
              container: row.container,
              duration: row.duration,
              bitrate: row.bitrate,
              keyText: row.keyText,
              bpm: row.bpm,
              libraryName,
              songListUUID,
              songListName,
              songListPath,
              filePath,
              extendedTerms: row.extendedTerms
            })
              .map(normalizeText)
              .filter(Boolean)
            const searchText = fields.join(' ')
            const searchCompact = fields.map(compactText).join(' ')
            const searchFolded = foldSongSearchText(searchText)
            const docIndex = docs.length
            docs.push({
              id,
              filePath,
              fileName,
              title: row.title || fileName,
              artist: row.artist,
              album: row.album,
              genre: row.genre,
              label: row.label,
              duration: row.duration,
              keyText: row.keyText,
              bpm: row.bpm ?? undefined,
              container: row.container,
              songListUUID,
              songListName,
              songListPath,
              libraryName,
              searchText,
              searchCompact,
              searchFolded,
              titleNorm: normalizeText(row.title || fileName),
              artistNorm: normalizeText(row.artist),
              albumNorm: normalizeText(row.album),
              genreNorm: normalizeText(row.genre),
              labelNorm: normalizeText(row.label),
              keyNorm: normalizeText(row.keyText),
              containerNorm: normalizeText(row.container),
              fileNameNorm: normalizeText(fileName),
              songListNameNorm: normalizeText(songListName),
              pathNorm: normalizeText(filePath)
            })
            // Keep literal punctuation searchable and index the grams that span an omitted mark.
            const indexedText =
              searchFolded === searchText
                ? searchCompact
                : searchCompact + ' ' + compactText(searchFolded)
            addToInvertedIndex(charIndex, new Set(indexedText), docIndex)
            addToInvertedIndex(bigramIndex, buildNgramSet(indexedText, 2), docIndex)
            addToInvertedIndex(trigramIndex, buildNgramSet(indexedText, 3), docIndex)
            indexedPlaylistIds.add(songListUUID)

            if (processedRows % SEARCH_REBUILD_YIELD_EVERY_ROWS === 0) {
              endPageActivity()
              await yieldToNodeMainLoop()
              if (getLibraryDb() !== db) return
              pageActivityId = beginMainThreadActivity({
                kind: 'sync',
                name: 'song-search:rebuild-page'
              })
            }
          }
        } finally {
          endPageActivity()
          totalIndexMs += performance.now() - indexStartedAt
        }

        if (rcDiagnostics && queryMs >= 1000) {
          log.warn('[song-search] slow rebuild page', {
            queryMs: Math.round(queryMs),
            offMainThread: !readMode.useInProcess,
            rowCount: page.length,
            lastRowId,
            processedRows
          })
        }
        const rebuildElapsedMs = performance.now() - rebuildStartedAt
        if (
          rcDiagnostics &&
          rebuildElapsedMs >= 5000 &&
          performance.now() - lastRebuildProgressLogAt >= 5000
        ) {
          lastRebuildProgressLogAt = performance.now()
          log.warn('[song-search] rebuild still running', {
            elapsedMs: Math.round(rebuildElapsedMs),
            processedRows,
            lastQueryMs: Math.round(queryMs),
            lastRowId
          })
        }
        await yieldToNodeMainLoop()
      }
    } finally {
      endPageActivity()
      await releaseSongSearchRebuildConnection().catch(() => undefined)
    }

    if (getLibraryDb() !== db) return

    this.snapshotDb = db
    this.docs = docs
    this.allDocIndices = docs.map((_, index) => index)
    this.trigramIndex = trigramIndex
    this.bigramIndex = bigramIndex
    this.charIndex = charIndex
    this.indexedPlaylistIds = indexedPlaylistIds
    this.knownPlaylists = knownPlaylists
    this.lastBuiltAt = Date.now()
    this.ready = true
    this.dirty = revision !== this.revision
    if (!this.dirty) this.dirtyPlaylists.clear()
    if (rcDiagnostics && performance.now() - rebuildStartedAt >= 5000) {
      // 临时诊断：没有进度日志不代表已完成，慢重建需要明确的完成记录。
      log.warn('[song-search] slow rebuild completed', {
        elapsedMs: Math.round(performance.now() - rebuildStartedAt),
        processedRows,
        indexedRows: docs.length,
        readMs: Math.round(totalReadMs),
        indexAndYieldMs: Math.round(totalIndexMs),
        otherWaitAndFinalizeMs: Math.round(
          Math.max(0, performance.now() - rebuildStartedAt - totalReadMs - totalIndexMs)
        )
      })
    }
  }

  private getIndexedCandidatesByToken(token: string) {
    const normalized = compactText(normalizeText(token))
    if (!normalized) return null
    if (normalized.length === 1) {
      return this.charIndex.get(normalized) || new Set<number>()
    }
    if (normalized.length === 2) {
      return this.bigramIndex.get(normalized) || new Set<number>()
    }
    const trigrams = Array.from(buildNgramSet(normalized, 3))
    if (!trigrams.length) return null
    let merged: Set<number> | null = null
    for (const gram of trigrams) {
      const bucket = this.trigramIndex.get(gram)
      if (!bucket) return new Set<number>()
      merged = merged ? intersectSets(merged, bucket) : new Set<number>(bucket)
      if (merged.size === 0) return merged
    }
    return merged
  }

  private calculateScore(
    doc: SearchDoc,
    tokens: ReturnType<typeof songSearchTerm>[],
    exact: boolean
  ) {
    let score = 0
    for (const { literal, folded } of tokens) {
      const token = exact ? literal : folded || literal
      const field = (value: string) => (exact || !folded ? value : foldSongSearchText(value))
      if (field(doc.titleNorm).startsWith(token)) {
        score += 60
      } else if (field(doc.titleNorm).includes(token)) {
        score += 40
      }
      if (field(doc.artistNorm).includes(token)) score += 25
      if (field(doc.albumNorm).includes(token)) score += 22
      if (field(doc.genreNorm).includes(token)) score += 20
      if (field(doc.labelNorm).includes(token)) score += 18
      if (field(doc.fileNameNorm).includes(token)) score += 20
      if (field(doc.keyNorm).includes(token)) score += 16
      if (field(doc.containerNorm).includes(token)) score += 14
      if (field(doc.songListNameNorm).includes(token)) score += 14
      if (field(doc.pathNorm).includes(token)) score += 10
    }
    return score
  }

  private buildPlaylistMeta(): {
    byAbsPath: Map<string, PlaylistMeta>
    knownUuids: Set<string>
  } {
    const rows = loadLibraryNodes(store.databaseDir) || []
    const byAbsPath = new Map<string, PlaylistMeta>()
    const knownUuids = new Set<string>()
    if (!rows.length || !store.databaseDir) return { byAbsPath, knownUuids }

    const pathByUuid = buildNodePathMap(rows)
    for (const row of rows) {
      const relPath = pathByUuid.get(row.uuid)
      if (!relPath) continue
      const absPath = path.join(store.databaseDir, relPath)
      const normalizedAbsPath = normalizePathForCompare(absPath)
      const libraryName = resolveLibraryNameByRelativePath(relPath)
      const isRecycleRoot = libraryName === 'RecycleBin' && relPath.split(path.sep).length === 2
      if (!isRecycleRoot && row.nodeType !== 'songList' && row.nodeType !== 'mixtapeList') continue
      const uuid = isRecycleRoot ? RECYCLE_BIN_UUID : row.uuid
      knownUuids.add(uuid)
      byAbsPath.set(normalizedAbsPath, {
        uuid,
        dirName: row.dirName,
        relPath,
        absPath,
        normalizedAbsPath,
        libraryName
      })
    }
    return { byAbsPath, knownUuids }
  }

  private findPlaylistByPrefix(
    map: Map<string, PlaylistMeta>,
    normalizedListRoot: string
  ): PlaylistMeta | undefined {
    let current = normalizedListRoot
    while (current) {
      const meta = map.get(current)
      if (meta) return meta
      const separator = current.lastIndexOf('/')
      if (separator < 0) return undefined
      current = current.slice(0, separator)
    }
    return undefined
  }

  private findPlaylistMetaByUuid(uuid: string): PlaylistMeta | undefined {
    const playlistInfo = this.buildPlaylistMeta()
    for (const meta of playlistInfo.byAbsPath.values()) {
      if (meta.uuid === uuid) return meta
    }
    return undefined
  }
}

const globalSongSearchEngine = new GlobalSongSearchEngine()

export const markGlobalSongSearchDirty = (
  reason?: string,
  options?: MarkGlobalSongSearchDirtyOptions
) => {
  globalSongSearchEngine.markDirty(reason, options)
}

export default globalSongSearchEngine
