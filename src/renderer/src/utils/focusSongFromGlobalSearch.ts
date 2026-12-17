import { nextTick } from 'vue'
import type { SongsAreaPaneKey, useRuntimeStore } from '@renderer/stores/runtime'
import type { GlobalSongSearchDialogItem } from '@renderer/components/globalSongSearchDialog.vue'
import emitter from './mitt'
import { t } from './translate'
import { icloudOpen } from './icloudLibrary'

export type GlobalSongSearchTarget = Pick<
  GlobalSongSearchDialogItem,
  'songListUUID' | 'filePath'
> & {
  libraryName:
    GlobalSongSearchDialogItem['libraryName'] | 'SetLibrary' | 'MixtapeLibrary' | 'RecordingLibrary'
  rowKey?: string
}

export async function focusSongFromGlobalSearch(
  runtime: ReturnType<typeof useRuntimeStore>,
  pane: SongsAreaPaneKey,
  item: GlobalSongSearchTarget,
  autoPlay: boolean,
  options?: { flash?: boolean }
) {
  icloudOpen.value = false
  runtime.setSongsAreaActivePane(pane)
  if (item.libraryName !== 'RecycleBin' && item.libraryName !== 'RecordingLibrary') {
    runtime.lastSongListUUIDByLibrary[item.libraryName] = item.songListUUID
  }
  runtime.libraryAreaSelected = item.libraryName
  runtime.songsArea.songListUUID = item.songListUUID
  await nextTick()
  const targetPane = runtime.songsAreaPanels.activePane
  emitter.emit('songsArea/focus-song', {
    pane: targetPane,
    songListUUID: item.songListUUID,
    filePath: item.filePath,
    rowKey: item.rowKey,
    autoPlay,
    flash: options?.flash ?? !autoPlay,
    waitForListStabilize: false,
    stopOnPlaylistChange: true,
    onMiss: () => {
      if (
        runtime.songsAreaPanels.activePane !== targetPane ||
        runtime.songsArea.songListUUID !== item.songListUUID
      )
        return
      void import('@renderer/components/confirmDialog').then(({ default: confirm }) =>
        confirm({
          title: t('dialog.hint'),
          content: [t('search.globalSongLocateFailed'), item.filePath],
          confirmShow: false,
          canCopyText: true
        })
      )
    }
  })
}
