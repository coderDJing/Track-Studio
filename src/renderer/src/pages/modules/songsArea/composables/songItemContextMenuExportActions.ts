import { isQqPendingPath } from '@shared/qqMusic'
import type { ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import type { ISongInfo } from '../../../../../../types/globals'
import { isNeteasePendingPath, isNeteasePreviewUrl } from '@shared/netease'
import { t } from '@renderer/utils/translate'
import confirm from '@renderer/components/confirmDialog'
import exportDialog from '@renderer/components/exportDialog'
import { openRekordboxDesktopPlaylistForSelectedTracks } from '@renderer/utils/rekordboxDesktopPlaylist'
import { openExternalLibraryPlaylistForSelectedTracks } from '@renderer/utils/externalLibraryPlaylist'
import { openRekordboxXmlExportForSelectedTracks } from '@renderer/utils/rekordboxXmlExport'
import { RendererFilePathSet, rendererFilePathKey } from '@renderer/utils/filePathComparison'
import { exportTracksToFolder, showFolderExportSummary } from '@renderer/utils/folderExport'
import { mapNeteaseSongsToLocalFiles } from '@renderer/utils/neteaseLocalFiles'
import { exportStreamingTracksToRekordboxXml } from '@renderer/utils/neteaseLocalActions'
import emitter from '@renderer/utils/mitt'
import libraryUtils from '@renderer/utils/libraryUtils'
import {
  buildSavedFilterSongListPathMap,
  collectSavedFilterSourceUuids,
  groupSavedFilterSongsBySourceUuid,
  type LocalSavedFilterLibrary
} from './savedFilterContextActions'

const externalPlaylistKinds = {
  'library.writeToSeratoPlaylist': 'serato',
  'library.writeToEngineDjPlaylist': 'engineDj',
  'library.writeToTraktorPlaylist': 'traktor'
} as const

type PlaylistAction =
  keyof typeof externalPlaylistKinds | 'rekordboxDesktop.menuCreatePlaylistFromSelectedTracks'
type ExportAction =
  | PlaylistAction
  | 'tracks.exportTracks'
  | 'usbImport.menu'
  | 'rekordboxXmlExport.menuExportSelectedTracks'

interface ExportContext {
  songsAreaState: ISongsAreaPaneRuntimeState
  runtime: ReturnType<typeof useRuntimeStore>
  isSetView: () => boolean
  isMixtapeView: () => boolean
  isExternalView: boolean
  isNeteaseView: boolean
  savedFilterLibrary?: LocalSavedFilterLibrary | null
  hasStreamSong: boolean
  normalizePath?: (path: string | undefined | null) => string
  resolveSelectedSongs: () => ISongInfo[]
  resolveLocalSongsForAction: () => Promise<ISongInfo[] | null>
}

const resolveCoreLibraryName = (
  uuid: string
): 'FilterLibrary' | 'CuratedLibrary' | 'SetLibrary' | '' => {
  const dirPath = String(libraryUtils.findDirPathByUuid(uuid) || '').replace(/\\/g, '/')
  if (dirPath === 'library/FilterLibrary' || dirPath.startsWith('library/FilterLibrary/')) {
    return 'FilterLibrary'
  }
  if (dirPath === 'library/CuratedLibrary' || dirPath.startsWith('library/CuratedLibrary/')) {
    return 'CuratedLibrary'
  }
  if (dirPath === 'library/SetLibrary' || dirPath.startsWith('library/SetLibrary/')) {
    return 'SetLibrary'
  }
  return ''
}

function applyExportRemoval(
  ctx: ExportContext,
  removed: { itemIds: string[] } | { paths: string[] },
  songListUUID = ctx.songsAreaState.songListUUID,
  affectedSongs: ISongInfo[] = []
) {
  const { songsAreaState, runtime, isMixtapeView, savedFilterLibrary } = ctx
  const { playingData } = runtime
  const active = songListUUID === songsAreaState.songListUUID
  const removedKeys =
    'itemIds' in removed ? new Set(removed.itemIds) : new RendererFilePathSet(removed.paths)
  const isRemoved = (song: ISongInfo) => {
    const key = 'itemIds' in removed ? song.setItemId : song.filePath
    return !!key && removedKeys.has(key)
  }

  if (active) {
    songsAreaState.selectedSongFilePath =
      isMixtapeView() && 'paths' in removed
        ? []
        : songsAreaState.selectedSongFilePath.filter((key) => !removedKeys.has(key))
  }
  if (songListUUID === playingData.playingSongListUUID) {
    playingData.playingSongListData = playingData.playingSongListData.filter(
      (song) => !isRemoved(song)
    )
    if (playingData.playingSong && isRemoved(playingData.playingSong))
      playingData.playingSong = null
  }
  emitter.emit('songsRemoved', { listUUID: songListUUID, ...removed })
  if (savedFilterLibrary) {
    const matchedSongs = affectedSongs.filter(isRemoved)
    const affectedSourceUuids = collectSavedFilterSourceUuids(matchedSongs)
    if ('itemIds' in removed) {
      for (const group of groupSavedFilterSongsBySourceUuid(matchedSongs)) {
        const groupItemIds = group.songs
          .map((song) => song.setItemId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
        if (groupItemIds.length) {
          emitter.emit('songsRemoved', { listUUID: group.sourceUuid, itemIds: groupItemIds })
        }
      }
      if (affectedSourceUuids.length) {
        emitter.emit('setList/itemsChanged', { uuids: affectedSourceUuids })
      }
    }
    if (affectedSourceUuids.length) {
      emitter.emit('playlistContentChanged', { uuids: affectedSourceUuids })
    }
  } else {
    emitter.emit('playlistContentChanged', { uuids: [songListUUID] })
  }
  return active ? { action: 'songsRemoved' as const, ...removed } : null
}

async function exportToDirectory(ctx: ExportContext) {
  const { runtime, songsAreaState } = ctx
  const sourceUuid = songsAreaState.songListUUID
  const isSet = ctx.isSetView()
  const songsToExport = ctx.resolveSelectedSongs()
  if (!songsToExport.length) return null

  const streamOnlyExport = songsToExport.some(
    (item) =>
      isQqPendingPath(item.filePath) ||
      isNeteasePreviewUrl(item.filePath) ||
      isNeteasePendingPath(item.filePath) ||
      Boolean(item.neteasePendingDownload)
  )
  const exportResult = await exportDialog({
    title: 'tracks.title',
    forceCopyOnly: streamOnlyExport
  })
  if (exportResult === 'cancel') return null
  if (runtime.isProgressing) {
    await exportActionBusy(runtime)
    return null
  }

  runtime.isProgressing = true
  try {
    const resolvedSongs = streamOnlyExport
      ? await mapNeteaseSongsToLocalFiles(songsToExport)
      : songsToExport
    if (!resolvedSongs.length) return null

    const result = await exportTracksToFolder(
      exportResult.folderPathVal,
      !streamOnlyExport && exportResult.deleteSongsAfterExport,
      resolvedSongs
    )
    let removal: ReturnType<typeof applyExportRemoval> = null
    if (isSet && result?.removedSetItemIds.length) {
      removal = applyExportRemoval(
        ctx,
        { itemIds: result.removedSetItemIds },
        sourceUuid,
        resolvedSongs
      )
    } else if (!isSet && result?.removedPaths.length) {
      removal = applyExportRemoval(ctx, { paths: result.removedPaths }, sourceUuid, resolvedSongs)
    }
    await showFolderExportSummary(result)
    return songsAreaState.songListUUID === sourceUuid ? removal : null
  } finally {
    runtime.isProgressing = false
  }
}

async function exportToXml(ctx: ExportContext) {
  const { songsAreaState, runtime, savedFilterLibrary } = ctx
  const netease = ctx.isNeteaseView || ctx.hasStreamSong
  const sourceLibraryName = netease
    ? ''
    : savedFilterLibrary === 'FilterLibrary' ||
        savedFilterLibrary === 'CuratedLibrary' ||
        savedFilterLibrary === 'SetLibrary'
      ? savedFilterLibrary
      : resolveCoreLibraryName(songsAreaState.songListUUID)
  if (!netease && !sourceLibraryName) {
    await confirm({
      title: t('rekordboxXmlExport.failureTitle'),
      content: [t('rekordboxXmlExport.unsupportedSource')],
      confirmShow: false
    })
    return null
  }
  const selectedSongs = ctx.resolveSelectedSongs()
  if (!selectedSongs.length) {
    await confirm({
      title: t('rekordboxXmlExport.failureTitle'),
      content: [t('rekordboxXmlExport.noTracksToExport')],
      confirmShow: false
    })
    return null
  }
  if (!sourceLibraryName) {
    await exportStreamingTracksToRekordboxXml({
      tracks: selectedSongs,
      songListUUID: songsAreaState.songListUUID
    })
    return null
  }
  runtime.isProgressing = true
  try {
    const summary = await openRekordboxXmlExportForSelectedTracks({
      tracks: selectedSongs,
      sourceLibraryName,
      songListUUID: songsAreaState.songListUUID
    })
    if (summary?.mode === 'move' && summary.sourceFilePaths.length) {
      return applyExportRemoval(
        ctx,
        ctx.isSetView() &&
          Array.isArray(summary.removedSetItemIds) &&
          summary.removedSetItemIds.length
          ? { itemIds: summary.removedSetItemIds }
          : { paths: summary.sourceFilePaths },
        songsAreaState.songListUUID,
        selectedSongs
      )
    }
    return null
  } finally {
    runtime.isProgressing = false
  }
}

async function writePlaylist(menuName: PlaylistAction, ctx: ExportContext) {
  const {
    runtime,
    songsAreaState,
    resolveLocalSongsForAction,
    isExternalView,
    isMixtapeView,
    savedFilterLibrary
  } = ctx
  const selectedSongs = await resolveLocalSongsForAction()
  if (!selectedSongs || !selectedSongs.length) {
    await confirm({
      title: t('rekordboxDesktop.failureTitle'),
      content: [t('rekordboxDesktop.noTracksToImport')],
      confirmShow: false
    })
    return null
  }
  runtime.isProgressing = true
  try {
    // 网易云来源是 `.store` 下载缓存：删掉源文件会让「查看已下载」变成幽灵行，
    // 所以不展示“源曲目如何处理”，默认保留。
    const keepSourceTracks =
      ctx.isNeteaseView || selectedSongs.some((item) => Boolean(item.neteaseSongId))
    const localPath = libraryUtils.findDirPathByUuid(songsAreaState.songListUUID) || ''
    const savedFilterDeleteSource =
      !keepSourceTracks && !isExternalView && !isMixtapeView() && savedFilterLibrary
        ? savedFilterLibrary === 'SetLibrary'
          ? {}
          : {
              songListPathByFilePath: buildSavedFilterSongListPathMap(
                selectedSongs,
                ctx.normalizePath ?? ((p) => rendererFilePathKey(String(p || '')))
              )
            }
        : undefined
    const localSource = savedFilterLibrary
      ? savedFilterDeleteSource
      : !keepSourceTracks &&
          !isExternalView &&
          !isMixtapeView() &&
          /^library\/(FilterLibrary|CuratedLibrary|SetLibrary)\//.test(
            localPath.replaceAll('\\', '/')
          )
        ? { songListPath: localPath }
        : undefined
    const summary =
      menuName !== 'rekordboxDesktop.menuCreatePlaylistFromSelectedTracks'
        ? await openExternalLibraryPlaylistForSelectedTracks({
            tracks: selectedSongs,
            localSource,
            kind: externalPlaylistKinds[menuName]
          })
        : await openRekordboxDesktopPlaylistForSelectedTracks({
            tracks: selectedSongs,
            songListUUID: songsAreaState.songListUUID,
            forceKeepSourceTracks: keepSourceTracks,
            deletePayload: savedFilterLibrary
              ? savedFilterDeleteSource
              : {
                  songListPath: isExternalView
                    ? undefined
                    : libraryUtils.findDirPathByUuid(songsAreaState.songListUUID),
                  sourceType: isExternalView ? 'external' : undefined
                }
          })
    if (summary?.removedSetItemIds?.length)
      return applyExportRemoval(
        ctx,
        { itemIds: summary.removedSetItemIds },
        songsAreaState.songListUUID,
        selectedSongs
      )
    if (summary?.removedSourceFilePaths?.length)
      return applyExportRemoval(
        ctx,
        { paths: summary.removedSourceFilePaths },
        songsAreaState.songListUUID,
        selectedSongs
      )
    return null
  } finally {
    runtime.isProgressing = false
  }
}

async function exportActionBusy(runtime: ExportContext['runtime']) {
  if (!runtime.isProgressing) return false
  await confirm({
    title: t('dialog.hint'),
    content: [t('import.waitForTask')],
    confirmShow: false
  })
  return true
}

export async function handleSongExportMenuAction(menuName: ExportAction, ctx: ExportContext) {
  if (await exportActionBusy(ctx.runtime)) return null
  switch (menuName) {
    case 'tracks.exportTracks':
      return exportToDirectory(ctx)
    case 'usbImport.menu': {
      const filePaths = ctx.resolveSelectedSongs().map((song) => song.filePath)
      if (filePaths.length) {
        const { openUsbImport } = await import('@renderer/utils/openUsbImport')
        await openUsbImport({ filePaths })
      }
      return null
    }
    case 'rekordboxXmlExport.menuExportSelectedTracks':
      return exportToXml(ctx)
    default:
      return writePlaylist(menuName, ctx)
  }
}
