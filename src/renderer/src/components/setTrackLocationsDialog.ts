import { createVNode, render } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { SetTrackLocation, SetTrackLookup } from '@shared/setTrackLocations'
import { createSetItemLocator } from '@renderer/utils/setItemLocator'
import { attachAppContext } from '@renderer/utils/appContext'
import SetTrackLocationsDialog from './SetTrackLocationsDialog.vue'

export default function showSetTrackLocations(song: ISongInfo) {
  const locateItem = createSetItemLocator()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const close = () => {
    render(null, host)
    host.remove()
  }
  const locate = (location: SetTrackLocation) => {
    close()
    return locateItem(location.playlistUuid, location.itemId)
  }
  const query: SetTrackLookup = {
    filePath: song.filePath,
    neteaseSongId: song.neteaseSongId,
    icloudRelativePath: song.icloudOrigin?.relativePath
  }
  const vnode = createVNode(SetTrackLocationsDialog, {
    songName: song.title || song.fileName,
    query,
    onClose: close,
    onLocate: locate
  })
  render(attachAppContext(vnode), host)
}
