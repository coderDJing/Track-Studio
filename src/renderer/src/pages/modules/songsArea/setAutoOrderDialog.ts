import { createVNode, render } from 'vue'
import { attachAppContext } from '@renderer/utils/appContext'
import { useRuntimeStore, type SongsAreaPaneKey } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import type { FocusSongPayload } from './composables/useGlobalSearchFocus'
import SetAutoOrderDialog from './SetAutoOrderDialog.vue'

let open = false

export function openSetAutoOrderDialog(
  playlistUuid: string,
  playlistName: string,
  pane: SongsAreaPaneKey
) {
  if (open) return
  open = true
  const runtime = useRuntimeStore()
  const libraryUuid = runtime.libraryTree.uuid
  const opener = document.activeElement
  const container = document.createElement('div')
  document.body.appendChild(container)

  const close = (restoreFocus = true) => {
    render(null, container)
    container.remove()
    open = false
    if (restoreFocus && opener instanceof HTMLElement && opener.isConnected) opener.focus()
  }
  const onLocate = (rowKey: string) => {
    close(false)
    if (
      runtime.libraryTree.uuid !== libraryUuid ||
      runtime.songsAreaPanels.panes[pane].songListUUID !== playlistUuid
    ) {
      emitter.emit('songsArea/clipboardHint', { message: t('playlist.setAutoOrderLocateMiss') })
      return
    }
    runtime.setSongsAreaActivePane(pane)
    emitter.emit('songsArea/focus-song', {
      pane,
      songListUUID: playlistUuid,
      rowKey,
      flash: true,
      waitForListStabilize: false,
      onMiss: () =>
        emitter.emit('songsArea/clipboardHint', { message: t('playlist.setAutoOrderLocateMiss') })
    } satisfies FocusSongPayload)
  }
  const vnode = createVNode(SetAutoOrderDialog, {
    playlistUuid,
    playlistName,
    initialSelection: [...runtime.songsAreaPanels.panes[pane].selectedSongFilePath],
    onLocate,
    onClose: close
  })
  render(attachAppContext(vnode), container)
}
