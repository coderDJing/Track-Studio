import {
  buildRekordboxSourceCacheKey,
  setCachedRekordboxSourceTree
} from '@renderer/utils/rekordboxLibraryCache'
import { buildRekordboxSourceChannel } from '@shared/rekordboxSources'
import {
  countNodeDescendants,
  findNodeById,
  isPlayablePlaylistNode
} from '@renderer/composables/rekordboxDesktop/useRekordboxTreeUtils'
import { t } from '@renderer/utils/translate'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { IPioneerPlaylistTreeNode } from '../../../../types/globals'

type RuntimeStore = ReturnType<typeof useRuntimeStore>

export const findExternalNode = (
  nodes: IPioneerPlaylistTreeNode[],
  externalId: string
): IPioneerPlaylistTreeNode | null => {
  for (const node of nodes) {
    if (node.externalId === externalId) return node
    const nested = findExternalNode(node.children || [], externalId)
    if (nested) return nested
  }
  return null
}

export const syncRuntimeDesktopTree = (
  runtime: RuntimeStore,
  isExternalSource: boolean,
  nodes: IPioneerPlaylistTreeNode[],
  preferredPlaylistId = 0
) => {
  const sourceKey = String(runtime.pioneerDeviceLibrary.selectedSourceKey || '').trim()
  const rootPath = String(runtime.pioneerDeviceLibrary.selectedSourceRootPath || '').trim()
  if (!sourceKey || !rootPath) return
  if (isExternalSource) {
    const kind = runtime.externalDjLibrary.selectedKind
    if (kind) {
      setCachedRekordboxSourceTree(`external-library::${kind}::${sourceKey}`, nodes, {
        selectedPlaylistId: preferredPlaylistId
      })
    }
    runtime.pioneerDeviceLibrary.treeNodes = nodes
    runtime.pioneerDeviceLibrary.selectedPlaylistId = preferredPlaylistId
    return
  }

  const sourceCacheKey = buildRekordboxSourceCacheKey({
    sourceKind: 'desktop',
    sourceKey,
    rootPath,
    libraryType: runtime.pioneerDeviceLibrary.selectedLibraryType || 'masterDb'
  })
  setCachedRekordboxSourceTree(sourceCacheKey, nodes, {
    selectedPlaylistId: preferredPlaylistId
  })
  if (runtime.pioneerDeviceLibrary.selectedSourceKind !== 'desktop') return
  runtime.pioneerDeviceLibrary.treeNodes = nodes
  runtime.pioneerDeviceLibrary.selectedPlaylistId = preferredPlaylistId
}

export const refreshDesktopSourceTree = async (
  runtime: RuntimeStore,
  isExternalSource: boolean,
  originalTreeNodes: IPioneerPlaylistTreeNode[],
  preferredPlaylistId = 0
) => {
  const isSelectableTreeNode = (node: IPioneerPlaylistTreeNode | null | undefined) =>
    Boolean(node && (node.isFolder || isPlayablePlaylistNode(node)))
  if (isExternalSource) {
    const selectedBefore = findNodeById(
      originalTreeNodes,
      Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) || 0
    )
    const kind = runtime.externalDjLibrary.selectedKind
    const sourcePath = runtime.externalDjLibrary.selectedSourcePath
    if (!kind || !sourcePath) return
    const result = (await window.electron.ipcRenderer.invoke('external-library:load-tree', {
      kind,
      path: sourcePath
    })) as { treeNodes?: IPioneerPlaylistTreeNode[] }
    const treeNodes = Array.isArray(result?.treeNodes) ? result.treeNodes : []
    const preferredNode =
      preferredPlaylistId !== 0 ? findNodeById(treeNodes, preferredPlaylistId) : null
    const currentSelectedNode = selectedBefore?.externalId
      ? findExternalNode(treeNodes, selectedBefore.externalId)
      : null
    const nextSelectedId =
      preferredPlaylistId !== 0 && isSelectableTreeNode(preferredNode)
        ? preferredPlaylistId
        : isSelectableTreeNode(currentSelectedNode)
          ? currentSelectedNode!.id
          : 0
    syncRuntimeDesktopTree(runtime, true, treeNodes, nextSelectedId)
    return
  }
  const result = (await window.electron.ipcRenderer.invoke(
    buildRekordboxSourceChannel('desktop', 'load-tree')
  )) as {
    treeNodes?: IPioneerPlaylistTreeNode[]
  }
  const treeNodes = Array.isArray(result?.treeNodes) ? result.treeNodes : []
  const preferredNode =
    preferredPlaylistId !== 0 ? findNodeById(treeNodes, preferredPlaylistId) : null
  const currentSelectedNode =
    Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) !== 0
      ? findNodeById(treeNodes, Number(runtime.pioneerDeviceLibrary.selectedPlaylistId))
      : null
  const nextSelectedId =
    preferredPlaylistId !== 0 && isSelectableTreeNode(preferredNode)
      ? preferredPlaylistId
      : isSelectableTreeNode(currentSelectedNode)
        ? Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) || 0
        : 0
  syncRuntimeDesktopTree(runtime, false, treeNodes, nextSelectedId)
}

