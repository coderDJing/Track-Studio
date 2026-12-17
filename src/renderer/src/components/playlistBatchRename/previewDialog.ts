import { createVNode, render } from 'vue'
import { attachAppContext } from '@renderer/utils/appContext'
import PreviewDialog from './PreviewDialog.vue'
import type { IBatchRenamePreviewItem } from 'src/types/globals'

export default (options: { title: string; items: IBatchRenamePreviewItem[] }) =>
  new Promise<void>((resolve) => {
    const div = document.createElement('div')
    document.body.appendChild(div)

    let unmounted = false
    let resolved = false
    const unmount = () => {
      if (unmounted) return
      unmounted = true
      render(null, div)
      div.remove()
    }
    const onBackground = () => {
      unmount()
    }
    const onClose = () => {
      unmount()
      if (resolved) return
      resolved = true
      resolve()
    }

    const vnode = createVNode(PreviewDialog, {
      title: options.title,
      items: options.items,
      onBackground,
      onClose
    })
    attachAppContext(vnode)
    render(vnode, div)
  })
