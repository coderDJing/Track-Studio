import { isQqPlaylistUuid, isQqVirtualTrackPath, qqPlaylistUuid } from '@shared/qqMusic'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { ISongInfo } from 'src/types/globals'

// An unliked song can finish playing. Its former position lies between two surviving rows.
const removedPlayingPositions = new WeakMap<readonly ISongInfo[], { mid: string; index: number }>()

export function removedQqPlayingPosition(queue: readonly ISongInfo[], song: ISongInfo | null) {
  const gap = removedPlayingPositions.get(queue)
  return gap && gap.mid === song?.qqMusicOrigin?.mid ? gap.index : undefined
}

export function clearQqAccountPlaybackQueues() {
  const runtime = useRuntimeStore()
  const accountList = (uuid: string) =>
    isQqPlaylistUuid(uuid) && uuid !== qqPlaylistUuid('downloaded')
  const decks = runtime.horizontalBrowseDecks
  for (const deck of ['top', 'bottom'] as const) {
    if (accountList(decks[`${deck}SongListUUID`])) {
      decks[`${deck}SongListUUID`] = ''
      decks[`${deck}SongListData`] = []
    }
  }
  const data = runtime.playingData
  const usesAccountQueue = accountList(data.playingSongListUUID)
  const song = data.playingSong
  if (
    song?.qqMusicOrigin &&
    (usesAccountQueue || (!data.playingSongListUUID && isQqVirtualTrackPath(song.filePath)))
  )
    data.playingSong = null
  if (usesAccountQueue) {
    data.playingSongListData = []
    data.playingSongListUUID = ''
  }
}

export function removeFromQqPlaybackQueues(id: string, mids?: readonly string[]) {
  const runtime = useRuntimeStore()
  const uuid = qqPlaylistUuid(id)
  const removed = mids && new Set(mids)
  const keep = (song: ISongInfo) => removed && !removed.has(song.qqMusicOrigin?.mid || '')
  const prune = (rows: ISongInfo[]) => {
    const next = rows.filter(keep)
    return next.length === rows.length ? rows : next
  }
  const decks = runtime.horizontalBrowseDecks
  for (const deck of ['top', 'bottom'] as const) {
    if (decks[`${deck}SongListUUID`] !== uuid) continue
    const key = `${deck}SongListData` as const
    const next = prune(decks[key])
    if (decks[key] !== next) decks[key] = next
    if (!removed) decks[`${deck}SongListUUID`] = ''
  }

  const data = runtime.playingData
  if (data.playingSongListUUID !== uuid) return
  const rows = data.playingSongListData
  const next = prune(rows)
  if (!removed) data.playingSongListUUID = ''
  if (next === rows) return
  const current = data.playingSong
  const mid = current?.qqMusicOrigin?.mid
  const previousGap = removedQqPlayingPosition(rows, current)
  data.playingSongListData = next
  if (!mid || !removed || (!removed.has(mid) && previousGap === undefined)) return
  const position = previousGap ?? rows.findIndex((row) => row.qqMusicOrigin?.mid === mid)
  if (position < 0) return
  const index = rows.slice(0, position).filter(keep).length
  if (id === 'downloaded') {
    data.playingSong = next[Math.min(index, next.length - 1)] ?? null
  } else {
    removedPlayingPositions.set(data.playingSongListData, { mid, index })
  }
}
