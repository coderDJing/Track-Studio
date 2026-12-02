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
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { mapNeteaseSongsToLocalFiles } from '@renderer/utils/neteaseLocalFiles'
import { exportStreamingTracksToRekordboxXml } from '@renderer/utils/neteaseLocalActions'
import emitter from '@renderer/utils/mitt'
import libraryUtils from '@renderer/utils/libraryUtils'

const externalPlaylistKinds = {
  'library.writeToSeratoPlaylist': 'serato',
  'library.writeToEngineDjPlaylist': 'engineDj',
  'library.writeToTraktorPlaylist': 'traktor'
} as const

type PlaylistAction =
  keyof typeof externalPlaylistKinds | 'rekordboxDesktop.menuCreatePlaylistFromSelectedTracks'
type ExportAction =
  PlaylistAction | 'tracks.exportTracks' | 'rekordboxXmlExport.menuExportSelectedTracks'

interface ExportContext {
  songsAreaState: ISongsAreaPaneRuntimeState
  runtime: ReturnType<typeof useRuntimeStore>
  isSetView: () => boolean
  isMixtapeView: () => boolean
  isExternalView: boolean
  isNeteaseView: boolean
  hasStreamSong: boolean
  resolveSelectedSongs: () => ISongInfo[]
  resolveSelectedFilePaths: () => string[]
  resolveLocalSongsForAction: () => Promise<ISongInfo[] | null>
}

type ExportSongsToDirSummary = {
  removedPaths?: string[]
  removedSetItemIds?: string[]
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
  { songsAreaState, runtime, isMixtapeView }: ExportContext,
  removed: { itemIds: string[] } | { paths: string[] }
) {
  const { playingData } = runtime
  const { songListUUID, selectedSongFilePath } = songsAreaState
  if ('itemIds' in removed) {
    songsAreaState.selectedSongFilePath = selectedSongFilePath.filter(
      (key) => !removed.itemIds.includes(key)
    )
    if (
      songListUUID === playingData.playingSongListUUID &&
      playingData.playingSong?.setItemId &&
      removed.itemIds.includes(playingData.playingSong.setItemId)
    ) {
      playingData.playingSong = null
    }
  } else {
    if (isMixtapeView()) selectedSongFilePath.length = 0
    else
      songsAreaState.selectedSongFilePath = selectedSongFilePath.filter(
        (path) => !removed.paths.includes(path)
      )
    if (
      songListUUID === playingData.playingSongListUUID &&
      playingData.playingSong &&
      removed.paths.some((path) => sameRendererFilePath(path, playingData.playingSong?.filePath))
    ) {
      playingData.playingSong = null
    }
  }
  emitter.emit('songsRemoved', { listUUID: songListUUID, ...removed })
  emitter.emit('playlistContentChanged', { uuids: [songListUUID] })
  return { action: 'songsRemoved' as const, ...removed }
}

async function exportToDirectory(ctx: ExportContext) {
  const songsToExportFilePaths = ctx.resolveSelectedFilePaths()
  const songsToExportObjects = ctx.resolveSelectedSongs()
  if (songsToExportObjects.length === 0) return null

  const streamOnlyExport = songsToExportObjects.some(
    (item) =>
      isQqPendingPath(item.filePath) || isNeteasePreviewUrl(item.filePath) ||
      isNeteasePendingPath(item.filePath) ||
      Boolean(item.neteasePendingDownload)
  )
  const exportResult = await exportDialog({
    title: 'tracks.title',
    forceCopyOnly: streamOnlyExport
  })
  if (exportResult === 'cancel') return null
  const { folderPathVal, deleteSongsAfterExport } = exportResult
  const resolvedSongs = streamOnlyExport
    ? await mapNeteaseSongsToLocalFiles(songsToExportObjects)
    : songsToExportObjects
  if (resolvedSongs.length === 0) return null

  const exportSummary = (await window.electron.ipcRenderer.invoke(
    'exportSongsToDir',
    folderPathVal,
    streamOnlyExport ? false : deleteSongsAfterExport,
    JSON.parse(JSON.stringify(resolvedSongs))
  )) as ExportSongsToDirSummary | undefined
  if (!deleteSongsAfterExport || !songsToExportFilePaths.length) return null
  const removedPaths =
    Array.isArray(exportSummary?.removedPaths) && exportSummary.removedPaths.length > 0
      ? exportSummary.removedPaths
      : songsToExportFilePaths
  const removedSetItemIds =
    Array.isArray(exportSummary?.removedSetItemIds) && exportSummary.removedSetItemIds.length > 0
      ? exportSummary.removedSetItemIds
      : songsToExportObjects
          .map((item) => item.setItemId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
  return applyExportRemoval(
    ctx,
    ctx.isSetView() && removedSetItemIds.length
      ? { itemIds: removedSetItemIds }
      : { paths: removedPaths }
  )
}

async function exportToXml(ctx: ExportContext) {
  const { songsAreaState, runtime } = ctx
  const netease = ctx.isNeteaseView || ctx.hasStreamSong
  const sourceLibraryName = netease ? '' : resolveCoreLibraryName(songsAreaState.songListUUID)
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
          : { paths: summary.sourceFilePaths }
      )
    }
    return null
  } finally {
    runtime.isProgressing = false
  }
}

async function writePlaylist(menuName: PlaylistAction, ctx: ExportContext) {
  const { runtime, songsAreaState, resolveLocalSongsForAction, isExternalView, isMixtapeView } = ctx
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
    const localSource =
      !keepSourceTracks &&
      !isExternalView &&
      !isMixtapeView() &&
      /^library\/(FilterLibrary|CuratedLibrary|SetLibrary)\//.test(localPath.replaceAll('\\', '/'))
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
            deletePayload: {
              songListPath: isExternalView
                ? undefined
                : libraryUtils.findDirPathByUuid(songsAreaState.songListUUID),
              sourceType: isExternalView ? 'external' : undefined
            }
          })
    if (summary?.removedSetItemIds?.length)
      return applyExportRemoval(ctx, { itemIds: summary.removedSetItemIds })
    if (summary?.removedSourceFilePaths?.length)
      return applyExportRemoval(ctx, { paths: summary.removedSourceFilePaths })
    return null
  } finally {
    runtime.isProgressing = false
  }
}

export async function handleSongExportMenuAction(menuName: ExportAction, ctx: ExportContext) {
  if (ctx.runtime.isProgressing) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('import.waitForTask')],
      confirmShow: false
    })
    return null
  }
  switch (menuName) {
    case 'tracks.exportTracks':
      return exportToDirectory(ctx)
    case 'rekordboxXmlExport.menuExportSelectedTracks':
      return exportToXml(ctx)
    default:
      return writePlaylist(menuName, ctx)
  }
}
