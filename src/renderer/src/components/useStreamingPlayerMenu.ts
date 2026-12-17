import { getNeteasePlaylistId } from '@shared/netease'
import { parseNeteaseSongId } from '@renderer/utils/neteaseSongs'
import { findNeteasePlaylistContext } from '@renderer/utils/neteasePlaylistContext'
import { deleteNeteaseLocalFiles, downloadNeteaseTracks } from '@renderer/utils/neteaseLocalFiles'
import { removeNeteasePlaylistTracks } from '@renderer/utils/neteaseActions'
import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { readLocalQqTrack, localizeQqTracks } from '@renderer/utils/qqMusic'
import { qqCatalog } from '@renderer/utils/qqMusicCatalogView'
import { changeQqMusicSource, removeQqPlayerDownloads } from '@renderer/utils/qqMusicSourceActions'
import { isQqDownloadsPlayback } from '@shared/qqMusic'
import { runQqMusicTrackAction } from '@renderer/utils/qqMusicTrackActions'
import confirm from '@renderer/components/confirmDialog'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'

export function useStreamingPlayerMenu(open: Ref<boolean>, close: () => void) {
  const runtime = useRuntimeStore()
  const song = computed(() => runtime.playingData.playingSong)
  const origin = computed(() => song.value?.qqMusicOrigin)
  const playlist = computed(() => qqCatalog.lists.find((list) => list.id === origin.value?.id))
  const editable = computed(
    () => playlist.value?.kind === 'created' || playlist.value?.kind === 'liked'
  )
  const localPath = ref<string>()
  const revision = ref(0)
  const refresh = () => {
    revision.value++
  }
  emitter.on('qqmusic/downloadedChanged', refresh)
  onScopeDispose(() => emitter.off('qqmusic/downloadedChanged', refresh))
  watch(
    [
      open,
      () => origin.value?.mid,
      () => qqCatalog.status?.viewKey,
      revision,
      () => qqCatalog.revision
    ],
    async ([visible, mid, owner], [wasVisible, previousMid, previousOwner], onCleanup) => {
      if (!visible || !wasVisible || mid !== previousMid || owner !== previousOwner) {
        localPath.value = undefined
      }
      if (!visible || !mid) return
      let active = true
      onCleanup(() => {
        active = false
      })
      try {
        const local = await readLocalQqTrack(mid)
        if (active) localPath.value = local?.localFilePath || ''
      } catch (error) {
        if (active) {
          localPath.value = undefined
          await showError(error)
        }
      }
    }
  )
  const showError = (error: unknown) =>
    confirm({ title: t('qqMusic.name'), content: [String(error)], confirmShow: false })
  async function run(action: string, other: () => unknown) {
    const current = song.value
    const source = current?.qqMusicOrigin
    if (!current || !source) return other()
    const { id, mid } = source
    const name =
      playlist.value?.kind === 'liked'
        ? t('qqMusic.liked')
        : playlist.value?.name || t('qqMusic.downloaded')
    close()
    try {
      if (action === 'download') {
        const { errors } = await localizeQqTracks(id, [mid])
        if (errors.length) await showError(errors[0])
      } else if (action === 'delete' || action === 'remove') {
        if (
          action === 'delete' &&
          isQqDownloadsPlayback(runtime.playingData.playingSongListUUID, current)
        ) {
          await removeQqPlayerDownloads(false)
          return
        }
        await changeQqMusicSource(
          id,
          action === 'delete' ? 'netease.removeLocalFile' : 'netease.removeFromPlaylist',
          [mid]
        )
      } else if (action === 'reveal') {
        const local = await readLocalQqTrack(mid)
        if (local?.localFilePath && song.value === current)
          window.electron.ipcRenderer.send('show-item-in-folder', local.localFilePath)
      } else {
        await runQqMusicTrackAction(
          action,
          id,
          name,
          [current],
          current,
          () => song.value === current
        )
      }
    } catch (error) {
      await showError(error)
    }
  }
  const handleRemoveFromNeteasePlaylist = async () => {
    const songId = parseNeteaseSongId(runtime.playingData.playingSong?.filePath || '')
    const listUuid = runtime.playingData.playingSongListUUID
    if (!songId) return
    close()
    const context = findNeteasePlaylistContext(runtime.libraryTree, listUuid)
    const removed = await removeNeteasePlaylistTracks({
      playlistId: context?.playlistId || getNeteasePlaylistId(listUuid),
      songIds: [songId],
      title: context?.title
    })
    if (!removed || runtime.playingData.playingSongListUUID !== listUuid) return
    runtime.playingData.playingSongListData = runtime.playingData.playingSongListData.filter(
      (item) => {
        const itemId = String(item.neteaseSongId || parseNeteaseSongId(item.filePath) || '')
        return itemId !== songId
      }
    )
  }

  const handleStreamOnlyLocalAction = async (action: 'download' | 'delete') => {
    const songId = parseNeteaseSongId(runtime.playingData.playingSong?.filePath || '')
    if (!songId) return
    close()
    try {
      const changed =
        action === 'delete'
          ? await deleteNeteaseLocalFiles([songId])
          : await downloadNeteaseTracks([songId])
      const currentSong = runtime.playingData.playingSong
      if (!changed || !currentSong) return
      const currentSongId = String(
        currentSong.neteaseSongId || parseNeteaseSongId(currentSong.filePath) || ''
      )
      if (currentSongId !== songId) return
      currentSong.neteaseDownloaded = action !== 'delete'
    } catch {
      // 失败由 neteaseActions 内部弹窗说明，这里只保持菜单状态不变
    }
  }

  const runLocal = (action: 'download' | 'delete' | 'remove') =>
    run(action, () =>
      action === 'remove' ? handleRemoveFromNeteasePlaylist() : handleStreamOnlyLocalAction(action)
    )
  return { origin, editable, localPath, run, runLocal }
}
