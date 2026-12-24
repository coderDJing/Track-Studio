import type { ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import type { ISongInfo } from '../../../../../../types/globals'
import { showDeleteSummaryIfNeeded } from './songItemContextMenuSummaries'

const pending = new Map<string, Set<string>>()

// 保留原始行和播放队列，提交前的搜索、排序和后台刷新也跳过正在移除的条目。
export function visibleSetItems(uuid: string, songs: ISongInfo[]) {
  const hidden = pending.get(uuid)
  return hidden ? songs.filter((song) => !hidden.has(song.setItemId || '')) : songs
}

export async function removeSelectedSetItems(
  state: ISongsAreaPaneRuntimeState,
  runtime: ReturnType<typeof useRuntimeStore>,
  ids: string[],
  savedFilter = false
) {
  const uuid = state.songListUUID
  const hidden = pending.get(uuid) ?? new Set<string>()
  const requested = new Set(ids.filter((id) => id && !hidden.has(id)))
  if (!requested.size) return []
  const itemIds = [...requested]
  const selected = state.selectedSongFilePath.filter((key) => requested.has(key))
  for (const id of itemIds) hidden.add(id)
  pending.set(uuid, hidden)
  state.songInfoArr = visibleSetItems(uuid, state.songInfoArr)
  state.selectedSongFilePath = state.selectedSongFilePath.filter((key) => !requested.has(key))

  let committed = false
  try {
    const count = await window.electron.ipcRenderer.invoke('setList:remove-items', itemIds)
    committed = Number(count) > 0
  } catch (error) {
    console.error('[setList] remove-items failed', error)
  } finally {
    for (const id of itemIds) hidden.delete(id)
    if (!hidden.size) pending.delete(uuid)
  }
  if (!committed) {
    emitter.emit('songsArea/set-removal-rollback', uuid)
    if (state.songListUUID === uuid && !state.selectedSongFilePath.length && selected.length) {
      const visible = new Set(state.songInfoArr.map((song) => song.setItemId))
      state.selectedSongFilePath = selected.filter((id) => visible.has(id))
    }
    await showDeleteSummaryIfNeeded({ total: itemIds.length, failed: itemIds.length })
    return []
  }
  const playing = runtime.playingData
  if (playing.playingSongListUUID === uuid && requested.has(playing.playingSong?.setItemId || '')) {
    playing.playingSongListUUID = ''
    playing.playingSongListData = []
    playing.playingSong = null
  }
  if (!savedFilter) emitter.emit('playlistContentChanged', { uuids: [uuid] })
  emitter.emit('songsRemoved', { listUUID: uuid, itemIds })
  return itemIds
}
