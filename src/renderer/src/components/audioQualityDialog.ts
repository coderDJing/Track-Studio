import { createVNode, render } from 'vue'
import { attachAppContext } from '@renderer/utils/appContext'
import AudioQualityDialog from './audioQualityDialog.vue'

export type OpenAudioQualityDialogArgs = {
  filePath: string
  songTitle?: string
}

export default (args: OpenAudioQualityDialogArgs) =>
  new Promise<void>((resolve) => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const close = () => {
      render(null, container)
      container.remove()
      resolve()
    }
    const vnode = createVNode(AudioQualityDialog, {
      filePath: args.filePath,
      songTitle: args.songTitle || '',
      onClose: close
    })
    attachAppContext(vnode)
    render(vnode, container)
  })
