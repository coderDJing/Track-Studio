import type { ISongInfo } from 'src/types/globals'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { isSavedSongFilterUuid, useSavedSongFiltersStore } from '@renderer/stores/savedSongFilters'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'
import {
  resolveLocalSavedFilterLibrary,
  type LocalSavedFilterLibrary
} from '@renderer/pages/modules/songsArea/composables/savedFilterContextActions'

export const resolvePlaybackEffectiveSourceUuid = (
  listUuid: string | null | undefined,
  song?: Pick<ISongInfo, 'savedFilterSourceUuid'> | null
): string => {
  const normalizedListUuid = String(listUuid || '').trim()
  if (isSavedSongFilterUuid(normalizedListUuid)) {
    const sourceUuid = String(song?.savedFilterSourceUuid || '').trim()
    if (sourceUuid) return sourceUuid
  }
  return normalizedListUuid
}

export const resolvePlaybackSavedFilterLibrary = (
  runtime: ReturnType<typeof useRuntimeStore>,
  listUuid: string | null | undefined,
  song?: Pick<ISongInfo, 'setItemId' | 'mixtapeItemId' | 'savedFilterSourceUuid'> | null
): LocalSavedFilterLibrary | null => {
  const normalizedListUuid = String(listUuid || '').trim()
  if (!isSavedSongFilterUuid(normalizedListUuid)) return null
  const fromStore = resolveLocalSavedFilterLibrary(
    useSavedSongFiltersStore().get(runtime.libraryTree.uuid, normalizedListUuid)?.sourceLibrary
  )
  if (fromStore) return fromStore
  if (song?.setItemId) return 'SetLibrary'
  if (song?.mixtapeItemId) return 'MixtapeLibrary'
  const sourceUuid = String(song?.savedFilterSourceUuid || '').trim()
  if (!sourceUuid) return null
  const dirPath = String(libraryUtils.findDirPathByUuid(sourceUuid) || '').replace(/\\/g, '/')
  if (dirPath === 'library/FilterLibrary' || dirPath.startsWith('library/FilterLibrary/')) {
    return 'FilterLibrary'
  }
  if (dirPath === 'library/CuratedLibrary' || dirPath.startsWith('library/CuratedLibrary/')) {
    return 'CuratedLibrary'
  }
  const nodeType = libraryUtils.getLibraryTreeByUUID(sourceUuid)?.type
  if (nodeType === 'setList') return 'SetLibrary'
  if (nodeType === 'mixtapeList') return 'MixtapeLibrary'
  return null
}

export const resolvePlaybackSourceLibraryName = (
  runtime: ReturnType<typeof useRuntimeStore>,
  listUuid: string | null | undefined,
  song?: Pick<ISongInfo, 'setItemId' | 'mixtapeItemId' | 'savedFilterSourceUuid'> | null
): 'FilterLibrary' | 'CuratedLibrary' | 'SetLibrary' | '' => {
  const effectiveUuid = resolvePlaybackEffectiveSourceUuid(listUuid, song)
  if (effectiveUuid) {
    const dirPath = String(libraryUtils.findDirPathByUuid(effectiveUuid) || '').replace(/\\/g, '/')
    if (dirPath === 'library/FilterLibrary' || dirPath.startsWith('library/FilterLibrary/')) {
      return 'FilterLibrary'
    }
    if (dirPath === 'library/CuratedLibrary' || dirPath.startsWith('library/CuratedLibrary/')) {
      return 'CuratedLibrary'
    }
    if (dirPath === 'library/SetLibrary' || dirPath.startsWith('library/SetLibrary/')) {
      return 'SetLibrary'
    }
  }
  const savedFilterLibrary = resolvePlaybackSavedFilterLibrary(runtime, listUuid, song)
  if (
    savedFilterLibrary === 'FilterLibrary' ||
    savedFilterLibrary === 'CuratedLibrary' ||
    savedFilterLibrary === 'SetLibrary'
  ) {
    return savedFilterLibrary
  }
  return ''
}

export const resolvePlaybackChangedPlaylistUuids = (
  listUuid: string | null | undefined,
  song?: Pick<ISongInfo, 'savedFilterSourceUuid'> | null,
  extraUuids: readonly (string | null | undefined)[] = []
): string[] => {
  const result = new Set<string>()
  for (const extra of extraUuids) {
    const normalized = String(extra || '').trim()
    if (normalized) result.add(normalized)
  }
  const normalizedListUuid = String(listUuid || '').trim()
  if (isSavedSongFilterUuid(normalizedListUuid)) {
    const sourceUuid = String(song?.savedFilterSourceUuid || '').trim()
    if (sourceUuid) result.add(sourceUuid)
  } else if (normalizedListUuid) {
    result.add(normalizedListUuid)
  }
  return [...result]
}

