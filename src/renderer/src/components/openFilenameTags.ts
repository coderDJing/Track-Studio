import { createVNode, render } from 'vue'
import FilenameTagsDialog from './FilenameTagsDialog.vue'
import { attachAppContext } from '@renderer/utils/appContext'
import { uniqueRendererFilePaths } from '@renderer/utils/filePathComparison'
import type { ISongInfo } from 'src/types/globals'

export function openFilenameTags(filePaths: string[]): Promise<ISongInfo[]> {
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const vnode = createVNode(FilenameTagsDialog, {
      filePaths: uniqueRendererFilePaths(filePaths),
      onClose: (songs: ISongInfo[]) => {
        render(null, host)
        host.remove()
        resolve(songs)
      }
    })
    attachAppContext(vnode)
    render(vnode, host)
  })
}
