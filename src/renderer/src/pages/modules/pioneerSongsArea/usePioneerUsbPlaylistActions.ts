import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { computed, ref, onUnmounted, type Ref, type ShallowRef } from 'vue'
import emitter from '@renderer/utils/mitt'
import {
  clearRekordboxSourceCache,
  clearRekordboxSourceCachesByKind,
  setCachedRekordboxSourceTree
} from '@renderer/utils/rekordboxLibraryCache'
import {
  prepareAndApplyPioneerUsbWrite,
  showPioneerUsbWriteError
} from '@renderer/utils/pioneerUsbWrite'
import { t } from '@renderer/utils/translate'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { PioneerUsbLibraryType, PioneerUsbWriteOperation } from '@shared/pioneerUsbWrite'
import type {
  IPioneerPlaylistTrack,
  IPioneerPlaylistTreeNode,
  ISongInfo
} from '../../../../../types/globals'

type UsbContext = {
  playlistId: number
  playlistName: string
  rootPath: string
  libraryType: PioneerUsbLibraryType
  sourceCacheKey: string
  usbUuid?: string
}

const MAX_REFRESH_RETRIES = 6
let usbActionOriginSeq = 0

export const usePioneerUsbPlaylistActions = (params: {
  runtime: ReturnType<typeof useRuntimeStore>
  usbUuid?: Ref<string | undefined>
  enabled: Ref<boolean>
  originalTracks: ShallowRef<IPioneerPlaylistTrack[]>
  selectedRowKeys: Ref<string[]>
  selectedPlaylistId: Ref<number>
  selectedSourceRootPath: Ref<string>
  selectedLibraryType: Ref<string>
  selectedSourceCacheKey: Ref<string>
  selectedPlaylistNode: Ref<IPioneerPlaylistTreeNode | null>
  onTreeUpdated?: (nodes: IPioneerPlaylistTreeNode[], selectedId: number) => void
  refreshPlaylistTracks: (options?: {
    reuseRuntime?: boolean
    previousRowKeysInNewOrder?: string[]
  }) => Promise<void>
}) => {
  const usbMutationPending = ref(false)
  let disposed = false
  const originToken = `pioneer-usb-action-${++usbActionOriginSeq}`
  const usbWriting = computed(() => usbMutationPending.value)
  const captureContext = (options?: {
    allowReadOnly?: boolean
  }): Pick<
    UsbContext,
    'rootPath' | 'libraryType' | 'sourceCacheKey' | 'usbUuid' | 'playlistId' | 'playlistName'
  > | null => {
    if (!options?.allowReadOnly && !params.enabled.value) return null
    if (!params.selectedSourceRootPath.value) return null
    const libraryType = params.selectedLibraryType.value
    if (
      libraryType !== 'oneLibrary' &&
      libraryType !== 'deviceLibrary' &&
      libraryType !== 'engineLibrary'
    )
      return null
    return {
      rootPath: params.selectedSourceRootPath.value,
      libraryType,
      sourceCacheKey: params.selectedSourceCacheKey.value,
      usbUuid: params.usbUuid?.value,
      playlistId: params.selectedPlaylistId.value,
      playlistName: params.selectedPlaylistNode.value?.name || ''
    }
  }
  const resolveRawTracks = (songs?: ISongInfo[]) => {
    const keys = new Set(
      songs
        ? songs.map((song) => song.mixtapeItemId || song.filePath)
        : params.selectedRowKeys.value
    )
    const tracks = params.originalTracks.value.filter((track) => keys.has(track.rowKey))
    if (keys.size && tracks.length !== keys.size) throw new Error(t('pioneerUsb.selectionChanged'))
    return tracks
  }
  const refreshAfterWrite = async (
    context: NonNullable<ReturnType<typeof captureContext>>,
    options?: {
      reorderOnly?: boolean
      reuseRuntime?: boolean
      previousRowKeysInNewOrder?: string[]
    }
  ) => {
    const refresh = () =>
      params.refreshPlaylistTracks({
        reuseRuntime: options?.reuseRuntime === true,
        previousRowKeysInNewOrder: options?.previousRowKeysInNewOrder
      })
    await window.electron.ipcRenderer.invoke(
      'pioneer-device-library:wait-for-writes',
      context.rootPath
    )
    clearRekordboxSourceCachesByKind('usb')
    clearRekordboxSourceCache(context.sourceCacheKey)
    if (options?.reorderOnly) {
      if (
        !disposed &&
        params.selectedSourceCacheKey.value === context.sourceCacheKey &&
        params.selectedPlaylistId.value === context.playlistId
      )
        await refresh()
      return
    }
    const loadTreeArgs: [string, PioneerUsbLibraryType] | [string, PioneerUsbLibraryType, string] =
      context.usbUuid
        ? [context.rootPath, context.libraryType, context.usbUuid]
        : [context.rootPath, context.libraryType]
    const result = (await window.electron.ipcRenderer.invoke(
      'pioneer-device-library:load-tree',
      ...loadTreeArgs
    )) as { treeNodes?: IPioneerPlaylistTreeNode[] }
    const nodes = result.treeNodes || []
    const hasPlaylist = (items: IPioneerPlaylistTreeNode[], targetId: number): boolean =>
      items.some(
        (node) =>
          node.id === targetId || Boolean(node.children && hasPlaylist(node.children, targetId))
      )
    const selectedId = hasPlaylist(nodes, context.playlistId) ? context.playlistId : 0
    const sameSource = !disposed && params.selectedSourceCacheKey.value === context.sourceCacheKey
    const currentId = params.selectedPlaylistId.value
    const targetSelectedId =
      sameSource && currentId !== context.playlistId
        ? currentId && hasPlaylist(nodes, currentId)
          ? currentId
          : 0
        : selectedId
    setCachedRekordboxSourceTree(context.sourceCacheKey, nodes, {
      selectedPlaylistId: targetSelectedId
    })
    if (!sameSource) return
    if (params.onTreeUpdated) {
      params.onTreeUpdated(nodes, targetSelectedId)
      const navigator = params.runtime.pioneerDeviceLibrary
      if (
        sameRendererFilePath(navigator.selectedSourceRootPath, context.rootPath) &&
        navigator.selectedLibraryType === context.libraryType
      ) {
        navigator.treeNodes = nodes
        if (!selectedId && navigator.selectedPlaylistId === context.playlistId)
          navigator.selectedPlaylistId = 0
      }
      if (selectedId && params.selectedPlaylistId.value === context.playlistId) await refresh()
      return
    }
    if (JSON.stringify(params.runtime.pioneerDeviceLibrary.treeNodes) !== JSON.stringify(nodes)) {
      params.runtime.pioneerDeviceLibrary.treeNodes = nodes
    }
    if (!selectedId && params.selectedPlaylistId.value === context.playlistId) {
      params.runtime.pioneerDeviceLibrary.selectedPlaylistId = 0
      return
    }
    if (params.selectedPlaylistId.value === context.playlistId) await refresh()
  }
  const runOperation = async (
    operation: PioneerUsbWriteOperation,
    label: string,
    context: NonNullable<ReturnType<typeof captureContext>>,
    previousRowKeysInNewOrder?: string[]
  ) => {
    if (usbMutationPending.value) return false
    usbMutationPending.value = true
    try {
      const result = await prepareAndApplyPioneerUsbWrite(
        {
          rootPath: context.rootPath,
          libraryType: context.libraryType,
          usbUuid: context.usbUuid,
          operation
        },
        label
      )
      if (!result) return false
      emitter.emit('pioneerUsb/changed', {
        rootPath: context.rootPath,
        analysisUnchanged: true,
        originToken
      })
      try {
        await refreshAfterWrite(context, {
          reorderOnly: operation.kind === 'reorder',
          previousRowKeysInNewOrder,
          reuseRuntime: true
        })
      } catch (error) {
        await showPioneerUsbWriteError(
          new Error(
            `${t('pioneerUsb.refreshFailed')}\n${error instanceof Error ? error.message : String(error)}`
          ),
          t('pioneerUsb.refreshFailureTitle')
        )
      }
      return true
    } finally {
      usbMutationPending.value = false
    }
  }
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let refreshRunning = false
  let refreshAgain = false
  let refreshReuseRuntime = true
  let refreshRetryCount = 0
  const refreshChangedSource = async () => {
    if (disposed) return
    if (refreshRunning) {
      refreshAgain = true
      return
    }
    refreshRunning = true
    try {
      do {
        refreshAgain = false
        const reuseRuntime = refreshReuseRuntime
        refreshReuseRuntime = true
        const context = captureContext({ allowReadOnly: true })
        if (context) await refreshAfterWrite(context, { reuseRuntime })
      } while (refreshAgain && !disposed)
      refreshRetryCount = 0
    } catch (error) {
      if (disposed) return
      // A retry must not lose an earlier notification that may have changed ANLZ.
      refreshReuseRuntime = false
      const message = error instanceof Error ? error.message : String(error)
      if (
        refreshRetryCount < MAX_REFRESH_RETRIES &&
        (message.includes('此 U 盘正在写入') || message.includes('读取期间 U 盘已更新'))
      ) {
        refreshRetryCount += 1
        if (refreshTimer) clearTimeout(refreshTimer)
        refreshTimer = setTimeout(() => {
          refreshTimer = undefined
          void refreshChangedSource()
        }, 400)
      } else {
        refreshRetryCount = 0
        await showPioneerUsbWriteError(error, t('pioneerUsb.refreshFailureTitle'))
      }
    } finally {
      refreshRunning = false
    }
  }
  const handleUsbChanged = (value: unknown) => {
    if (!value || typeof value !== 'object' || !('rootPath' in value)) return
    if ('originToken' in value && value.originToken === originToken) return
    clearRekordboxSourceCachesByKind('usb')
    if (!sameRendererFilePath(value.rootPath, params.selectedSourceRootPath.value)) return
    refreshRetryCount = 0
    refreshReuseRuntime &&= 'analysisUnchanged' in value && value.analysisUnchanged === true
    if (refreshTimer) clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined
      void refreshChangedSource()
    }, 400)
  }
  emitter.on('pioneerUsb/changed', handleUsbChanged)
  onUnmounted(() => {
    disposed = true
    emitter.off('pioneerUsb/changed', handleUsbChanged)
    if (refreshTimer) clearTimeout(refreshTimer)
  })
  const editSelectedTracks = async (
    kind: 'remove-from-playlist' | 'delete-tracks',
    songs: ISongInfo[]
  ) => {
    const context = captureContext()
    if (!context || usbMutationPending.value) return
    try {
      const selected = resolveRawTracks(songs)
      const trackIds = selected.map((track) => track.trackId)
      const keys = new Set(selected.map((track) => track.rowKey))
      const original = params.originalTracks.value
      if (!trackIds.length) return
      await runOperation(
        kind === 'remove-from-playlist'
          ? {
              kind,
              playlistId: context.playlistId,
              trackIds,
              ...(context.libraryType === 'engineLibrary'
                ? {}
                : {
                    expectedTrackIds: original.map((track) => track.trackId),
                    memberPositions: original.flatMap((track, index) =>
                      keys.has(track.rowKey) ? [index] : []
                    )
                  })
            }
          : { kind, trackIds },
        t(
          kind === 'remove-from-playlist'
            ? 'rekordboxDesktop.removeTracksFromPlaylistAction'
            : 'common.delete'
        ),
        context,
        kind === 'remove-from-playlist'
          ? original.filter((track) => !keys.has(track.rowKey)).map((track) => track.rowKey)
          : undefined
      )
    } catch (error) {
      await showPioneerUsbWriteError(error)
    }
  }
  const deleteUsbPlaylist = async () => {
    const context = captureContext()
    if (!context) return
    await runOperation(
      { kind: 'delete-playlist', playlistId: context.playlistId, deleteExclusiveTracks: true },
      `${t('common.delete')}: ${context.playlistName}`,
      context
    )
  }
  const applyAutoOrder: import('./usbOrderSession').ApplyUsbOrder = async (
    source,
    name,
    expectedTrackIds,
    expectedPaths,
    trackIds
  ) => {
    const context = captureContext()
    if (
      disposed ||
      !context ||
      !sameRendererFilePath(context.rootPath, source.rootPath) ||
      context.usbUuid !== source.usbUuid ||
      context.playlistId !== source.playlistId ||
      context.libraryType !== source.libraryType ||
      context.playlistName !== name
    )
      return false
    try {
      return await runOperation(
        {
          kind: 'reorder',
          playlistId: source.playlistId,
          expectedPlaylistName: name,
          expectedTrackIds,
          expectedPaths,
          trackIds
        },
        t('pioneerUsb.reorder') + ' · ' + name,
        context
      )
    } catch (error) {
      await showPioneerUsbWriteError(error)
      return false
    }
  }
  const saveUsbOrder = async (orderedSongs: ISongInfo[]) => {
    const context = captureContext()
    if (!context) return
    try {
      const byKey = new Map(
        params.originalTracks.value.map((track) => [track.rowKey, track.trackId])
      )
      const trackIds = orderedSongs.map((song) => byKey.get(song.mixtapeItemId || ''))
      if (
        new Set(orderedSongs.map((song) => song.mixtapeItemId)).size !== orderedSongs.length ||
        trackIds.some((id) => id === undefined) ||
        trackIds.length !== params.originalTracks.value.length
      ) {
        throw new Error(t('pioneerUsb.incompleteOrder'))
      }
      await runOperation(
        {
          kind: 'reorder',
          playlistId: context.playlistId,
          ...(context.libraryType === 'engineLibrary'
            ? {}
            : {
                expectedTrackIds: params.originalTracks.value.map((track) => track.trackId)
              }),
          trackIds: trackIds.filter((id): id is number => id !== undefined)
        },
        `${t('pioneerUsb.reorder')}: ${context.playlistName}`,
        context,
        orderedSongs.map((song) => song.mixtapeItemId || '')
      )
    } catch (error) {
      await showPioneerUsbWriteError(error)
    }
  }
  const reorderUsbTracks = async (
    sourceItemIds: string[],
    targetIndex: number,
    visibleSongs: ISongInfo[]
  ) => {
    const moving = new Set(sourceItemIds)
    const moved = visibleSongs.filter((song) => moving.has(song.mixtapeItemId || ''))
    const remaining = visibleSongs.filter((song) => !moving.has(song.mixtapeItemId || ''))
    if (!moved.length) return
    const boundedIndex = Math.max(0, Math.min(visibleSongs.length, Math.floor(targetIndex)))
    const movedBefore = visibleSongs
      .slice(0, boundedIndex)
      .filter((song) => moving.has(song.mixtapeItemId || '')).length
    const index = boundedIndex - movedBefore
    await saveUsbOrder([...remaining.slice(0, index), ...moved, ...remaining.slice(index)])
  }
  return {
    usbWriting,
    removeUsbTracks: (songs: ISongInfo[]) => editSelectedTracks('remove-from-playlist', songs),
    deleteUsbTracks: (songs: ISongInfo[]) => editSelectedTracks('delete-tracks', songs),
    deleteUsbPlaylist,
    applyAutoOrder,
    saveUsbOrder,
    reorderUsbTracks
  }
}