export const buildPioneerTreeStatusText = (options: {
  loading: boolean
  playlistSearch: string
  visibleCount: number
  isSeratoSource: boolean
  isTraktorSource: boolean
  isEngineDjSource: boolean
  isExternalSource: boolean
  isDesktopSource: boolean
}): string => {
  if (options.loading) {
    if (options.isSeratoSource) return t('library.seratoLoadingPlaylistTree')
    if (options.isTraktorSource) return t('library.traktorLoadingPlaylistTree')
    if (options.isEngineDjSource) return t('library.engineDjLoadingPlaylistTree')
    if (options.isExternalSource) return t('library.externalLibraryLoadingTree')
    return options.isDesktopSource
      ? t('rekordboxDesktop.loadingPlaylistTree')
      : t('pioneer.loadingPlaylistTree')
  }
  if (String(options.playlistSearch || '').trim() && !options.visibleCount) {
    return t('pioneer.noMatchingPlaylists')
  }
  if (options.isSeratoSource) return t('library.seratoEmptyPlaylistTree')
  if (options.isTraktorSource) return t('library.traktorEmptyPlaylistTree')
  if (options.isEngineDjSource) return t('library.engineDjEmptyPlaylistTree')
  if (options.isExternalSource) return t('library.externalLibraryEmptyTree')
  return options.isDesktopSource
    ? t('rekordboxDesktop.emptyPlaylistTree')
    : t('pioneer.emptyPlaylistTree')
}

export const buildDeleteNodeConfirmLines = (
  node: IPioneerPlaylistTreeNode,
  sourceText: (rekordboxKey: string, seratoKey: string, values?: Record<string, unknown>) => string
): string[] => {
  if (!node.isFolder) {
    return [
      sourceText(
        'rekordboxDesktop.deletePlaylistConfirmLine1',
        'library.deleteSeratoPlaylistConfirmLine1',
        { name: node.name }
      ),
      sourceText(
        'rekordboxDesktop.deletePlaylistConfirmLine2',
        'library.deleteSeratoPlaylistConfirmLine2'
      )
    ]
  }
  const descendants = countNodeDescendants(node)
  const content = [
    sourceText(
      'rekordboxDesktop.deleteFolderConfirmLine1',
      'library.deleteSeratoFolderConfirmLine1',
      { name: node.name }
    ),
    sourceText(
      'rekordboxDesktop.deleteFolderConfirmLine2',
      'library.deleteSeratoFolderConfirmLine2'
    )
  ]
  if (descendants.folderCount > 0 || descendants.playlistCount > 0) {
    content.push(
      sourceText(
        'rekordboxDesktop.deleteFolderDescendants',
        'library.deleteSeratoFolderDescendants',
        {
          folderCount: descendants.folderCount,
          playlistCount: descendants.playlistCount
        }
      )
    )
  }
  return content
}

export const buildTreeSignature = (nodes: IPioneerPlaylistTreeNode[]) =>
  nodes.map((node) => `${node.id}:${node.order}:${node.children?.length || 0}`).join('|')
