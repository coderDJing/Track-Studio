import { createVNode, render } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import type { UsbImportSource } from '@renderer/pages/modules/librarySelectArea/usbImport/usbImportOptions'
import { attachAppContext } from './appContext'
import { showPioneerUsbWriteError } from './pioneerUsbWrite'
import { t } from './translate'

let active = false

export async function openUsbImport(source: Partial<UsbImportSource>) {
  if (active) return
  active = true
  const host = document.createElement('div')
  try {
    const filePaths: string[] | null =
      source.filePaths ?? (await window.electron.ipcRenderer.invoke('select-audio-files'))
    if (!filePaths?.length) return
    const unsupported = filePaths.filter((file) => !/\.(mp3|flac|wav)$/i.test(file))
    if (unsupported.length) {
      await confirm({
        title: t('usbImport.menu'),
        content: [t('usbImport.unsupported', { count: unsupported.length }), unsupported[0]],
        confirmShow: false,
        canCopyText: true
      })
      return
    }
    const { default: Dialog } =
      await import('@renderer/pages/modules/librarySelectArea/usbImport/UsbImportDialog.vue')
    document.body.append(host)
    await new Promise<void>((resolve) => {
      const node = createVNode(Dialog, {
        source: { ...source, filePaths: [...filePaths] },
        onClose: resolve
      })
      render(attachAppContext(node), host)
    })
  } catch (error) {
    await showPioneerUsbWriteError(error, t('usbImport.menu'))
  } finally {
    render(null, host)
    host.remove()
    active = false
  }
}
