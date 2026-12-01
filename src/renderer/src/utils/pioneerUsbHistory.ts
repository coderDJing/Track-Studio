import { getPioneerHistoryId, type PioneerHistorySource } from '@shared/pioneerUsbHistory'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { IPioneerPlaylistTreeNode } from '../../../types/globals'
import { prepareAndApplyPioneerUsbWrite } from './pioneerUsbWrite'
import { buildRekordboxSourceCacheKey, clearRekordboxSourceCache } from './rekordboxLibraryCache'
import { t } from './translate'

export type PioneerUsbHistorySource = PioneerHistorySource & {
  sourceKey: string
  sourceName: string
}

export function removeHistoryFromTree(nodes: IPioneerPlaylistTreeNode[], id: number) {
  const group = nodes.find((node) => node.isHistory && node.isFolder)
  if (!group?.children?.some((node) => node.id === id)) return nodes
  const children = group.children.filter((node) => node.id !== id)
  return children.length
    ? nodes.map((node) => (node === group ? { ...node, children } : node))
    : nodes.filter((node) => node !== group)
}

export async function deletePioneerUsbHistory(
  runtime: ReturnType<typeof useRuntimeStore>,
  source: PioneerUsbHistorySource,
  name: string,
  afterImport?: { summary: string; count: number; entriesHash: string }
) {
  const { libraryType, playlistId, rootPath, sourceKey, sourceName } = source
  const historyId = getPioneerHistoryId(playlistId)
  if (historyId === null) return false
  const result = await prepareAndApplyPioneerUsbWrite(
    {
      rootPath,
      libraryType,
      usbUuid: libraryType === 'engineLibrary' ? sourceKey.split(':').at(-1) : undefined,
      operation: {
        kind: 'delete-history',
        historyId,
        expectedName: name,
        ...(afterImport && { expectedEntriesHash: afterImport.entriesHash })
      }
    },
    t('pioneer.deleteHistoryTarget', { name: name || t('pioneer.unnamedHistory') }),
    { deviceName: sourceName, afterImport }
  )
  if (!result) return false
  clearRekordboxSourceCache(
    buildRekordboxSourceCacheKey({ sourceKind: 'usb', sourceKey, rootPath, libraryType })
  )
  const matches = (browser?: typeof runtime.pioneerDeviceLibrary) =>
    browser?.selectedSourceKind === 'usb' &&
    browser.selectedSourceKey === sourceKey &&
    browser.selectedLibraryType === libraryType
  const navigator = runtime.pioneerDeviceLibrary
  if (matches(navigator)) {
    const updated = removeHistoryFromTree(navigator.treeNodes, playlistId)
    if (updated !== navigator.treeNodes) navigator.treeNodes = updated
  }
  for (const pane of ['single', 'left', 'right'] as const) {
    const browser = runtime.songsAreaPanels.panes[pane].djPlaylist?.browser
    if (matches(browser) && browser?.selectedPlaylistId === playlistId) {
      runtime.clearSongsAreaPaneState(pane)
    }
  }
  return true
}
