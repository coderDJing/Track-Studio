import type { Ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { WebAudioPlayer } from './webAudioPlayer'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { isSavedSongFilterUuid } from '@renderer/stores/savedSongFilters'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { exportTracksToFolder, showFolderExportSummary } from '@renderer/utils/folderExport'
import { removeExternalPlaylistSongs } from '@renderer/utils/externalPlaylist'
import emitter from '@renderer/utils/mitt'
import { resolvePlaybackChangedPlaylistUuids } from './playbackSavedFilterSource'

type ExportPlayback = {
  runtime: ReturnType<typeof useRuntimeStore>
  audioPlayer: Ref<WebAudioPlayer | null>
  waveformShow: Ref<boolean>
  bpm: Ref<number | string>
  isInternalSongChange: Ref<boolean>
  requestLoadSong: (path: string) => void
}

export async function exportPlayingSong(
  player: ExportPlayback,
  song: ISongInfo,
  listUUID: string,
  folder: string,
  deleteAfter: boolean
) {
  const summary = await exportTracksToFolder(folder, deleteAfter, [song])
  if (!summary) return
  const { removedSetItemIds, removedPaths } = summary
  if (!deleteAfter || (!removedSetItemIds?.length && !removedPaths?.length)) {
    await showFolderExportSummary(summary)
    return
  }
  const removed = (item: ISongInfo) =>
    removedSetItemIds?.length
      ? !!item.setItemId && removedSetItemIds.includes(item.setItemId)
      : removedPaths.some((path) => sameRendererFilePath(path, item.filePath))

  const playing = player.runtime.playingData
  if (playing.playingSongListUUID === listUUID) {
    const previous = playing.playingSongListData
    const remaining = previous.filter((item) => !removed(item))
    const current = playing.playingSong
    if (remaining.length !== previous.length) playing.playingSongListData = remaining
    if (current && removed(current)) {
      const index = Math.max(0, previous.findIndex(removed))
      const next = remaining[Math.min(index, remaining.length - 1)] || null
      player.audioPlayer.value?.stop()
      player.audioPlayer.value?.empty()
      player.waveformShow.value = false
      player.bpm.value = ''
      player.isInternalSongChange.value = true
      playing.playingSong = next
      if (next) player.requestLoadSong(next.filePath)
      else playing.playingSongListUUID = ''
    }
  }
  if (listUUID === EXTERNAL_PLAYLIST_UUID) removeExternalPlaylistSongs(removedPaths)
  emitter.emit(
    'songsRemoved',
    removedSetItemIds?.length
      ? { listUUID, itemIds: removedSetItemIds }
      : { listUUID, paths: removedPaths }
  )
  const savedSourceUuid =
    removedSetItemIds?.length && isSavedSongFilterUuid(listUUID)
      ? String(song.savedFilterSourceUuid || '').trim()
      : ''
  if (savedSourceUuid && savedSourceUuid !== listUUID && removedSetItemIds?.length) {
    emitter.emit('songsRemoved', { listUUID: savedSourceUuid, itemIds: removedSetItemIds })
    emitter.emit('setList/itemsChanged', { uuids: [savedSourceUuid] })
  }
  const changedUuids = [
    ...new Set([
      ...resolvePlaybackChangedPlaylistUuids(listUUID, song),
      ...(removedPaths?.length ? [RECYCLE_BIN_UUID] : [])
    ])
  ]
  if (changedUuids.length > 0) {
    emitter.emit('playlistContentChanged', { uuids: changedUuids })
  }
  await showFolderExportSummary(summary)
}
