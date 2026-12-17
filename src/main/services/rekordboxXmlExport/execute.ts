import path from 'path'
import { open } from 'node:fs/promises'
import store from '../../store'
import { getLogPath, log } from '../../log'
import { resolveLibraryPath } from '../../utils'
import { runWithConcurrency } from '../../nodeTaskUtils'
import { markGlobalSongSearchDirty } from '../globalSongSearch'
import { compactSongListTrackNumbersByFilePaths } from '../playlistTrackNumbers'
import { readTrackMetadata } from '../metadataEditor'
import { scanSongListOffMainThread } from '../songListScanWorker'
import { isCompletePlaylistScan } from '../playlistScanCompleteness'
import { loadSharedSongHotCueDefinition } from '../sharedSongHotCues'
import { loadSharedSongMemoryCueDefinition } from '../sharedSongMemoryCues'
import { moveFileToRecycleBin } from '../../recycleBinService'
import { listSetItemsByIds } from '../../setListDb'
import {
  protectSetReferencedFilesForDeletion,
  removeSetItemsByIdsWithCustodyCleanup
} from '../../ipc/setListHandlers'
import { resolveSetItemAbsPath } from '../setCustody'
import { normalizeSongHotCues } from '../../../shared/hotCues'
import { normalizeSongMemoryCues } from '../../../shared/memoryCues'
import { toOptionalTrackColorId, toOptionalTrackRating } from '../../../shared/trackAttributes'
import { sortByPlaylistTrackNumber } from '../../../shared/playlistTrackOrder'
import type {
  RekordboxXmlExportRequest,
  RekordboxXmlExportResponse
} from '../../../shared/rekordboxXmlExport'
import {
  stageTrackFiles,
  removeStagedExportFiles,
  createUniqueExportDirectory,
  readExportSourceVersion,
  assertExportSourceUnchanged
} from './fileStage'
import { buildRekordboxXml } from './xmlBuilder'
import {
  normalizePlaylistName,
  normalizeXmlFileName,
  sanitizePathSegment,
  validateExportRootDir,
  validateRequestLibrary,
  validateSelectedTrackInputs
} from './validate'
import {
  REKORDBOX_XML_EXPORT_CANCELLED,
  RekordboxXmlExportCancelledError,
  RekordboxXmlExportJobControl,
  RekordboxXmlExportResolvedTrack,
  RekordboxXmlExportStagedTrack,
  RekordboxXmlExportRunOptions
} from './types'

const activeJobControls = new Map<string, RekordboxXmlExportJobControl>()

const buildFailureResponse = (params: {
  errorCode: string
  errorMessage: string
  rolledBack: boolean
  cancelled: boolean
  retainedExportDir?: string
}): RekordboxXmlExportResponse => ({
  ok: false,
  summary: {
    errorCode: params.errorCode,
    errorMessage: params.errorMessage,
    rolledBack: params.rolledBack,
    libraryChanged: params.retainedExportDir ? null : false,
    retainedExportDir: params.retainedExportDir,
    cancelled: params.cancelled,
    logPath: getLogPath()
  }
})

const reportProgress = async (
  options: Pick<RekordboxXmlExportRunOptions, 'request' | 'reportProgress'>,
  payload: {
    titleKey: string
    now: number
    total: number
    isInitial?: boolean
    dismiss?: boolean
    noProgress?: boolean
    cancelable?: boolean
  }
) => {
  if (typeof options.reportProgress !== 'function') return
  await options.reportProgress({
    id: options.request.jobId,
    titleKey: payload.titleKey,
    now: payload.now,
    total: payload.total,
    isInitial: payload.isInitial,
    dismiss: payload.dismiss,
    noProgress: payload.noProgress,
    cancelable: !payload.dismiss && payload.cancelable !== false,
    cancelChannel: 'rekordbox-xml-export:cancel',
    cancelPayload: options.request.jobId
  })
}

