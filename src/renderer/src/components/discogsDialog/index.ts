import { createVNode, render } from 'vue'
import discogsDialog from './DiscogsDialog.vue'
import { attachAppContext } from '@renderer/utils/appContext'
import type { IMusicBrainzApplyPayload } from 'src/types/globals'

export interface DiscogsDialogInitialQuery {
  title?: string
  artist?: string
  album?: string
  year?: string
  label?: string
  catalogNumber?: string
  barcode?: string
  prefilledFromFilename?: boolean
}

export default ({
  filePath,
  initialQuery
}: {
  filePath: string
  initialQuery?: DiscogsDialogInitialQuery
}): Promise<'cancel' | { payload: IMusicBrainzApplyPayload }> => {
  return new Promise((resolve) => {
    const div = document.createElement('div')
    document.body.appendChild(div)

    const confirmCallback = (data: { payload: IMusicBrainzApplyPayload }) => {
      render(null, div)
      div.remove()
      resolve(data)
    }

    const cancelCallback = () => {
      render(null, div)
      div.remove()
      resolve('cancel')
    }

    const vnode = createVNode(discogsDialog, {
      filePath,
      initialQuery,
      confirmCallback,
      cancelCallback
    })
    attachAppContext(vnode)
    render(vnode, div)
  })
}
