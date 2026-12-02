import type { Ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { WebAudioPlayer } from './webAudioPlayer'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { toIpcCloneablePayload } from '@renderer/utils/ipcCloneablePayload'
import { removeExternalPlaylistSongs } from '@renderer/utils/externalPlaylist'
import emitter from '@renderer/utils/mitt'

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
  const summary = (await window.electron.ipcRenderer.invoke(
    'exportSongsToDir',
    folder,
    deleteAfter,
    toIpcCloneablePayload([song])
  )) as { removedSetItemIds: string[]; removedPaths: string[] } | undefined
  if (!deleteAfter || !summary) return
  const { removedSetItemIds, removedPaths } = summary
  if (!removedSetItemIds?.length && !removedPaths?.length) return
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
  emitter.emit('playlistContentChanged', { uuids: [listUUID] })
}
