import { useRuntimeStore, type SongsAreaPaneKey } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import type { FocusSongPayload } from './composables/useGlobalSearchFocus'

// 同一个文件可能出现多次。弹窗打开时记住来源窗格，只在原库、原 SET 中按行定位。
export function createSetPaneLocator(playlistUuid: string, pane: SongsAreaPaneKey) {
  const runtime = useRuntimeStore()
  const libraryUuid = runtime.libraryTree.uuid
  const onMiss = () =>
    emitter.emit('songsArea/clipboardHint', { message: t('playlist.setAutoOrderLocateMiss') })

  return (rowKey: string, filePath?: string) => {
    if (
      runtime.libraryTree.uuid !== libraryUuid ||
      runtime.songsAreaPanels.panes[pane].songListUUID !== playlistUuid
    ) {
      onMiss()
      return
    }
    runtime.setSongsAreaActivePane(pane)
    emitter.emit('songsArea/focus-song', {
      pane,
      songListUUID: playlistUuid,
      rowKey,
      filePath,
      flash: true,
      waitForListStabilize: false,
      onMiss
    } satisfies FocusSongPayload)
  }
}
