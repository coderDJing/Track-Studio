import { nextTick } from 'vue'
import type { SongsAreaPaneKey, useRuntimeStore } from '@renderer/stores/runtime'
import type { GlobalSongSearchDialogItem } from '@renderer/components/globalSongSearchDialog.vue'
import emitter from './mitt'

export type GlobalSongSearchTarget = Pick<
  GlobalSongSearchDialogItem,
  'songListUUID' | 'filePath' | 'libraryName'
>

export async function focusSongFromGlobalSearch(
  runtime: ReturnType<typeof useRuntimeStore>,
  pane: SongsAreaPaneKey,
  item: GlobalSongSearchTarget,
  autoPlay: boolean
) {
  runtime.setSongsAreaActivePane(pane)
  if (item.libraryName !== 'RecycleBin') {
    runtime.lastSongListUUIDByLibrary[item.libraryName] = item.songListUUID
  }
  runtime.libraryAreaSelected = item.libraryName
  runtime.songsArea.songListUUID = item.songListUUID
  await nextTick()
  emitter.emit('songsArea/focus-song', {
    pane,
    songListUUID: item.songListUUID,
    filePath: item.filePath,
    autoPlay,
    flash: !autoPlay,
    waitForListStabilize: false
  })
}
