import { ref, type Ref } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import { clearRekordboxSourceCache } from '@renderer/utils/rekordboxLibraryCache'
import { ensureRekordboxDesktopWriteAvailable } from '@renderer/utils/rekordboxDesktopWriteAvailability'
import { t, externalLibraryTextKey } from '@renderer/utils/translate'
import emitter from '@renderer/utils/mitt'
import { buildRekordboxSourceChannel } from '@shared/rekordboxSources'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { IPioneerPlaylistTreeNode, ISongInfo } from '../../../../../types/globals'
import type {
  RekordboxDesktopRemovePlaylistTracksResponse,
  RekordboxDesktopReorderPlaylistTracksResponse
} from '@shared/rekordboxDesktopPlaylist'
import type { ExternalLibraryMutationResponse, ExternalLibraryKind } from '@shared/externalLibrary'

export const usePioneerDesktopPlaylistActions = (params: {
  runtime: ReturnType<typeof useRuntimeStore>
  selectedPlaylistId: Ref<number>
  selectedExternalKind: Ref<ExternalLibraryKind | null>
  selectedSourceKey?: Ref<string>
  selectedSourceRootPath: Ref<string>
  selectedSourceCacheKey: Ref<string>
  currentPlaybackListKey: Ref<string>
  visibleSongs: Ref<ISongInfo[]>
  selectedTreeNodes?: Ref<IPioneerPlaylistTreeNode[]>
  originToken?: string
  refreshPlaylistTracks: (options?: { reuseRuntime?: boolean }) => Promise<void>
}) => {
  const {
    runtime,
    selectedPlaylistId,
    selectedExternalKind,
    selectedSourceRootPath,
    selectedSourceCacheKey,
    currentPlaybackListKey,
    visibleSongs,
    refreshPlaylistTracks
  } = params

  const isExternalLibrary = () => Boolean(selectedExternalKind.value)
  const sourceText = (rekordboxKey: string, seratoKey: string, values?: Record<string, unknown>) =>
    t(
      !isExternalLibrary()
        ? rekordboxKey
        : externalLibraryTextKey(selectedExternalKind.value, seratoKey),
      values
    )

  const resolveExternalPlaylistId = (targetPlaylistId = selectedPlaylistId.value) => {
    const walk = (nodes: IPioneerPlaylistTreeNode[]): string | undefined => {
      for (const node of nodes) {
        if (node.id === targetPlaylistId) return node.externalId
        if (node.children?.length) {
          const match = walk(node.children)
          if (match) return match
        }
      }
      return undefined
    }
    return walk(params.selectedTreeNodes?.value || runtime.pioneerDeviceLibrary.treeNodes || [])
  }

  const invokeExternalMutation = async (payload: Record<string, unknown>) =>
    (await window.electron.ipcRenderer.invoke('external-library:mutate', {
      kind: selectedExternalKind.value,
      path: selectedSourceRootPath.value,
      externalId: resolveExternalPlaylistId(),
      ...payload
    })) as ExternalLibraryMutationResponse

  const playlistMutationPending = ref(false)

  const runWithPlaylistMutationPending = async <T>(task: () => Promise<T>): Promise<T> => {
    playlistMutationPending.value = true
    try {
      return await task()
    } finally {
      playlistMutationPending.value = false
    }
  }

  const showRekordboxFailureDialog = async (message: string, logPath?: string) => {
    const content = [
      sourceText('rekordboxDesktop.failedReason', 'library.externalLibraryFailedReason', {
        message: message || t('common.unknownError')
      })
    ]
    if (logPath) {
      content.push(
        sourceText('rekordboxDesktop.failureLogHint', 'library.externalLibraryFailureLogHint', {
          path: logPath
        })
      )
    }
    await confirm({
      title: sourceText('rekordboxDesktop.failureTitle', 'library.seratoFailureTitle'),
      content,
      confirmShow: false,
      innerWidth: 620,
      innerHeight: 0,
      textAlign: 'left',
      canCopyText: Boolean(logPath)
    })
  }

  const syncPlaybackListFromVisibleSongs = () => {
    if (runtime.playingData.playingSongListUUID !== currentPlaybackListKey.value) return
    const previous = runtime.playingData.playingSongListData
    if (
      previous.length === visibleSongs.value.length &&
      previous.every((song, index) => song === visibleSongs.value[index])
    )
      return
    runtime.playingData.playingSongListData = [...visibleSongs.value]
  }

  const isCurrentTarget = (sourceCacheKey: string, playlistId: number) =>
    selectedSourceCacheKey.value === sourceCacheKey && selectedPlaylistId.value === playlistId

  const refreshAfterWrite = async (
    sourceCacheKey: string,
    playlistId: number,
    externalKind: ExternalLibraryKind | null,
    externalId?: string,
    sourceKey?: string
  ) => {
    clearRekordboxSourceCache(sourceCacheKey)
    if (sourceCacheKey) {
      emitter.emit('rekordbox-desktop:playlist-content-changed', sourceCacheKey)
    }
    const sourceKind =
      externalKind || (sourceCacheKey.startsWith('desktop::') ? ('desktop' as const) : undefined)
    if (sourceKind || sourceKey) {
      emitter.emit('dj-library:refresh-selected-playlist', {
        sourceKey: sourceKey || undefined,
        sourceKind,
        playlistId,
        externalId,
        originToken: params.originToken,
        skipSavedFilter: true
      })
    }
    if (!isCurrentTarget(sourceCacheKey, playlistId)) return false
    await refreshPlaylistTracks({ reuseRuntime: !selectedExternalKind.value })
    return isCurrentTarget(sourceCacheKey, playlistId)
  }

  const sortRowKeysByVisibleSongs = (rowKeys: string[]) => {
    const indexMap = new Map<string, number>()
    visibleSongs.value.forEach((item, index) => {
      const key = String(item.mixtapeItemId || '').trim()
      if (!key || indexMap.has(key)) return
      indexMap.set(key, index)
    })
    return [...rowKeys].sort((left, right) => {
      const leftIndex = indexMap.get(left)
      const rightIndex = indexMap.get(right)
      if (leftIndex === undefined && rightIndex === undefined) return 0
      if (leftIndex === undefined) return 1
      if (rightIndex === undefined) return -1
      return leftIndex - rightIndex
    })
  }

  const removeTracksFromDesktopPlaylist = async (selectedTracks: ISongInfo[], enabled: boolean) => {
    if (!enabled || playlistMutationPending.value) return
    const playlistId = selectedPlaylistId.value
    const sourceCacheKey = selectedSourceCacheKey.value
    const externalKind = selectedExternalKind.value
    const sourceKey = params.selectedSourceKey?.value || ''
    const externalId = resolveExternalPlaylistId(playlistId)
    const rowKeys = selectedTracks
      .map((item) => String(item.mixtapeItemId || '').trim())
      .filter(Boolean)
    if (!playlistId || rowKeys.length === 0) return

    const confirmContent =
      rowKeys.length === 1
        ? [
            sourceText(
              'rekordboxDesktop.removeTrackFromPlaylistConfirmLine1',
              'library.removeTrackFromSeratoPlaylistConfirmLine1',
              {
                name: selectedTracks[0]?.title || t('tracks.unknownTrack')
              }
            ),
            sourceText(
              'rekordboxDesktop.removeTracksFromPlaylistConfirmLine2',
              'library.removeTracksFromSeratoPlaylistConfirmLine2'
            )
          ]
        : [
            sourceText(
              'rekordboxDesktop.removeTracksFromPlaylistConfirmCount',
              'library.removeTracksFromSeratoPlaylistConfirmCount',
              { count: rowKeys.length }
            ),
            sourceText(
              'rekordboxDesktop.removeTracksFromPlaylistConfirmLine2',
              'library.removeTracksFromSeratoPlaylistConfirmLine2'
            )
          ]
    const confirmResult = await confirm({
      confirmText: t('rekordboxDesktop.removeTracksFromPlaylistAction'),
      title: sourceText(
        'rekordboxDesktop.removeTracksFromPlaylistTitle',
        'library.removeTracksFromSeratoPlaylistTitle'
      ),
      content: confirmContent,
      innerWidth: 620,
      innerHeight: 0,
      textAlign: 'left'
    })
    if (confirmResult !== 'confirm') return
    if (!isCurrentTarget(sourceCacheKey, playlistId) || playlistMutationPending.value) return

    await runWithPlaylistMutationPending(async () => {
      try {
        let response:
          ExternalLibraryMutationResponse | RekordboxDesktopRemovePlaylistTracksResponse | null
        if (isExternalLibrary()) {
          response = await invokeExternalMutation({ operation: 'remove-tracks', rowKeys })
        } else {
          if (!(await ensureRekordboxDesktopWriteAvailable('edit'))) return
          response = (await window.electron.ipcRenderer.invoke(
            buildRekordboxSourceChannel('desktop', 'remove-playlist-tracks'),
            { playlistId, rowKeys }
          )) as RekordboxDesktopRemovePlaylistTracksResponse
        }

        if (!response || !response.ok) {
          if (!response) return
          await showRekordboxFailureDialog(response.summary.errorMessage, response.summary.logPath)
          return
        }

        if (
          !(await refreshAfterWrite(
            sourceCacheKey,
            playlistId,
            externalKind,
            externalId,
            sourceKey
          ))
        )
          return
        syncPlaybackListFromVisibleSongs()
      } catch (error) {
        await showRekordboxFailureDialog(
          error instanceof Error ? error.message : String(error || t('common.unknownError'))
        )
      }
    })
  }

  const reorderTracksInDesktopPlaylist = async (
    sourceItemIds: string[],
    targetIndex: number,
    enabled: boolean
  ) => {
    if (!enabled || playlistMutationPending.value) return
    const playlistId = selectedPlaylistId.value
    const sourceCacheKey = selectedSourceCacheKey.value
    const externalKind = selectedExternalKind.value
    const sourceKey = params.selectedSourceKey?.value || ''
    const externalId = resolveExternalPlaylistId(playlistId)
    const rowKeys = sortRowKeysByVisibleSongs(
      sourceItemIds.map((item) => String(item || '').trim()).filter(Boolean)
    )
    if (!playlistId || rowKeys.length === 0) return

    await runWithPlaylistMutationPending(async () => {
      try {
        let response:
          ExternalLibraryMutationResponse | RekordboxDesktopReorderPlaylistTracksResponse | null
        if (isExternalLibrary()) {
          response = await invokeExternalMutation({
            operation: 'reorder-tracks',
            rowKeys,
            targetIndex
          })
        } else {
          if (!(await ensureRekordboxDesktopWriteAvailable('edit'))) return
          response = (await window.electron.ipcRenderer.invoke(
            buildRekordboxSourceChannel('desktop', 'reorder-playlist-tracks'),
            { playlistId, rowKeys, targetIndex }
          )) as RekordboxDesktopReorderPlaylistTracksResponse
        }

        if (!response || !response.ok) {
          if (!response) return
          await showRekordboxFailureDialog(response.summary.errorMessage, response.summary.logPath)
          return
        }

        if (
          !(await refreshAfterWrite(
            sourceCacheKey,
            playlistId,
            externalKind,
            externalId,
            sourceKey
          ))
        )
          return
        syncPlaybackListFromVisibleSongs()
      } catch (error) {
        await showRekordboxFailureDialog(
          error instanceof Error ? error.message : String(error || t('common.unknownError'))
        )
      }
    })
  }

  const renumberTracksInDesktopPlaylist = async (orderedSongs: ISongInfo[], enabled: boolean) => {
    if (!enabled || playlistMutationPending.value) return
    const playlistId = selectedPlaylistId.value
    const sourceCacheKey = selectedSourceCacheKey.value
    const externalKind = selectedExternalKind.value
    const sourceKey = params.selectedSourceKey?.value || ''
    const externalId = resolveExternalPlaylistId(playlistId)
    const rowKeys = orderedSongs
      .map((item) => String(item.mixtapeItemId || '').trim())
      .filter(Boolean)
    if (!playlistId || rowKeys.length <= 1) return

    await runWithPlaylistMutationPending(async () => {
      try {
        let response:
          ExternalLibraryMutationResponse | RekordboxDesktopReorderPlaylistTracksResponse | null
        if (isExternalLibrary()) {
          response = await invokeExternalMutation({
            operation: 'reorder-tracks',
            rowKeys,
            targetIndex: 0
          })
        } else {
          if (!(await ensureRekordboxDesktopWriteAvailable('edit'))) return
          response = (await window.electron.ipcRenderer.invoke(
            buildRekordboxSourceChannel('desktop', 'reorder-playlist-tracks'),
            { playlistId, rowKeys, targetIndex: 0 }
          )) as RekordboxDesktopReorderPlaylistTracksResponse
        }

        if (!response || !response.ok) {
          if (!response) return
          await showRekordboxFailureDialog(response.summary.errorMessage, response.summary.logPath)
          return
        }

        if (
          !(await refreshAfterWrite(
            sourceCacheKey,
            playlistId,
            externalKind,
            externalId,
            sourceKey
          ))
        )
          return
        syncPlaybackListFromVisibleSongs()
      } catch (error) {
        await showRekordboxFailureDialog(
          error instanceof Error ? error.message : String(error || t('common.unknownError'))
        )
      }
    })
  }

  return {
    playlistMutationPending,
    removeTracksFromDesktopPlaylist,
    reorderTracksInDesktopPlaylist,
    renumberTracksInDesktopPlaylist
  }
}
