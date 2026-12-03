import { createVNode, render } from 'vue'
import AddSongFingerprintFinishedDialog from './addSongFingerprintFinishedDialog.vue'
import { attachAppContext } from '@renderer/utils/appContext'

import type { FingerprintSummary } from '@shared/fingerprints'

export default (summary: FingerprintSummary) => {
  return new Promise<void>((resolve) => {
    const div = document.createElement('div')
    document.body.appendChild(div)

    const onClose = () => {
      render(null, div)
      div.remove()
      resolve()
    }
    const vnode = createVNode(AddSongFingerprintFinishedDialog, { summary, onClose })
    attachAppContext(vnode)
    render(vnode, div)
  })
}
