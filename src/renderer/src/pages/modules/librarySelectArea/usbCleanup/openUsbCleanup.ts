import { createVNode, render } from 'vue'
import { attachAppContext } from '@renderer/utils/appContext'
import { showPioneerUsbWriteError } from '@renderer/utils/pioneerUsbWrite'
import { t } from '@renderer/utils/translate'
import type { PioneerDriveIcon } from '../useRekordboxSourceIcons'

let active = false

export async function openUsbCleanup(
  drive: PioneerDriveIcon,
  refresh: (options: { force: boolean }) => Promise<void>
) {
  if (active || drive.libraryType === 'engineLibrary') return
  active = true
  const host = document.createElement('div')
  try {
    const { default: UsbCleanupDialog } = await import('./UsbCleanupDialog.vue')
    document.body.appendChild(host)
    const changed = await new Promise<boolean>((resolve) => {
      render(attachAppContext(createVNode(UsbCleanupDialog, { drive, onClose: resolve })), host)
    })
    if (changed) await refresh({ force: true })
  } catch (error) {
    await showPioneerUsbWriteError(error, t('usbCleanup.title'))
  } finally {
    render(null, host)
    host.remove()
    active = false
  }
}
