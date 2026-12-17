import { createVNode, nextTick, render } from 'vue'
import type { ISongInfo } from '../../../types/globals'
import type { RelatedTrackVersion } from '@shared/trackVersions'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { attachAppContext } from '@renderer/utils/appContext'
import emitter from '@renderer/utils/mitt'
import TrackVersionsDialog from './TrackVersionsDialog.vue'

export default function showTrackVersionsDialog(
  song: ISongInfo,
  versions: readonly RelatedTrackVersion[]
): Promise<void> {
  const runtime = useRuntimeStore()
  const pane = runtime.songsAreaPanels.activePane
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const close = () => {
      render(null, host)
      host.remove()
      resolve()
    }
    const vnode = createVNode(TrackVersionsDialog, {
      versions,
      songName: song.title || song.fileName,
      playLabel:
        runtime.mainWindowBrowseMode === 'browser' ? 'tracks.versionPlay' : 'tracks.versionLoad',
      onClose: close,
      onOpen: async (version: RelatedTrackVersion, autoPlay: boolean) => {
        close()
        runtime.setSongsAreaActivePane(pane)
        runtime.lastSongListUUIDByLibrary[version.libraryName] = version.songListUuid
        runtime.libraryAreaSelected = version.libraryName
        runtime.songsArea.songListUUID = version.songListUuid
        await nextTick()
        emitter.emit('songsArea/focus-song', {
          pane: runtime.songsAreaPanels.activePane,
          songListUUID: version.songListUuid,
          filePath: version.filePath,
          autoPlay,
          flash: true,
          waitForListStabilize: false
        })
      }
    })
    attachAppContext(vnode)
    render(vnode, host)
  })
}