const resolveSelectedTracks = (request: RekordboxXmlExportRequest) => {
  const validated = validateSelectedTrackInputs(
    request.source.kind === 'selected-tracks' ? request.source.tracks : []
  )
  if (!validated.ok) {
    return validated
  }
  const tracks: RekordboxXmlExportResolvedTrack[] = sortByPlaylistTrackNumber(validated.tracks).map(
    (track) => {
      const fallbackName = path.basename(track.filePath, path.extname(track.filePath))
      return {
        sourcePath: track.filePath,
        displayName: track.displayName || fallbackName,
        artist: typeof track.artist === 'string' ? track.artist : '',
        album: typeof track.album === 'string' ? track.album : '',
        genre: typeof track.genre === 'string' ? track.genre : '',
        label: typeof track.label === 'string' ? track.label : '',
        bitrate: typeof track.bitrate === 'number' ? track.bitrate : undefined,
        duration: typeof track.duration === 'string' ? track.duration : '',
        rating: toOptionalTrackRating(track.rating),
        colorId: toOptionalTrackColorId(track.colorId),
        hotCues: normalizeSongHotCues(track.hotCues),
        memoryCues: normalizeSongMemoryCues(track.memoryCues),
        setItemId: track.setItemId,
        setPlaylistUuid: track.setPlaylistUuid
      }
    }
  )
  return {
    ok: true as const,
    tracks
  }
}

const resolvePlaylistTracks = async (request: RekordboxXmlExportRequest) => {
  if (request.source.kind !== 'playlist') {
    return {
      ok: false as const,
      code: 'INVALID_SOURCE',
      message: '导出源类型无效。'
    }
  }
  const rendererPath = String(request.source.songListPath || '').trim()
  if (!rendererPath) {
    return {
      ok: false as const,
      code: 'PLAYLIST_PATH_REQUIRED',
      message: '缺少歌单路径。'
    }
  }
  const absolutePlaylistPath = resolveLibraryPath(rendererPath).absPath
  const result = await scanSongListOffMainThread({
    scanPath: absolutePlaylistPath,
    audioExt: store.settingConfig.audioExt,
    songListUUID: request.source.songListUUID,
    databaseDir: store.databaseDir
  })
  if (!isCompletePlaylistScan(result)) {
    return {
      ok: false as const,
      code: 'PLAYLIST_SCAN_INCOMPLETE',
      message: '歌单曲目未完整读取，请检查源文件后重新导出。'
    }
  }
  const scanData = Array.isArray(result?.scanData) ? result.scanData : []
  if (scanData.length === 0) {
    return {
      ok: false as const,
      code: 'NO_TRACKS',
      message: '当前歌单里没有可导出的曲目。'
    }
  }
  const orderedScanData = sortByPlaylistTrackNumber(scanData)
  return {
    ok: true as const,
    tracks: orderedScanData.map((item) => ({
      sourcePath: path.resolve(item.filePath),
      displayName:
        String(item.title || '').trim() ||
        path.basename(item.filePath, path.extname(item.filePath)),
      artist: typeof item.artist === 'string' ? item.artist : '',
      album: typeof item.album === 'string' ? item.album : '',
      genre: typeof item.genre === 'string' ? item.genre : '',
      label: typeof item.label === 'string' ? item.label : '',
      bitrate: typeof item.bitrate === 'number' ? item.bitrate : undefined,
      duration: typeof item.duration === 'string' ? item.duration : '',
      rating: toOptionalTrackRating(item.rating),
      colorId: toOptionalTrackColorId(item.colorId),
      hotCues: normalizeSongHotCues(item.hotCues),
      memoryCues: normalizeSongMemoryCues(item.memoryCues)
    }))
  }
}

const resolveSourceTracks = async (request: RekordboxXmlExportRequest) => {
  if (request.source.kind === 'selected-tracks') {
    return resolveSelectedTracks(request)
  }
  return await resolvePlaylistTracks(request)
}

