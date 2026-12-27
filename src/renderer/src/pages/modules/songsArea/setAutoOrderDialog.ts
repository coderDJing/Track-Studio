import { createVNode, render } from 'vue'
import { attachAppContext } from '@renderer/utils/appContext'
import { useRuntimeStore, type SongsAreaPaneKey } from '@renderer/stores/runtime'
import { createSetPaneLocator } from './setPaneLocator'
import SetAutoOrderDialog from './SetAutoOrderDialog.vue'

let open = false

export function openSetAutoOrderDialog(
  playlistUuid: string,
  playlistName: string,
  pane: SongsAreaPaneKey,
  usb?: import('../pioneerSongsArea/usbOrderSession').UsbOrderSession
) {
  if (open) return
  open = true
  const runtime = useRuntimeStore()
  const locate = createSetPaneLocator(playlistUuid, pane)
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
    locate(
      usb ? usb.locate(rowKey) : rowKey,
      usb?.media().find((s) => s.setItemId === rowKey)?.filePath
    )
  }
  const vnode = createVNode(SetAutoOrderDialog, {
    playlistUuid,
    playlistName,
    usb,
    pane,
    initialSelection: usb ? [] : [...runtime.songsAreaPanels.panes[pane].selectedSongFilePath],
    onLocate,
    onClose: close
  })
  render(attachAppContext(vnode), container)
}