export const removePlayingSavedFilterVirtualItem = async (
  runtime: ReturnType<typeof useRuntimeStore>,
  listUuid: string,
  song: ISongInfo,
  options?: { beforeEmit?: (itemId: string) => void }
): Promise<{ handled: boolean; itemId?: string }> => {
  const savedLibrary = resolvePlaybackSavedFilterLibrary(runtime, listUuid, song)
  if (savedLibrary !== 'SetLibrary' && savedLibrary !== 'MixtapeLibrary') {
    return { handled: false }
  }
  const sourceUuid = String(song.savedFilterSourceUuid || '').trim()
  if (savedLibrary === 'SetLibrary') {
    const itemId = String(song.setItemId || '').trim()
    if (!itemId) return { handled: true }
    await window.electron.ipcRenderer.invoke('setList:remove-items', [itemId])
    options?.beforeEmit?.(itemId)
    emitter.emit('songsRemoved', { listUUID: listUuid, itemIds: [itemId] })
    if (sourceUuid) {
      emitter.emit('songsRemoved', { listUUID: sourceUuid, itemIds: [itemId] })
      emitter.emit('playlistContentChanged', { uuids: [sourceUuid] })
      emitter.emit('setList/itemsChanged', { uuids: [sourceUuid] })
    }
    return { handled: true, itemId }
  }
  const itemId = String(song.mixtapeItemId || '').trim()
  if (!itemId || !sourceUuid) return { handled: true }
  await window.electron.ipcRenderer.invoke('mixtape:remove', {
    playlistId: sourceUuid,
    itemIds: [itemId]
  })
  options?.beforeEmit?.(itemId)
  emitter.emit('songsRemoved', { listUUID: listUuid, itemIds: [itemId] })
  emitter.emit('songsRemoved', { listUUID: sourceUuid, itemIds: [itemId] })
  emitter.emit('playlistContentChanged', { uuids: [sourceUuid] })
  return { handled: true, itemId }
}

export const syncRemovedPlaybackSourcePaths = (
  runtime: ReturnType<typeof useRuntimeStore>,
  removedPaths: string[],
  sourceListUuid: string,
  song?: Pick<ISongInfo, 'savedFilterSourceUuid'> | null
) => {
  const caseInsensitive = isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
  const normalize = (filePath?: string | null) =>
    normalizeFilePathForComparison(filePath, caseInsensitive)
  const normalizedRemovedPaths = new Set(
    removedPaths.map((item) => normalize(item)).filter(Boolean)
  )
  if (normalizedRemovedPaths.size === 0) return

  if (!sourceListUuid || runtime.playingData.playingSongListUUID === sourceListUuid) {
    runtime.playingData.playingSongListData = runtime.playingData.playingSongListData.filter(
      (item) => !normalizedRemovedPaths.has(normalize(item.filePath))
    )
    if (
      runtime.playingData.playingSong &&
      normalizedRemovedPaths.has(normalize(runtime.playingData.playingSong.filePath))
    ) {
      runtime.playingData.playingSong = null
    }
  }

  if (!sourceListUuid) return
  try {
    emitter.emit('songsRemoved', {
      listUUID: sourceListUuid,
      paths: removedPaths
    })
    const changedUuids = resolvePlaybackChangedPlaylistUuids(sourceListUuid, song)
    if (changedUuids.length > 0) {
      emitter.emit('playlistContentChanged', { uuids: changedUuids })
    }
  } catch {}
}

export const syncRemovedPlaybackSourceItemIds = (
  runtime: ReturnType<typeof useRuntimeStore>,
  removedItemIds: string[],
  sourceListUuid: string,
  song?: Pick<ISongInfo, 'savedFilterSourceUuid'> | null
) => {
  const idSet = new Set(removedItemIds.filter(Boolean))
  if (idSet.size === 0) return

  if (!sourceListUuid || runtime.playingData.playingSongListUUID === sourceListUuid) {
    runtime.playingData.playingSongListData = runtime.playingData.playingSongListData.filter(
      (item) => !idSet.has(item.setItemId || item.mixtapeItemId || '')
    )
    if (
      runtime.playingData.playingSong &&
      idSet.has(
        runtime.playingData.playingSong.setItemId ||
          runtime.playingData.playingSong.mixtapeItemId ||
          ''
      )
    ) {
      runtime.playingData.playingSong = null
    }
  }

  if (!sourceListUuid) return
  try {
    emitter.emit('songsRemoved', {
      listUUID: sourceListUuid,
      itemIds: removedItemIds
    })
    const sourceUuid = isSavedSongFilterUuid(sourceListUuid)
      ? String(song?.savedFilterSourceUuid || '').trim()
      : ''
    if (sourceUuid && sourceUuid !== sourceListUuid) {
      emitter.emit('songsRemoved', {
        listUUID: sourceUuid,
        itemIds: removedItemIds
      })
      emitter.emit('setList/itemsChanged', { uuids: [sourceUuid] })
    }
    const changedUuids = resolvePlaybackChangedPlaylistUuids(sourceListUuid, song)
    if (changedUuids.length > 0) {
      emitter.emit('playlistContentChanged', { uuids: changedUuids })
    }
  } catch {}
}
