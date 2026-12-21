import type { ISongInfo } from 'src/types/globals'
import { SONG_CART_DRAG_MIME } from '@shared/songCart'
import { ICLOUD_DRAG_MIME, parseIcloudDragPayload } from '@shared/icloudLibrary'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { RendererFilePathMap, sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { icloudListPresentation } from '@renderer/utils/icloudListPresentation'
import { qqDeckDrag, qqDragMime } from '@renderer/utils/qqMusic'
import { isSongCartDrag } from './songCartDragOut'
import { buildSongCartDraft, type SongCartDraft } from './songCartOrigin'

const isExternalFileOnlyDrag = (event: DragEvent) => {
  const types = event.dataTransfer?.types
  if (!types) return false
  return (
    types.includes('Files') &&
    !types.includes('application/x-song-drag') &&
    !types.includes(ICLOUD_DRAG_MIME) &&
    !types.includes(qqDragMime) &&
    !types.includes(SONG_CART_DRAG_MIME)
  )
}

/** 当前拖拽是否可以放进购物车（包括车内排序，拒绝系统文件和 Ctrl 外拖）。 */
export const canDropIntoSongCart = (event: DragEvent): boolean => {
  const runtime = useRuntimeStore()
  if (runtime.dragItemData || runtime.dragTableHeader) return false
  if (runtime.songDragMode === 'external') return false
  if (isExternalFileOnlyDrag(event)) return false
  if (isSongCartDrag()) return true
  const types = event.dataTransfer?.types
  if (
    types?.includes('application/x-song-drag') ||
    types?.includes(ICLOUD_DRAG_MIME) ||
    types?.includes(qqDragMime) ||
    types?.includes(SONG_CART_DRAG_MIME)
  ) {
    return true
  }
  return runtime.songDragActive && runtime.draggingSongFilePaths.length > 0
}

const collectCandidateSongs = (sourceListUuid: string): ISongInfo[] => {
  const runtime = useRuntimeStore()
  const lists: ISongInfo[][] = []
  for (const pane of ['single', 'left', 'right'] as const) {
    const state = runtime.songsAreaPanels.panes[pane]
    if (state.songListUUID === sourceListUuid && state.songInfoArr.length) {
      lists.push(state.songInfoArr)
    }
  }
  if (
    runtime.playingData.playingSongListUUID === sourceListUuid &&
    runtime.playingData.playingSongListData.length
  ) {
    lists.push(runtime.playingData.playingSongListData)
  }
  if (
    runtime.horizontalBrowseDecks.topSongListUUID === sourceListUuid &&
    runtime.horizontalBrowseDecks.topSongListData.length
  ) {
    lists.push(runtime.horizontalBrowseDecks.topSongListData)
  }
  if (
    runtime.horizontalBrowseDecks.bottomSongListUUID === sourceListUuid &&
    runtime.horizontalBrowseDecks.bottomSongListData.length
  ) {
    lists.push(runtime.horizontalBrowseDecks.bottomSongListData)
  }
  for (const pane of ['single', 'left', 'right'] as const) {
    const state = runtime.songsAreaPanels.panes[pane]
    if (state.songListUUID !== sourceListUuid && state.songInfoArr.length) {
      lists.push(state.songInfoArr)
    }
  }
  const singleSongs = [
    runtime.draggingPrimarySong,
    runtime.playingData.playingSong,
    runtime.horizontalBrowseDecks.topSong,
    runtime.horizontalBrowseDecks.bottomSong
  ].filter((song): song is ISongInfo => Boolean(song?.filePath))
  if (singleSongs.length) lists.push(singleSongs)
  return lists.flat()
}

const buildFallbackSong = (filePath: string): ISongInfo => {
  const baseName = filePath.split(/[/\\]/).pop() || filePath
  const parts = baseName.split('.')
  const ext = parts.length > 1 ? parts.pop() || '' : ''
  return {
    filePath,
    fileName: baseName,
    fileFormat: ext ? ext.toUpperCase() : '',
    cover: null,
    title: parts.join('.') || baseName,
    artist: undefined,
    album: undefined,
    duration: '',
    genre: undefined,
    label: undefined,
    bitrate: undefined,
    container: undefined
  }
}

const extractIcloudDrafts = (event: DragEvent): SongCartDraft[] => {
  const raw = event.dataTransfer?.getData(ICLOUD_DRAG_MIME) || ''
  const payload = parseIcloudDragPayload(raw)
  if (!payload) return []
  const songs = icloudListPresentation.value?.songs || []
  const byRelative = new Map(
    songs
      .filter((song) => song.icloudOrigin?.relativePath)
      .map((song) => [song.icloudOrigin!.relativePath, song] as const)
  )
  const drafts: SongCartDraft[] = []
  for (const relativePath of payload.paths) {
    const matched = byRelative.get(relativePath)
    const fileName = relativePath.split('/').pop() || relativePath
    const song: ISongInfo = matched
      ? { ...matched }
      : {
          ...buildFallbackSong(fileName),
          filePath: `icloud://${payload.rootToken}/${relativePath}`,
          icloudOrigin: {
            relativePath,
            rootToken: payload.rootToken,
            key: `icloud://${payload.rootToken}/${relativePath}`
          }
        }
    const draft = buildSongCartDraft(song, 'icloud-music')
    if (draft) drafts.push(draft)
  }
  return drafts
}

const extractQqDrafts = (event: DragEvent): SongCartDraft[] => {
  const raw = event.dataTransfer?.getData(qqDragMime) || ''
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as { playlistId?: unknown; mids?: unknown }
    const playlistId = typeof parsed.playlistId === 'string' ? parsed.playlistId : ''
    const mids = Array.isArray(parsed.mids)
      ? parsed.mids.filter((mid): mid is string => typeof mid === 'string' && mid.length > 0)
      : []
    if (!playlistId || !mids.length) return []
    const deckDrag = qqDeckDrag.value
    const sourceUuid = deckDrag?.sourceSongListUUID || `qq-music:${playlistId}`
    const pool = deckDrag?.sourceSongListData || []
    const byMid = new Map(
      pool
        .filter((song) => song.qqMusicOrigin?.mid)
        .map((song) => [song.qqMusicOrigin!.mid, song] as const)
    )
    if (deckDrag?.song?.qqMusicOrigin?.mid && !byMid.has(deckDrag.song.qqMusicOrigin.mid)) {
      byMid.set(deckDrag.song.qqMusicOrigin.mid, deckDrag.song)
    }
    const drafts: SongCartDraft[] = []
    for (const mid of mids) {
      const song = byMid.get(mid)
      if (!song) continue
      const draft = buildSongCartDraft(song, sourceUuid, { qqPlaylistId: playlistId })
      if (draft) drafts.push(draft)
    }
    return drafts
  } catch {
    return []
  }
}

