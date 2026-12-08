import { nextTick } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { icloudOpen } from '@renderer/utils/icloudLibrary'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { replaceSongsAreaPaneSongList } from '@renderer/utils/songsAreaSplit'
import { t } from '@renderer/utils/translate'

export function createSetItemLocator() {
  const runtime = useRuntimeStore()
  const pane = runtime.songsAreaPanels.activePane
  const library = runtime.libraryTree.uuid
  const onMiss = () =>
    emitter.emit('songsArea/clipboardHint', { message: t('playlist.setAutoOrderLocateMiss') })
  return async (uuid: string, itemId: string) => {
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
      rowKey: itemId,
      flash: true,
      onMiss
    })
  }
}