const enrichTrackWithMetadata = async (track: RekordboxXmlExportResolvedTrack) => {
  try {
    const detail = await readTrackMetadata(track.sourcePath)
    if (!detail) return track
    const title = String(detail.title || '').trim()
    const artist = String(detail.artist || '').trim()
    const composer = String(detail.composer || '').trim()
    const album = String(detail.album || '').trim()
    const genre = String(detail.genre || '').trim()
    const label = String(detail.label || '').trim()
    const comment = String(detail.comment || '').trim()
    const year = String(detail.year || '').trim()
    const trackNumber =
      typeof detail.trackNo === 'number' && Number.isFinite(detail.trackNo) ? detail.trackNo : 0
    const discNumber =
      typeof detail.discNo === 'number' && Number.isFinite(detail.discNo) ? detail.discNo : 0
    const duration =
      typeof detail.durationSeconds === 'number' && Number.isFinite(detail.durationSeconds)
        ? `${String(Math.floor(detail.durationSeconds / 60)).padStart(2, '0')}:${String(
            detail.durationSeconds % 60
          ).padStart(2, '0')}`
        : track.duration
    return {
      ...track,
      displayName: title || track.displayName,
      artist: artist || track.artist,
      composer: composer || track.composer,
      album: album || track.album,
      genre: genre || track.genre,
      label: label || track.label,
      comment: comment || track.comment,
      year: year || track.year,
      trackNumber: trackNumber || track.trackNumber,
      discNumber: discNumber || track.discNumber,
      duration
    }
  } catch {
    return track
  }
}

const enrichTrackWithSharedCues = async (track: RekordboxXmlExportResolvedTrack) => {
  const existingHotCues = normalizeSongHotCues(track.hotCues)
  const existingMemoryCues = normalizeSongMemoryCues(track.memoryCues)
  if (existingHotCues.length > 0 && existingMemoryCues.length > 0) {
    return {
      ...track,
      hotCues: existingHotCues,
      memoryCues: existingMemoryCues
    }
  }

  const [sharedHotCueDefinition, sharedMemoryCueDefinition] = await Promise.all([
    existingHotCues.length > 0
      ? Promise.resolve(null)
      : loadSharedSongHotCueDefinition(track.sourcePath),
    existingMemoryCues.length > 0
      ? Promise.resolve(null)
      : loadSharedSongMemoryCueDefinition(track.sourcePath)
  ])

  return {
    ...track,
    hotCues:
      existingHotCues.length > 0
        ? existingHotCues
        : normalizeSongHotCues(sharedHotCueDefinition?.hotCues),
    memoryCues:
      existingMemoryCues.length > 0
        ? existingMemoryCues
        : normalizeSongMemoryCues(sharedMemoryCueDefinition?.memoryCues)
  }
}

