import { createVNode, render } from 'vue'
import type { CatalogSource } from '@shared/usbCompatibilityCatalog'
import { attachAppContext } from '@renderer/utils/appContext'

let reveal: (() => void) | undefined
export async function openCompatibility(source: CatalogSource, label: string) {
  const { default: Dialog } = await import('./CompatibilityDialog.vue')
  if (reveal) {
    reveal()
    return
  }
  const host = document.createElement('div')
  const onClose = () => {
    reveal = undefined
    render(null, host)
    host.remove()
  }
  const node = attachAppContext(createVNode(Dialog, { source, label, onClose }))
  document.body.append(host)
  try {
    render(node, host)
    reveal = () => node.component?.exposed?.restore()
  } catch (err) {
    onClose()
    throw err
  }
}
