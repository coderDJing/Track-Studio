import { onUnmounted, type ComputedRef, type Ref } from 'vue'
import emitter from '@renderer/utils/mitt'
import type { ExternalLibraryKind } from '@shared/externalLibrary'
import type { IPioneerPlaylistTreeNode } from '../../../../../types/globals'

export type DjPlaylistRefreshPayload = {
  sourceKey?: string
  sourceKind?: 'desktop' | ExternalLibraryKind
  playlistId?: number
  externalId?: string
  originToken?: string
  skipSavedFilter?: boolean
}

export const usePioneerDjPlaylistRefresh = (params: {
  originToken: string
  isDesktopSource: ComputedRef<boolean>
  isExternalSource: ComputedRef<boolean>
  savedUsbSource: ComputedRef<unknown>
  selectedSourceKey: ComputedRef<string>
  selectedExternalKind: ComputedRef<ExternalLibraryKind | null>
  selectedPlaylistId: ComputedRef<number>
  selectedPlaylistNode: ComputedRef<IPioneerPlaylistTreeNode | null>
  savedFilter: ComputedRef<unknown>
  refreshSavedView: () => void
  loadPlaylistTracks: () => void
}) => {
  const handleDjPlaylistRefresh = (payload?: DjPlaylistRefreshPayload) => {
    if (!payload || (payload.originToken && payload.originToken === params.originToken)) return
    if (
      !params.isDesktopSource.value &&
      !params.isExternalSource.value &&
      !params.savedUsbSource.value
    )
      return
    const matchesKey = Boolean(
      payload.sourceKey && payload.sourceKey === params.selectedSourceKey.value
    )
    const matchesKind = Boolean(
      payload.sourceKind &&
      (payload.sourceKind === 'desktop'
        ? params.isDesktopSource.value
        : params.selectedExternalKind.value === payload.sourceKind)
    )
    if (!matchesKey && !matchesKind) return
    if (params.savedFilter.value) {
      if (!payload.skipSavedFilter) params.refreshSavedView()
      return
    }
    const currentExternalId = params.selectedPlaylistNode.value?.externalId
    if (payload.externalId && currentExternalId) {
      if (payload.externalId !== currentExternalId) return
    } else if (
      typeof payload.playlistId === 'number' &&
      payload.playlistId > 0 &&
      payload.playlistId !== params.selectedPlaylistId.value
    ) {
      return
    }
    params.loadPlaylistTracks()
  }

  emitter.on('dj-library:refresh-selected-playlist', handleDjPlaylistRefresh)
  onUnmounted(() => {
    emitter.off('dj-library:refresh-selected-playlist', handleDjPlaylistRefresh)
  })
}
