import { createVNode, render } from 'vue'
import ImportTracksDialogBase from './ImportTracksDialogBase.vue'
import { attachAppContext } from '@renderer/utils/appContext'
import type { LibraryTransferTarget } from '@renderer/utils/libraryTransfer'

export type PlaylistImportDestination = {
  songListUuid: string
  songListPath: string
  isPushSongFingerprintLibrary: boolean
  deduplicateMode: 'library' | 'batch' | 'none'
}

export default (options: {
  libraryName: LibraryTransferTarget
  source: 'netease' | 'qqmusic'
  getEstimate: () => string | Promise<string>
}): Promise<PlaylistImportDestination | null> =>
  new Promise((resolve) => {
    const div = document.createElement('div')
    document.body.appendChild(div)
    const finish = (value: PlaylistImportDestination | null) => {
      render(null, div)
      div.remove()
      resolve(value)
    }
    const vnode = createVNode(ImportTracksDialogBase, {
      mode: 'playlistImport',
      libraryName: options.libraryName,
      copySource: options.source,
      getPlaylistEstimate: options.getEstimate,
      actionMode: 'copy',
      confirmCallback: finish,
      cancelCallback: () => finish(null)
    })
    attachAppContext(vnode)
    render(vnode, div)
  })
