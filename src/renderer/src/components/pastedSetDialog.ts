import { runSetCueImport } from '@renderer/utils/setCueSelection'
import { createVNode, render } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { attachAppContext } from '@renderer/utils/appContext'
import { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import {
  activateSongsAreaPane,
  replaceSongsAreaPaneSongList,
  resolveSongsAreaPaneForLibraryClick
} from '@renderer/utils/songsAreaSplit'
import { sanitizeSetExportNamePart } from '@shared/setFolderExportName'
import type { SetMatchTrack } from '@shared/pastedSet'
import { resolveUniqueChildName, removeChildNode } from './libraryItem/setPackageTransfer'
import PastedSetDialog from './pastedSetDialog.vue'

export function openPastedSet(parentUuid?: string) {
  const runtime = useRuntimeStore()
  const parentId =
    parentUuid || runtime.libraryTree.children?.find((n) => n.dirName === 'SetLibrary')?.uuid
  if (!parentId || runtime.confirmShow) return
  const container = document.createElement('div')
  document.body.appendChild(container)
  async function save(name: string, tracks: SetMatchTrack[]) {
    if (runtime.isProgressing) throw new Error(t('import.waitForTask'))
    const parent = libraryUtils.getLibraryTreeByUUID(parentId!)
    if (!parent) throw new Error(t('library.setDestinationUnavailable'))
    const uuid = uuidV4()
    const children = (parent.children ||= [])
    const dirName = resolveUniqueChildName(children, sanitizeSetExportNamePart(name))
    children.push({
      uuid,
      dirName,
      type: 'setList',
      order: 1 + Math.max(0, ...children.map((n) => n.order || 0)),
      children: []
    })
    runtime.isProgressing = true
    try {
      if (!(await libraryUtils.diffLibraryTreeExecuteFileOperation()))
        throw new Error(t('library.setPackageCreatePlaylistFailed'))
      const discardEmptySet = async (cause?: unknown) => {
        removeChildNode(parent, uuid)
        if (!(await libraryUtils.diffLibraryTreeExecuteFileOperation()))
          throw new Error(t('library.setDestinationUnavailable'), { cause })
      }
      const result = await runSetCueImport<{ status: 'imported' }>((answer) =>
        window.electron.ipcRenderer.invoke('setList:append-matches', uuid, tracks, answer)
      ).catch(async (error) => {
        await discardEmptySet(error)
        throw error
      })
      if (!result) {
        await discardEmptySet()
        return false as const
      }
      emitter.emit('playlistContentChanged', { uuids: [uuid] })
      emitter.emit('setList/itemsChanged', { uuids: [uuid] })
      runtime.libraryAreaSelected = 'SetLibrary'
      if (runtime.songsAreaPanels.splitEnabled) {
        const pane = resolveSongsAreaPaneForLibraryClick(runtime)
        replaceSongsAreaPaneSongList(runtime, pane, uuid)
        activateSongsAreaPane(runtime, pane)
      } else runtime.songsArea.songListUUID = uuid
    } finally {
      runtime.isProgressing = false
    }
  }
  const vnode = createVNode(PastedSetDialog, {
    save,
    close: () => {
      render(null, container)
      container.remove()
    }
  })
  attachAppContext(vnode)
  render(vnode, container)
}
