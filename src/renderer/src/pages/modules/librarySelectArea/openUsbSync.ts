import { createVNode, render } from 'vue'
import { attachAppContext } from '@renderer/utils/appContext'
import { clearRekordboxSourceCachesByKind } from '@renderer/utils/rekordboxLibraryCache'
import emitter from '@renderer/utils/mitt'
import type { PioneerDriveIcon } from './useRekordboxSourceIcons'
import PioneerUsbSyncDialog from './PioneerUsbSyncDialog.vue'

let active = false
export async function openUsbSync(
  drive: PioneerDriveIcon,
  refresh: (options: { force: boolean }) => Promise<void>
) {
  if (active || drive.libraryType === 'engineLibrary') return
  active = true
  try {
    const changed = await new Promise<boolean>((resolve) => {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const onClose = (result: boolean) => {
        render(null, host)
        host.remove()
        resolve(result)
      }
      render(attachAppContext(createVNode(PioneerUsbSyncDialog, { drive, onClose })), host)
    })
    if (changed) {
      clearRekordboxSourceCachesByKind('usb')
      await refresh({ force: true })
      emitter.emit('pioneerUsb/changed', { rootPath: drive.path })
    }
  } finally {
    active = false
  }
}

export function notifyInterruptedDrives(
  next: PioneerDriveIcon[],
  previous: PioneerDriveIcon[],
  refresh: (options: { force: boolean }) => Promise<void>
) {
  const interrupted = next.find(
    (item) =>
      item.syncState === 'interrupted' &&
      !previous.some((old) => old.usbUuid === item.usbUuid && old.syncState === 'interrupted')
  )
  if (interrupted) void openUsbSync(interrupted, refresh)
}
export function unifiedReplacement(icons: PioneerDriveIcon[], path: string, uuid?: string) {
  return icons.find(
    (icon) => uuid && icon.usbUuid === uuid && icon.path === path && icon.syncState === 'unified'
  )
}
