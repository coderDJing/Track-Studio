import { createVNode, nextTick, render } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { SetTrackLocation, SetTrackLookup } from '@shared/setTrackLocations'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { attachAppContext } from '@renderer/utils/appContext'
import { icloudOpen } from '@renderer/utils/icloudLibrary'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { replaceSongsAreaPaneSongList } from '@renderer/utils/songsAreaSplit'
import { t } from '@renderer/utils/translate'
import SetTrackLocationsDialog from './SetTrackLocationsDialog.vue'

export default function showSetTrackLocations(song: ISongInfo) {
  const runtime = useRuntimeStore()
  const pane = runtime.songsAreaPanels.activePane
  const library = runtime.libraryTree.uuid
  const host = document.createElement('div')
  document.body.appendChild(host)
  const close = () => {
    render(null, host)
    host.remove()
  }
  const onMiss = () =>
    emitter.emit('songsArea/clipboardHint', { message: t('playlist.setAutoOrderLocateMiss') })
  const locate = async (location: SetTrackLocation) => {
    close()
    const uuid = location.playlistUuid
    if (
      runtime.libraryTree.uuid !== library ||
      libraryUtils.getLibraryTreeByUUID(uuid)?.type !== 'setList'
    ) {
      onMiss()
      return
    }
    icloudOpen.value = false
    runtime.setSongsAreaActivePane(pane)
    runtime.lastSongListUUIDByLibrary.SetLibrary = uuid
    runtime.libraryAreaSelected = 'SetLibrary'
    if (runtime.songsArea.songListUUID !== uuid) replaceSongsAreaPaneSongList(runtime, pane, uuid)
    await nextTick()
    emitter.emit('songsArea/focus-song', {
      pane,
      songListUUID: uuid,
      rowKey: location.itemId,
      flash: true,
      onMiss
    })
  }
  const query: SetTrackLookup = {
    filePath: song.filePath,
    neteaseSongId: song.neteaseSongId,
    icloudRelativePath: song.icloudOrigin?.relativePath
  }
  const vnode = createVNode(SetTrackLocationsDialog, {
    songName: song.title || song.fileName,
    query,
    onClose: close,
    onLocate: locate
  })
  render(attachAppContext(vnode), host)
}
