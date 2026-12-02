import type { ExternalLibraryKind } from '@shared/externalLibrary'
import type { ISongInfo } from '../../../../types/globals'
import { openExternalLibraryPlaylistForSelectedTracks } from '@renderer/utils/externalLibraryPlaylist'
import confirm from '@renderer/components/confirmDialog'
import {
  openRekordboxDesktopPlaylistForPlaylist,
  openRekordboxDesktopPlaylistForSelectedTracks
} from '@renderer/utils/rekordboxDesktopPlaylist'
import libraryUtils from '@renderer/utils/libraryUtils'
import { clearSongsAreaPaneBySongListUUID } from '@renderer/utils/songsAreaSplit'
import { t } from '@renderer/utils/translate'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { IDir } from '../../../../types/globals'
import { loadSetPlaylistSongs } from './libraryContextMenuHelpers'

type LibraryItemEmitter = {
  emit: (event: string, payload?: unknown) => void
}

interface DjPlaylistExportOptions {
  kind?: ExternalLibraryKind
  getDirData: () => IDir | null
  runtime: ReturnType<typeof useRuntimeStore>
  props: { uuid: string; libraryName: string }
  emitter: LibraryItemEmitter
  trackCount: { value: number | null }
  confirmTaskBusy: () => Promise<void>
}

export async function handleDjPlaylistExport({
  kind,
  getDirData,
  runtime,
  props,
  emitter,
  trackCount,
  confirmTaskBusy
}: DjPlaylistExportOptions) {
  if (runtime.isProgressing) {
    await confirmTaskBusy()
    return
  }
  const currentDirData = getDirData()
  const playlistName = String(currentDirData?.dirName || '').trim()
  if (currentDirData?.type === 'setList' || props.libraryName === 'SetLibrary') {
    runtime.isProgressing = true
    try {
      const tracks = await loadSetPlaylistSongs(props.uuid)
      if (!tracks.length) {
        await confirm({
          title: t('rekordboxDesktop.failureTitle'),
          content: [t('rekordboxDesktop.noTracksToImport')],
          confirmShow: false
        })
        return
      }
      const summary = kind
        ? await openExternalLibraryPlaylistForSelectedTracks({
            tracks,
            kind,
            playlistName,
            localSource: {}
          })
        : await openRekordboxDesktopPlaylistForSelectedTracks({
            tracks,
            songListUUID: props.uuid,
            playlistName
          })
      if (summary?.removedSetItemIds?.length) {
        const removedSetItemIds = summary.removedSetItemIds
        emitter.emit('songsRemoved', {
          listUUID: props.uuid,
          itemIds: removedSetItemIds
        })
        if (runtime.playingData.playingSongListUUID === props.uuid) {
          const removedIdSet = new Set(removedSetItemIds)
          runtime.playingData.playingSongListData = runtime.playingData.playingSongListData.filter(
            (item) => !removedIdSet.has(item.setItemId || '')
          )
          if (
            runtime.playingData.playingSong?.setItemId &&
            removedIdSet.has(runtime.playingData.playingSong.setItemId)
          ) {
            runtime.playingData.playingSong = null
          }
        }
        if (runtime.setting.showPlaylistTrackCount) {
          trackCount.value = Math.max(0, Number(trackCount.value || 0) - removedSetItemIds.length)
        }
        try {
          emitter.emit('playlistContentChanged', { uuids: [props.uuid] })
        } catch {}
      }
    } finally {
      runtime.isProgressing = false
    }
    return
  }
  const songListPath = libraryUtils.findDirPathByUuid(props.uuid)
  runtime.isProgressing = true
  try {
    const summary = kind
      ? await openExternalLibraryForLocalPlaylist({
          kind,
          playlistName,
          songListPath,
          uuid: props.uuid
        })
      : await openRekordboxDesktopPlaylistForPlaylist({
          songListUUID: props.uuid,
          songListPath,
          playlistName,
          deletePayload: {
            songListPath
          }
        })
    if (summary?.removedSourceFilePaths?.length) {
      const removedAll = summary.removedSourceFilePaths.length >= summary.trackCount
      if (!removedAll) {
        try {
          emitter.emit('playlistContentChanged', { uuids: [props.uuid] })
        } catch {}
        return
      }
      clearSongsAreaPaneBySongListUUID(runtime, props.uuid)
      if (runtime.playingData.playingSongListUUID === props.uuid) {
        runtime.playingData.playingSongListUUID = ''
        runtime.playingData.playingSongListData = []
        runtime.playingData.playingSong = null
      }
      if (runtime.setting.showPlaylistTrackCount) {
        trackCount.value = 0
      }
      try {
        emitter.emit('playlistContentChanged', { uuids: [props.uuid] })
      } catch {}
    }
  } finally {
    runtime.isProgressing = false
  }
}

async function openExternalLibraryForLocalPlaylist(params: {
  kind: ExternalLibraryKind
  playlistName: string
  songListPath: string
  uuid: string
}) {
  const scan = (await window.electron.ipcRenderer.invoke(
    'scanSongList',
    params.songListPath,
    params.uuid
  )) as { scanData: ISongInfo[] }
  if (!scan.scanData?.length) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('rekordboxDesktop.noTracksToImport')],
      confirmShow: false
    })
    return null
  }
  return openExternalLibraryPlaylistForSelectedTracks({
    kind: params.kind,
    tracks: scan.scanData,
    playlistName: params.playlistName,
    localSource: { songListPath: params.songListPath }
  })
}