/** 从拖入事件里还原出要放进购物车的条目草稿。 */
export const extractSongCartDraftsFromDrop = (event: DragEvent): SongCartDraft[] => {
  const runtime = useRuntimeStore()
  if (runtime.songDragMode === 'external') return []
  const types = event.dataTransfer?.types
  if (types?.includes(ICLOUD_DRAG_MIME)) return extractIcloudDrafts(event)
  if (types?.includes(qqDragMime)) return extractQqDrafts(event)

  // DJ 曲库拖拽（Rekordbox / USB / Engine / Serato / Traktor）
  if (runtime.externalLibraryDrag?.selected?.length) {
    const sourceUuid = runtime.dragSourceSongListUUID
    return runtime.externalLibraryDrag.selected
      .map((song) => buildSongCartDraft(song, sourceUuid))
      .filter((draft): draft is SongCartDraft => draft !== null)
  }

  let sourceUuid = runtime.dragSourceSongListUUID
  let paths = [...runtime.draggingSongFilePaths]
  let mixtapeIds = [...runtime.dragSourceMixtapeItemIds]
  const raw = event.dataTransfer?.getData('application/x-song-drag')
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as {
        paths?: unknown
        sourceSongListUUID?: unknown
        sourceMixtapeItemIds?: unknown
      }
      if (!sourceUuid && typeof parsed.sourceSongListUUID === 'string') {
        sourceUuid = parsed.sourceSongListUUID
      }
      if (!paths.length && Array.isArray(parsed.paths)) {
        paths = parsed.paths.filter((p): p is string => typeof p === 'string' && p.length > 0)
      }
      if (!mixtapeIds.length && Array.isArray(parsed.sourceMixtapeItemIds)) {
        mixtapeIds = parsed.sourceMixtapeItemIds.filter(
          (id): id is string => typeof id === 'string' && id.length > 0
        )
      }
    } catch {}
  }

  if (runtime.draggingPrimarySong?.setItemId && runtime.draggingSetSongs?.length) {
    return runtime.draggingSetSongs
      .map((song) => buildSongCartDraft(song, sourceUuid))
      .filter((draft): draft is SongCartDraft => draft !== null)
  }
  const candidates = collectCandidateSongs(sourceUuid)
  const byMixtapeId = new Map(
    candidates
      .filter((song) => typeof song.mixtapeItemId === 'string' && song.mixtapeItemId)
      .map((song) => [song.mixtapeItemId as string, song] as const)
  )
  const byPath = new RendererFilePathMap<ISongInfo>()
  for (const song of candidates) {
    if (song.filePath && !byPath.has(song.filePath)) byPath.set(song.filePath, song)
  }

  const resolvedSongs: ISongInfo[] = []
  if (mixtapeIds.length) {
    for (const id of mixtapeIds) {
      const matched = byMixtapeId.get(id)
      if (matched) resolvedSongs.push(matched)
    }
  }
  if (!resolvedSongs.length) {
    for (const filePath of paths) {
      const primary = runtime.draggingPrimarySong
      const matched =
        primary && sameRendererFilePath(primary.filePath, filePath) ? primary : byPath.get(filePath)
      resolvedSongs.push(matched || buildFallbackSong(filePath))
    }
  }
  return resolvedSongs
    .map((song) => buildSongCartDraft(song, sourceUuid))
    .filter((draft): draft is SongCartDraft => draft !== null)
}
