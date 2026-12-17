import { createVNode, render } from 'vue'
import type { ISongInfo } from '../../../types/globals'
import type { RelatedTrackVersion } from '@shared/trackVersions'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { attachAppContext } from '@renderer/utils/appContext'
import { focusSongFromGlobalSearch } from '@renderer/utils/focusSongFromGlobalSearch'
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
        await focusSongFromGlobalSearch(
          runtime,
          pane,
          {
            libraryName: version.libraryName,
            songListUUID: version.songListUuid,
            filePath: version.filePath
          },
          autoPlay,
          { flash: true }
        )
      }
    })
    attachAppContext(vnode)
    render(vnode, host)
  })
}