const normalizeSourcePathKey = (value: string) => {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

const findExportedSetItems = (tracks: RekordboxXmlExportResolvedTrack[], songListUUID: string) => {
  const ids = new Set(tracks.map((track) => track.setItemId || ''))
  if (ids.has('')) throw new Error('缺少要从 SET 移除的曲目，请刷新歌单后再试。')
  const items = new Map(listSetItemsByIds([...ids]).map((item) => [item.id, item]))
  for (const track of tracks) {
    const item = items.get(track.setItemId || '')
    const expectedPlaylistUuid = track.setPlaylistUuid || songListUUID
    if (
      !item ||
      item.playlistUuid !== expectedPlaylistUuid ||
      normalizeSourcePathKey(resolveSetItemAbsPath(item.filePath)) !==
        normalizeSourcePathKey(track.sourcePath)
    ) {
      throw new Error('SET 曲目已发生变化，请刷新歌单后再试。')
    }
  }
  return [...ids]
}

const removeSourceFilesAfterMoveExport = async (
  stagedTracks: RekordboxXmlExportStagedTrack[],
  assertLibraryUnchanged: () => void
) => {
  const groups = new Map(
    stagedTracks.map((track) => [normalizeSourcePathKey(track.sourcePath), track])
  )
  const removedSourceFilePaths: string[] = []
  for (const track of groups.values()) {
    await assertExportSourceUnchanged(track)
    assertLibraryUnchanged()
    const setProtection = await protectSetReferencedFilesForDeletion([track.sourcePath])
    const protectedFile = setProtection.protectedFiles[0]
    if (protectedFile) {
      if (!protectedFile.success) {
        throw new Error(protectedFile.error || 'move to set custody failed')
      }
      removedSourceFilePaths.push(track.sourcePath)
      continue
    }

    await assertExportSourceUnchanged(track)
    assertLibraryUnchanged()
    const result = await moveFileToRecycleBin(track.sourcePath, {
      sourceType: 'rekordbox_xml_export_move'
    })
    if (result.status !== 'moved') {
      throw new Error(result.error || `move to recycle bin ${result.status}`)
    }
    removedSourceFilePaths.push(track.sourcePath)
  }
  return removedSourceFilePaths
}

export const requestCancelRekordboxXmlExport = (jobId: string) => {
  const control = activeJobControls.get(String(jobId || '').trim())
  if (!control) return false
  control.cancelled = true
  return true
}

export async function runRekordboxXmlExportJob(
  options: RekordboxXmlExportRunOptions
): Promise<RekordboxXmlExportResponse> {
  const { request, control } = options
  const databaseDir = store.databaseDir
  const stagedTracks: RekordboxXmlExportStagedTrack[] = []
  let exportDirPath = ''
  let xmlPath = ''
  let sourceCleanupStarted = false
  activeJobControls.set(request.jobId, control)

  const throwIfCancelled = () => {
    if (control.cancelled) {
      throw new RekordboxXmlExportCancelledError()
    }
  }
  const assertLibraryUnchanged = () => {
    if (databaseDir !== store.databaseDir) throw new Error('曲库已切换，请重新导出。')
  }

  try {
    const libraryValidation = validateRequestLibrary(request)
    if (!libraryValidation.ok) {
      return buildFailureResponse({
        errorCode: libraryValidation.code,
        errorMessage: libraryValidation.message,
        rolledBack: true,
        cancelled: false
      })
    }

    await reportProgress(options, {
      titleKey: 'rekordboxXmlExport.preparing',
      now: 0,
      total: 0,
      isInitial: true,
      noProgress: true
    })
    throwIfCancelled()
    const rootValidation = await validateExportRootDir(request.targetRootDir, databaseDir)
    throwIfCancelled()
    if (!rootValidation.ok) {
      return buildFailureResponse({
        errorCode: rootValidation.code,
        errorMessage: rootValidation.message,
        rolledBack: true,
        cancelled: false
      })
    }

    const sourceTracksResult = await resolveSourceTracks(request)
    throwIfCancelled()
    if (!sourceTracksResult.ok) {
      return buildFailureResponse({
        errorCode: sourceTracksResult.code,
        errorMessage: sourceTracksResult.message,
        rolledBack: true,
        cancelled: false
      })
    }

    assertLibraryUnchanged()
    const movesSetItems = request.mode === 'move' && request.sourceLibraryName === 'SetLibrary'
    if (movesSetItems) {
      findExportedSetItems(sourceTracksResult.tracks, request.source.songListUUID)
    }
    const preparation = await runWithConcurrency(
      sourceTracksResult.tracks.map((track) => async () => {
        throwIfCancelled()
        const sourceVersion = await readExportSourceVersion(track.sourcePath)
        throwIfCancelled()
        const withMetadata = await enrichTrackWithMetadata(track)
        throwIfCancelled()
        const withCues = await enrichTrackWithSharedCues(withMetadata)
        return { ...withCues, sourceVersion }
      }),
      { concurrency: 8, onInterrupted: async () => 'cancel', yieldEvery: 32 }
    )
    throwIfCancelled()
    if (preparation.hasENOSPC) throw new Error('准备导出时磁盘空间不足。')
    const sourceTracks = preparation.results.map((track) => {
      if (track instanceof Error) throw track
      return track
    })

    const totalSteps = sourceTracks.length + 1
    const fallbackDirBase =
      request.source.kind === 'playlist'
        ? request.source.playlistName || request.xmlPlaylistName
        : request.xmlPlaylistName
    const normalizedExportDirName = sanitizePathSegment(
      request.exportDirName,
      fallbackDirBase || 'Track Studio Rekordbox Export'
    )
    const normalizedXmlFileName = normalizeXmlFileName(request.xmlFileName, normalizedExportDirName)
    const normalizedPlaylistName = normalizePlaylistName(
      request.xmlPlaylistName,
      request.source.kind === 'playlist' ? request.source.playlistName : 'Track Studio Export'
    )

    throwIfCancelled()
    assertLibraryUnchanged()
    exportDirPath = await createUniqueExportDirectory(
      rootValidation.resolvedTarget,
      normalizedExportDirName
    )

    await reportProgress(options, {
      titleKey: 'rekordboxXmlExport.copyingTracks',
      now: 0,
      total: totalSteps,
      isInitial: true
    })
    await stageTrackFiles({
      tracks: sourceTracks,
      exportDirPath,
      stagedTracks,
      throwIfCancelled,
      onTrackDone: async (done, total) => {
        await reportProgress(options, {
          titleKey: 'rekordboxXmlExport.copyingTracks',
          now: done,
          total: total + 1
        })
      }
    })
    throwIfCancelled()
    await reportProgress(options, {
      titleKey: 'rekordboxXmlExport.buildingXml',
      now: sourceTracks.length,
      total: totalSteps
    })
    throwIfCancelled()

    const xmlContent = buildRekordboxXml({
      playlistName: normalizedPlaylistName,
      tracks: stagedTracks
    })
    const outputXmlPath = path.join(exportDirPath, normalizedXmlFileName)
    const xmlFile = await open(outputXmlPath, 'wx')
    xmlPath = outputXmlPath
    try {
      await xmlFile.writeFile(xmlContent, 'utf8')
    } finally {
      await xmlFile.close()
    }

    throwIfCancelled()
    let removedSetItemIds: string[] = []
    if (request.mode === 'move') {
      for (const track of stagedTracks) {
        throwIfCancelled()
        await assertExportSourceUnchanged(track)
      }
      assertLibraryUnchanged()
      throwIfCancelled()
      activeJobControls.delete(request.jobId)
      await reportProgress(options, {
        titleKey: 'rekordboxXmlExport.movingTracks',
        now: 0,
        total: 0,
        isInitial: true,
        noProgress: true,
        cancelable: false
      })
      assertLibraryUnchanged()
      if (movesSetItems) {
        const setItemIds = findExportedSetItems(stagedTracks, request.source.songListUUID)
        sourceCleanupStarted = true
        const removed = await removeSetItemsByIdsWithCustodyCleanup(setItemIds)
        if (removed !== setItemIds.length) throw new Error('无法从 SET 移除导出的曲目。')
        removedSetItemIds = setItemIds
      } else {
        sourceCleanupStarted = true
        const removed = await removeSourceFilesAfterMoveExport(stagedTracks, assertLibraryUnchanged)
        await compactSongListTrackNumbersByFilePaths(removed)
      }
      markGlobalSongSearchDirty('rekordbox-xml-export-move')
    }

    return {
      ok: true,
      summary: {
        mode: request.mode,
        trackCount: stagedTracks.length,
        exportDirPath,
        xmlPath,
        playlistName: normalizedPlaylistName,
        sourceFilePaths: stagedTracks.map((track) => track.sourcePath),
        exportedFilePaths: stagedTracks.map((track) => track.outputPath),
        removedSetItemIds
      }
    }
  } catch (error) {
    activeJobControls.delete(request.jobId)
    // 源文件或 SET 记录可能已经移动，完整导出副本此时必须保留。
    if (sourceCleanupStarted) {
      log.error('[rekordbox-xml-export] source cleanup failed', error)
      markGlobalSongSearchDirty('rekordbox-xml-export-move')
      return buildFailureResponse({
        errorCode: 'SOURCE_CLEANUP_FAILED',
        errorMessage: error instanceof Error ? error.message : String(error),
        rolledBack: false,
        cancelled: false,
        retainedExportDir: exportDirPath
      })
    }
    const isCancelled =
      error instanceof RekordboxXmlExportCancelledError ||
      (error as { code?: unknown } | null)?.code === REKORDBOX_XML_EXPORT_CANCELLED
    const stagedPaths = stagedTracks.map((track) => track.outputPath)
    if (xmlPath) stagedPaths.push(xmlPath)
    const rollbackErrors = await removeStagedExportFiles(exportDirPath, stagedPaths)

    const message =
      error instanceof Error && error.message.trim()
        ? error.message
        : isCancelled
          ? '用户取消了导出。'
          : '导出失败。'

    if (rollbackErrors.length) {
      log.error('[rekordbox-xml-export] rollback failed', rollbackErrors)
    }
    if (!isCancelled) log.error('[rekordbox-xml-export] export failed', error)

    return buildFailureResponse({
      errorCode: isCancelled ? REKORDBOX_XML_EXPORT_CANCELLED : 'EXPORT_FAILED',
      errorMessage: message,
      rolledBack: rollbackErrors.length === 0,
      cancelled: isCancelled
    })
  } finally {
    activeJobControls.delete(request.jobId)
    await reportProgress(options, {
      titleKey: 'rekordboxXmlExport.preparing',
      now: 0,
      total: 0,
      dismiss: true
    })
  }
}
