import { usbSyncTitleKey } from './usbSyncTitle'
import { createVNode, render } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import rightClickMenu from '@renderer/components/rightClickMenu'
import { attachAppContext } from '@renderer/utils/appContext'
import { openDjPlaylistSource } from '@renderer/utils/djPlaylist'
import { t } from '@renderer/utils/translate'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { deletePioneerUsbHistory, removeHistoryFromTree } from '@renderer/utils/pioneerUsbHistory'
import type { IMenu, IPioneerPlaylistTreeNode } from '../../../../../types/globals'
import PioneerUsbHistoryDialog from './PioneerUsbHistoryDialog.vue'
import type { PioneerDriveIcon } from './useRekordboxSourceIcons'

export const buildSourceBusyMenuItem = (
  menuName: IMenu['menuName'],
  disabled: boolean,
  disabledReasonKey: string
): IMenu =>
  disabled
    ? { menuName, disabled, disabledReasonKey, disabledStatusKey: 'pioneer.menuStatusReading' }
    : { menuName }

export function showPioneerDriveContextMenu(
  event: MouseEvent,
  sourceBusy: boolean,
  importArtistsItem: IMenu,
  drive: PioneerDriveIcon
) {
  const readingReason = 'pioneer.sourceReadingBusyReason'
  const syncItem = {
    ...buildSourceBusyMenuItem('pioneerUsb.manage', sourceBusy, readingReason),
    labelKey: usbSyncTitleKey(drive.syncState)
  }
  return rightClickMenu({
    menuArr: [
      ...(drive.libraryType === 'engineLibrary' ? [] : [[syncItem]]),
      [buildSourceBusyMenuItem('pioneer.viewHistory', sourceBusy, readingReason)],
      [importArtistsItem],
      [buildSourceBusyMenuItem('similarTracks.menu', sourceBusy, readingReason)],
      [buildSourceBusyMenuItem('fingerprints.scanLibraryToFingerprint', sourceBusy, readingReason)],
      [
        buildSourceBusyMenuItem(
          'library.ejectUsbDrive',
          sourceBusy,
          'pioneer.sourceEjectBusyReason'
        )
      ]
    ],
    clickEvent: event
  })
}

function selectHistory(
  sourceName: string,
  sessions: IPioneerPlaylistTreeNode[],
  deleteSession: (session: IPioneerPlaylistTreeNode) => Promise<boolean>
) {
  return new Promise<number | null>((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const close = (sessionId: number | null) => {
      render(null, host)
      host.remove()
      resolve(sessionId)
    }
    render(
      attachAppContext(
        createVNode(PioneerUsbHistoryDialog, {
          sourceName,
          sessions,
          deleteSession,
          onSelect: (sessionId: number) => close(sessionId),
          onCancel: () => close(null)
        })
      ),
      host
    )
  })
}

export async function openPioneerDriveHistory(
  runtime: ReturnType<typeof useRuntimeStore>,
  item: PioneerDriveIcon,
  loadTree: () => Promise<IPioneerPlaylistTreeNode[]>
) {
  try {
    const libraryType = item.libraryType
    let treeNodes = await loadTree()
    const sessions = treeNodes.find((node) => node.isHistory && node.isFolder)?.children || []
    const selectedPlaylistId = await selectHistory(item.tooltip, sessions, async (session) => {
      if (runtime.isProgressing) return false
      runtime.isProgressing = true
      try {
        const deleted = await deletePioneerUsbHistory(
          runtime,
          {
            rootPath: item.path,
            libraryType,
            playlistId: session.id,
            sourceKey: item.key,
            sourceName: item.tooltip
          },
          session.name
        )
        if (deleted) treeNodes = removeHistoryFromTree(treeNodes, session.id)
        return deleted
      } finally {
        runtime.isProgressing = false
      }
    })
    if (selectedPlaylistId === null) return

    openDjPlaylistSource(runtime, {
      externalKind: null,
      browser: {
        selectedSourceKey: item.key,
        usbUuid: item.usbUuid,
        selectedSourceName: item.tooltip,
        selectedSourceRootPath: item.path,
        selectedSourceKind: 'usb',
        selectedLibraryType: item.libraryType,
        selectedPlaylistId,
        loading: false,
        visibleSongCount: 0,
        pendingAnalysisCount: 0,
        firstPendingAnalysisFilePath: '',
        visibleAnalysisProgressCount: 0,
        treeNodes
      }
    })
  } catch (error) {
    await confirm({
      title: t('pioneer.viewHistory'),
      content: [
        t('pioneer.loadHistoryFailed'),
        error instanceof Error ? error.message : String(error)
      ],
      confirmShow: false
    })
  }
}
