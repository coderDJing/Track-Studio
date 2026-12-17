import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { removeExternalPlaylistSongs } from '@renderer/utils/externalPlaylist'
import { nextTick, type Ref } from 'vue'
import type { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import type { ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import type { ISongInfo } from '../../../../../../types/globals'
import { t } from '@renderer/utils/translate'
import confirm from '@renderer/components/confirmDialog'
import emitter from '@renderer/utils/mitt'
import libraryUtils from '@renderer/utils/libraryUtils'
import {
  applyRecycleBinRemoval,
  delSongsViaSend,
  permanentlyDelSongsViaSend,
  type DeleteSummary
} from '@renderer/utils/recycleBinActions'
import { showDeleteSummaryIfNeeded } from './songItemContextMenuSummaries'
import { detectSongsAreaScrollCarrier } from './scrollCarrier'
import {
  collectSavedFilterSourceUuids,
  groupSavedFilterPathsBySongListPath,
  groupSavedFilterSongsBySourceUuid,
  type LocalSavedFilterLibrary
} from './savedFilterContextActions'

/**
 * 曲目右键菜单里「删除 / 从 SET 移除 / 从 Mixtape 移除 / 回收站彻底删除」这一组动作。
 *
 * 与其余菜单项分开的原因：它们共同维护「乐观删除 + 播放态清理 + 滚动回顶」这一套状态，
 * 互相耦合，却和其他动作（导出、分析、传输）没有交集。
 */

export type SongDeleteActionResult = {
  action: 'songsRemoved'
  paths?: string[]
  itemIds?: string[]
}

type OptimisticRestoreItem = {
  song: ISongInfo
  index: number
}

export interface SongDeleteActionContext {
  songsAreaState: ISongsAreaPaneRuntimeState
  runtime: ReturnType<typeof useRuntimeStore>
  songsAreaHostElementRef: Ref<InstanceType<typeof OverlayScrollbarsComponent> | null>
  syncSongsAreaScrollMetrics?: () => void
  isMixtapeView: () => boolean
  isSetView: () => boolean
  isRecycleBinView: boolean
  isExternalView: boolean
  savedFilterLibrary?: LocalSavedFilterLibrary | null
  normalizePath: (path: string | undefined | null) => string
  getRowKey: (song: ISongInfo) => string
  resolveSelectedKeys: () => string[]
  resolveSelectedSongs: (keys?: string[]) => ISongInfo[]
  resolveSelectedFilePaths: (keys?: string[]) => string[]
  resolveSelectedItemIds: (keys?: string[]) => string[]
  resolveSelectedSetItemIds: (keys?: string[]) => string[]
}

const scrollSongsAreaToTop = (ctx: SongDeleteActionContext) => {
  const resetCarrierToTop = () => {
    const scrollElements = ctx.songsAreaHostElementRef.value?.osInstance()?.elements()
    const explicitViewport = scrollElements?.viewport as HTMLElement | undefined
    const explicitHost = scrollElements?.host as HTMLElement | undefined
    const info = detectSongsAreaScrollCarrier(
      explicitViewport || explicitHost || null,
      explicitHost || null
    )
    const targets = [info.carrier, info.viewport, info.content, info.host].filter(
      (element, index, list): element is HTMLElement =>
        element instanceof HTMLElement && list.indexOf(element) === index
    )
    for (const target of targets) {
      if (target.scrollTop !== 0) {
        target.scrollTop = 0
      }
    }
  }
  ctx.songsAreaState.scrollTop = 0
  resetCarrierToTop()
  ctx.syncSongsAreaScrollMetrics?.()
  void nextTick().then(() => {
    resetCarrierToTop()
    ctx.syncSongsAreaScrollMetrics?.()
  })
}

const clearPlayingStateIfTouched = (
  ctx: SongDeleteActionContext,
  normalizedPathSet: Set<string>
) => {
  const touchesCurrentPlaying =
    ctx.runtime.playingData.playingSongListUUID === ctx.songsAreaState.songListUUID &&
    normalizedPathSet.has(ctx.normalizePath(ctx.runtime.playingData.playingSong?.filePath))
  if (!touchesCurrentPlaying) return false
  try {
    emitter.emit('waveform-preview:stop', { reason: 'switch' })
  } catch {}
  ctx.runtime.playingData.playingSongListUUID = ''
  ctx.runtime.playingData.playingSongListData = []
  ctx.runtime.playingData.playingSong = null
  return true
}

const buildDelSongsPayload = (ctx: SongDeleteActionContext, paths: string[]) => {
  const songListPath = libraryUtils.findDirPathByUuid(ctx.songsAreaState.songListUUID)
  if (songListPath) {
    return { filePaths: paths, songListPath }
  }
  return paths
}

const requestDeleteSongs = async (ctx: SongDeleteActionContext, paths: string[]) =>
  await delSongsViaSend(buildDelSongsPayload(ctx, paths))

const deleteRecycleBinPaths = async (
  runtime: SongDeleteActionContext['runtime'],
  paths: string[],
  messageKey: string
): Promise<SongDeleteActionResult | null> => {
  const res = await confirm({
    title: t('common.delete'),
    confirmText: t('recycleBin.permanentlyDelete'),
    content: [t(messageKey), t('tracks.deleteHint')],
    confirmOnEnter: false,
    destructive: true
  })
  if (res !== 'confirm') return null
  if (runtime.isProgressing) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('import.waitForTask')],
      confirmShow: false
    })
    return null
  }
  runtime.isProgressing = true
  try {
    const summary = await permanentlyDelSongsViaSend(paths)
    const removed = summary.removedPaths ?? []
    applyRecycleBinRemoval(runtime, removed)
    await showDeleteSummaryIfNeeded(summary)
    return removed.length ? { action: 'songsRemoved', paths: removed } : null
  } finally {
    runtime.isProgressing = false
  }
}

