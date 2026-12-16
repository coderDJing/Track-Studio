import { createVNode, render } from 'vue'
import confirmDialog from './confirmDialog.vue'
import { attachAppContext } from '@renderer/utils/appContext'

type DialogOptions = {
  title: string
  content: string[]
  textAlign?: string
  innerHeight?: number
  innerWidth?: number
  canCopyText?: boolean
  cancelText?: string
  confirmOnEnter?: boolean
  destructive?: boolean
  confirmDisabledHint?: string
} & ({ confirmShow: false; confirmText?: string } | { confirmShow?: boolean; confirmText: string })

export default (options: DialogOptions) => {
  return new Promise<string>((resolve, _reject) => {
    const div = document.createElement('div')
    document.body.appendChild(div)

    const confirmCallback = () => {
      render(null, div)
      div.remove()
      resolve('confirm')
    }
    const cancelCallback = () => {
      render(null, div)
      div.remove()
      resolve('cancel')
    }
    const vnode = createVNode(confirmDialog, {
      ...options,
      confirmCallback,
      cancelCallback
    })
    attachAppContext(vnode)
    render(vnode, div)
  })
}