/**
 * 「删除上方全部」。
 *
 * SET 只移除条目；其他视图走真实文件删除。网易云虚拟节点不会进入本菜单，
 * 因此这里不需要再区分虚拟路径。
 */
const handleDeleteAllAbove = async (
  ctx: SongDeleteActionContext,
  song: ISongInfo
): Promise<SongDeleteActionResult | null> => {
  const { songsAreaState, runtime, resolveSelectedFilePaths, getRowKey } = ctx
  const sourceSongListUUID = songsAreaState.songListUUID
  // 1. 基于当前状态和右键的歌曲，确定要删除的歌曲信息和路径 (delPaths)
  const initialSongInfoArrSnapshot = [...songsAreaState.songInfoArr]
  const songIndex = initialSongInfoArrSnapshot.findIndex(
    (item) => getRowKey(item) === getRowKey(song)
  )

  if (songIndex === -1) {
    return null
  }
  if (songIndex === 0) {
    return null // 没有曲目在当前曲目之上
  }

  const songsToRemoveInfoBasedOnSnapshot = initialSongInfoArrSnapshot.slice(0, songIndex)
  if (ctx.isSetView()) {
    const itemIds = songsToRemoveInfoBasedOnSnapshot
      .map((item) => item.setItemId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
    if (!itemIds.length) return null
    await window.electron.ipcRenderer.invoke('setList:remove-items', itemIds)
    const stillSameList = songsAreaState.songListUUID === sourceSongListUUID
    if (stillSameList) {
      songsAreaState.selectedSongFilePath.length = 0
    }
    if (
      runtime.playingData.playingSongListUUID === sourceSongListUUID &&
      runtime.playingData.playingSong?.setItemId &&
      itemIds.includes(runtime.playingData.playingSong.setItemId)
    ) {
      runtime.playingData.playingSongListUUID = ''
      runtime.playingData.playingSongListData = []
      runtime.playingData.playingSong = null
    }
    emitter.emit('playlistContentChanged', { uuids: [sourceSongListUUID] })
    emitter.emit('songsRemoved', {
      listUUID: sourceSongListUUID,
      itemIds
    })
    if (stillSameList) scrollSongsAreaToTop(ctx)
    return { action: 'songsRemoved', itemIds }
  }
  const delPaths = songsToRemoveInfoBasedOnSnapshot.map((s) => s.filePath)

  if (delPaths.length === 0) {
    return null
  }

  if (ctx.isRecycleBinView) {
    return await deleteRecycleBinPaths(runtime, delPaths, 'tracks.confirmDeleteAllAbove')
  }

  let removedPathsForEvent: string[]
  let affectedSavedFilterSourceUuids: string[] = []
  const removedPathSet = new Set(delPaths.map((item) => ctx.normalizePath(item)))
  const optimisticRestoreItems: OptimisticRestoreItem[] = songsToRemoveInfoBasedOnSnapshot.map(
    (item, index) => ({
      song: { ...item },
      index
    })
  )
  clearPlayingStateIfTouched(ctx, removedPathSet)
  emitter.emit('songsArea/optimistic-remove', {
    listUUID: sourceSongListUUID,
    paths: delPaths
  })
  scrollSongsAreaToTop(ctx)

  // 4. IPC 调用执行文件删除
  try {
    let deleteSummary: DeleteSummary
    if (ctx.savedFilterLibrary) {
      const groupedResult = await requestDeleteSongsBySourceGroups(songsToRemoveInfoBasedOnSnapshot)
      deleteSummary = groupedResult.summary
      affectedSavedFilterSourceUuids = groupedResult.affectedSourceUuids
    } else {
      deleteSummary = await requestDeleteSongs(ctx, delPaths)
    }
    removedPathsForEvent = deleteSummary.removedPaths || []
    const removedNormalizedSet = new Set(
      removedPathsForEvent.map((item) => ctx.normalizePath(item))
    )
    const failedRestoreItems =
      Number(deleteSummary.failed || 0) > 0
        ? optimisticRestoreItems.filter(
            (item) => !removedNormalizedSet.has(ctx.normalizePath(item.song.filePath))
          )
        : []
    if (failedRestoreItems.length > 0) {
      emitter.emit('songsArea/optimistic-restore', {
        listUUID: sourceSongListUUID,
        items: failedRestoreItems
      })
    }
    if (Number(deleteSummary.failed || 0) > 0) {
      await showDeleteSummaryIfNeeded(deleteSummary, {
        restoredFailed: failedRestoreItems.length > 0
      })
    }
  } catch {
    if (optimisticRestoreItems.length > 0) {
      emitter.emit('songsArea/optimistic-restore', {
        listUUID: sourceSongListUUID,
        items: optimisticRestoreItems
      })
    }
    await showDeleteSummaryIfNeeded(
      {
        total: delPaths.length,
        success: 0,
        failed: delPaths.length
      },
      { restoredFailed: optimisticRestoreItems.length > 0 }
    )
    return null
  }

  // 通知全局，保证其他视图也能同步（包含当前 songsArea 监听的统一删除处理）
  if (removedPathsForEvent.length > 0) {
    emitter.emit('songsRemoved', {
      listUUID: sourceSongListUUID,
      paths: removedPathsForEvent
    })
    const notifyUuids = ctx.savedFilterLibrary
      ? affectedSavedFilterSourceUuids
      : [sourceSongListUUID]
    if (notifyUuids.length > 0) {
      emitter.emit('playlistContentChanged', { uuids: notifyUuids })
    }
  }
  return { action: 'songsRemoved', paths: removedPathsForEvent }
}

const requestDeleteSongsBySourceGroups = async (
  selectedSongs: ISongInfo[]
): Promise<{ summary: DeleteSummary; affectedSourceUuids: string[] }> => {
  const groups = groupSavedFilterPathsBySongListPath(selectedSongs)
  const merged: DeleteSummary = {
    total: 0,
    success: 0,
    failed: 0,
    removedPaths: []
  }
  const affectedSourceUuids = new Set<string>()
  for (const group of groups) {
    if (!group.filePaths.length) continue
    const payload = group.songListPath
      ? { filePaths: group.filePaths, songListPath: group.songListPath }
      : group.filePaths
    const part = await delSongsViaSend(payload)
    merged.total = (merged.total || 0) + Number(part.total || 0)
    merged.success = (merged.success || 0) + Number(part.success || 0)
    merged.failed = (merged.failed || 0) + Number(part.failed || 0)
    if (Array.isArray(part.removedPaths) && part.removedPaths.length > 0) {
      merged.removedPaths!.push(...part.removedPaths)
      for (const uuid of group.sourceUuids) affectedSourceUuids.add(uuid)
    }
  }
  return { summary: merged, affectedSourceUuids: [...affectedSourceUuids] }
}

/** 「删除曲目 / 从 SET 移除 / 回收站彻底删除」：当前选中的行 */
const handleDeleteSelected = async (
  ctx: SongDeleteActionContext
): Promise<SongDeleteActionResult | null> => {
  const { songsAreaState, runtime, resolveSelectedFilePaths } = ctx
  const sourceSongListUUID = songsAreaState.songListUUID
  const currentSelectedKeys = [...ctx.resolveSelectedKeys()]

  if (!currentSelectedKeys.length) return null

  if (ctx.isMixtapeView()) {
    if (ctx.savedFilterLibrary === 'MixtapeLibrary') {
      const selectedSongs = ctx.resolveSelectedSongs(currentSelectedKeys)
      const groups = groupSavedFilterSongsBySourceUuid(selectedSongs)
        .map(({ sourceUuid, songs }) => ({
          sourceUuid,
          itemIds: songs
            .map((song) => song.mixtapeItemId)
            .filter((id): id is string => typeof id === 'string' && id.length > 0)
        }))
        .filter((group) => group.itemIds.length > 0)
      if (!groups.length) return null
      const removedGroups: Array<{ sourceUuid: string; itemIds: string[] }> = []
      const removedIds: string[] = []
      const affectedUuids: string[] = []
      try {
        for (const group of groups) {
          await window.electron.ipcRenderer.invoke('mixtape:remove', {
            playlistId: group.sourceUuid,
            itemIds: [...group.itemIds]
          })
          removedGroups.push(group)
          removedIds.push(...group.itemIds)
          affectedUuids.push(group.sourceUuid)
        }
      } finally {
        if (removedIds.length > 0) {
          if (songsAreaState.songListUUID === sourceSongListUUID) {
            songsAreaState.selectedSongFilePath.length = 0
          }
          if (
            runtime.playingData.playingSongListUUID === sourceSongListUUID &&
            runtime.playingData.playingSong?.mixtapeItemId &&
            removedIds.includes(runtime.playingData.playingSong.mixtapeItemId)
          ) {
            runtime.playingData.playingSongListUUID = ''
            runtime.playingData.playingSongListData = []
            runtime.playingData.playingSong = null
          }
          emitter.emit('playlistContentChanged', { uuids: affectedUuids })
          emitter.emit('songsRemoved', {
            listUUID: sourceSongListUUID,
            itemIds: [...removedIds]
          })
          for (const group of removedGroups) {
            emitter.emit('songsRemoved', {
              listUUID: group.sourceUuid,
              itemIds: [...group.itemIds]
            })
          }
        }
      }
      return { action: 'songsRemoved', itemIds: [...removedIds] }
    }
    const itemIds = ctx.resolveSelectedItemIds(currentSelectedKeys)
    if (!itemIds.length) return null
    await window.electron.ipcRenderer.invoke('mixtape:remove', {
      playlistId: sourceSongListUUID,
      itemIds: [...itemIds]
    })
    if (songsAreaState.songListUUID === sourceSongListUUID) {
      songsAreaState.selectedSongFilePath.length = 0
    }
    if (
      runtime.playingData.playingSongListUUID === sourceSongListUUID &&
      runtime.playingData.playingSong?.mixtapeItemId &&
      itemIds.includes(runtime.playingData.playingSong.mixtapeItemId)
    ) {
      runtime.playingData.playingSongListUUID = ''
      runtime.playingData.playingSongListData = []
      runtime.playingData.playingSong = null
    }
    emitter.emit('playlistContentChanged', { uuids: [sourceSongListUUID] })
    emitter.emit('songsRemoved', {
      listUUID: sourceSongListUUID,
      itemIds: [...itemIds]
    })
    return { action: 'songsRemoved', itemIds: [...itemIds] }
  }
  if (ctx.isSetView()) {
    const selectedSongs =
      ctx.savedFilterLibrary === 'SetLibrary' ? ctx.resolveSelectedSongs(currentSelectedKeys) : []
    const itemIds = ctx.resolveSelectedSetItemIds(currentSelectedKeys)
    if (!itemIds.length) return null
    await window.electron.ipcRenderer.invoke('setList:remove-items', itemIds)
    if (songsAreaState.songListUUID === sourceSongListUUID) {
      songsAreaState.selectedSongFilePath.length = 0
    }
    if (
      runtime.playingData.playingSongListUUID === sourceSongListUUID &&
      runtime.playingData.playingSong?.setItemId &&
      itemIds.includes(runtime.playingData.playingSong.setItemId)
    ) {
      runtime.playingData.playingSongListUUID = ''
      runtime.playingData.playingSongListData = []
      runtime.playingData.playingSong = null
    }
    if (ctx.savedFilterLibrary === 'SetLibrary') {
      const groups = groupSavedFilterSongsBySourceUuid(selectedSongs)
      const affectedUuids = collectSavedFilterSourceUuids(selectedSongs)
      if (affectedUuids.length) {
        emitter.emit('playlistContentChanged', { uuids: affectedUuids })
        emitter.emit('setList/itemsChanged', { uuids: affectedUuids })
      }
      emitter.emit('songsRemoved', {
        listUUID: sourceSongListUUID,
        itemIds: [...itemIds]
      })
      for (const group of groups) {
        const groupItemIds = group.songs
          .map((song) => song.setItemId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
        if (groupItemIds.length) {
          emitter.emit('songsRemoved', {
            listUUID: group.sourceUuid,
            itemIds: groupItemIds
          })
        }
      }
      return { action: 'songsRemoved', itemIds: [...itemIds] }
    }
    emitter.emit('playlistContentChanged', { uuids: [sourceSongListUUID] })
    emitter.emit('songsRemoved', {
      listUUID: sourceSongListUUID,
      itemIds: [...itemIds]
    })
    return { action: 'songsRemoved', itemIds: [...itemIds] }
  }

  const selectedSongsForSavedFilter = ctx.savedFilterLibrary
    ? ctx.resolveSelectedSongs(currentSelectedKeys)
    : []
  const resolvedSelectedPaths = resolveSelectedFilePaths(currentSelectedKeys)
  if (resolvedSelectedPaths.length === 0) return null
  if (ctx.isRecycleBinView) {
    return await deleteRecycleBinPaths(
      runtime,
      resolvedSelectedPaths,
      'tracks.confirmDeleteSelected'
    )
  }

  const selectedSnapshot = [...songsAreaState.songInfoArr]
  let removedPathsForEvent: string[]
  let affectedSavedFilterSourceUuids: string[] = []
  const selectedPathSet = new Set(resolvedSelectedPaths.map((item) => ctx.normalizePath(item)))
  const optimisticRestoreItems: OptimisticRestoreItem[] = selectedSnapshot
    .map((item, index) => ({ song: { ...item }, index }))
    .filter((item) => selectedPathSet.has(ctx.normalizePath(item.song.filePath)))

  clearPlayingStateIfTouched(ctx, selectedPathSet)
  emitter.emit('songsArea/optimistic-remove', {
    listUUID: sourceSongListUUID,
    paths: resolvedSelectedPaths
  })

  try {
    let deleteSummary: DeleteSummary
    if (ctx.savedFilterLibrary && selectedSongsForSavedFilter.length > 0) {
      const groupedResult = await requestDeleteSongsBySourceGroups(selectedSongsForSavedFilter)
      deleteSummary = groupedResult.summary
      affectedSavedFilterSourceUuids = groupedResult.affectedSourceUuids
    } else {
      deleteSummary = await requestDeleteSongs(ctx, resolvedSelectedPaths)
    }
    removedPathsForEvent = deleteSummary.removedPaths || []
    const removedNormalizedSet = new Set(
      removedPathsForEvent.map((item) => ctx.normalizePath(item))
    )
    const failedRestoreItems =
      Number(deleteSummary.failed || 0) > 0
        ? optimisticRestoreItems.filter(
            (item) => !removedNormalizedSet.has(ctx.normalizePath(item.song.filePath))
          )
        : []
    if (failedRestoreItems.length > 0) {
      emitter.emit('songsArea/optimistic-restore', {
        listUUID: sourceSongListUUID,
        items: failedRestoreItems
      })
    }
    if (Number(deleteSummary.failed || 0) > 0) {
      await showDeleteSummaryIfNeeded(deleteSummary, {
        restoredFailed: failedRestoreItems.length > 0
      })
    }
  } catch {
    if (optimisticRestoreItems.length > 0) {
      emitter.emit('songsArea/optimistic-restore', {
        listUUID: sourceSongListUUID,
        items: optimisticRestoreItems
      })
    }
    await showDeleteSummaryIfNeeded(
      {
        total: resolvedSelectedPaths.length,
        success: 0,
        failed: resolvedSelectedPaths.length
      },
      { restoredFailed: optimisticRestoreItems.length > 0 }
    )
    return null
  }

  if (songsAreaState.songListUUID === sourceSongListUUID) {
    songsAreaState.selectedSongFilePath.length = 0
  }
  if (removedPathsForEvent.length > 0) {
    emitter.emit('songsRemoved', {
      listUUID: sourceSongListUUID,
      paths: removedPathsForEvent
    })
    const notifyUuids = ctx.savedFilterLibrary
      ? affectedSavedFilterSourceUuids
      : sourceSongListUUID
        ? [sourceSongListUUID]
        : []
    if (notifyUuids.length > 0) {
      emitter.emit('playlistContentChanged', { uuids: notifyUuids })
    }
  }
  return { action: 'songsRemoved', paths: removedPathsForEvent }
}

export const SONG_DELETE_MENU_NAMES = new Set([
  'tracks.removeFromAudition',
  'tracks.removeAboveFromAudition',
  'tracks.recycleOriginal',
  'tracks.deleteAllAbove',
  'tracks.deleteTracks',
  'library.removeFromSet',
  'recycleBin.permanentlyDeleteTracks'
])

export async function handleSongDeleteMenuAction(
  menuName: string,
  song: ISongInfo,
  ctx: SongDeleteActionContext
): Promise<SongDeleteActionResult | null> {
  if (ctx.isExternalView) {
    const listUUID = ctx.songsAreaState.songListUUID
    const rows = ctx.songsAreaState.songInfoArr
    const paths =
      menuName === 'tracks.removeAboveFromAudition'
        ? rows
            .slice(
              0,
              Math.max(
                0,
                rows.findIndex((item) => ctx.getRowKey(item) === ctx.getRowKey(song))
              )
            )
            .map((item) => item.filePath)
        : ctx.resolveSelectedFilePaths()
    if (!paths.length) return null
    if (menuName === 'tracks.recycleOriginal') {
      const answer = await confirm({
        title: t('tracks.recycleOriginal'),
        content: [t('tracks.recycleOriginalConfirm', { count: paths.length }), ...paths],
        confirmText: t('tracks.recycleOriginal'),
        confirmOnEnter: false,
        destructive: true
      })
      if (answer !== 'confirm') return null
      const summary = await delSongsViaSend({ filePaths: paths, sourceType: 'external' })
      const removed = summary.removedPaths || []
      removeExternalPlaylistSongs(removed)
      if (removed.length) {
        emitter.emit('songsRemoved', { listUUID, paths: removed })
        emitter.emit('playlistContentChanged', { uuids: [RECYCLE_BIN_UUID] })
      }
      await showDeleteSummaryIfNeeded(summary)
    } else {
      removeExternalPlaylistSongs(paths)
    }
    return null
  }
  if (menuName === 'tracks.deleteAllAbove') {
    return await handleDeleteAllAbove(ctx, song)
  }
  return await handleDeleteSelected(ctx)
}
