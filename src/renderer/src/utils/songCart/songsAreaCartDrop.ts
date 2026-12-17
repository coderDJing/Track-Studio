import type { ISongInfo } from 'src/types/globals'
import { resolveSongCartLocalPath, type SongCartItem } from '@shared/songCart'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { isSavedSongFilterUuid } from '@renderer/stores/savedSongFilters'
import type { ISongsAreaPaneRuntimeState } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import { rendererFilePathKey, sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { buildListTransferTarget } from './plainSongDragEvaluation'
import {
  performSongCartDrop,
  readSongCartPaneInsert,
  reportSongCartTarget,
  waitForRowKeys
} from './songCartDragOut'
import { handleRecycleBinDragOver, handleRecycleBinDrop } from './recycleBinIconDrop'
import type { SongTransferPresence, SongTransferTarget } from './songTransferRules'

export type SongsAreaCartContext = {
  songsAreaState: ISongsAreaPaneRuntimeState
  isMixtapeListView: () => boolean
  canReorderPlaylistTracks: () => boolean
  getRowKey: (song: ISongInfo) => string
  openSongList: () => Promise<void>
  reorderPlaylist: (payload: { sourceItemIds: string[]; targetIndex: number }) => Promise<void>
  reorderMixtape: (payload: { sourceItemIds: string[]; targetIndex: number }) => Promise<void>
}

export const resolveSongsAreaCartTarget = (ctx: SongsAreaCartContext): SongTransferTarget => {
  const uuid = ctx.songsAreaState.songListUUID
  if (!uuid) return { kind: 'unsupported', reasonKey: 'songCart.hint.cannotDropHere' }
  if (isSavedSongFilterUuid(uuid)) return { kind: 'savedFilter' }
  if (uuid === RECYCLE_BIN_UUID) return { kind: 'recycleBin' }
  const node = libraryUtils.getLibraryTreeByUUID(uuid)
  const listTarget = buildListTransferTarget(uuid, node?.type, node?.dirName || '')
  return listTarget ?? { kind: 'unsupported', reasonKey: 'songCart.hint.cannotDropHere' }
}

const findExistingRowInPane = (
  ctx: SongsAreaCartContext,
  target: SongTransferTarget,
  item: SongCartItem
): ISongInfo | undefined => {
  const songs = ctx.songsAreaState.songInfoArr
  if (target.kind === 'mixtapeList') {
    if (
      item.originKind !== 'mixtape' ||
      item.sourceListUuid !== target.uuid ||
      !item.song.mixtapeItemId
    ) {
      return undefined
    }
    return songs.find((song) => song.mixtapeItemId === item.song.mixtapeItemId)
  }
  if (target.kind === 'songList' || target.kind === 'setList') {
    const localPath = resolveSongCartLocalPath(item)
    if (!localPath) return undefined
    return songs.find((song) => {
      if (
        target.kind === 'setList' &&
        item.song.setItemId &&
        song.setItemId === item.song.setItemId
      ) {
        return true
      }
      return sameRendererFilePath(song.filePath, localPath)
    })
  }
  return undefined
}

const canPaneReorder = (ctx: SongsAreaCartContext, target: SongTransferTarget) =>
  target.kind === 'mixtapeList' ? ctx.isMixtapeListView() : ctx.canReorderPlaylistTracks()

const buildPresenceResolver = (ctx: SongsAreaCartContext, target: SongTransferTarget) => {
  const allowReorder = canPaneReorder(ctx, target)
  return (item: SongCartItem): SongTransferPresence => {
    const existing = findExistingRowInPane(ctx, target, item)
    if (!existing) return 'absent'
    return allowReorder ? 'reorder' : 'presentNoReorder'
  }
}

export const handleSongsAreaCartDragOver = (
  event: DragEvent,
  ctx: SongsAreaCartContext
): boolean => {
  const target = resolveSongsAreaCartTarget(ctx)
  if (target.kind === 'recycleBin') return handleRecycleBinDragOver(event)
  const insertIndex = canPaneReorder(ctx, target)
    ? readSongCartPaneInsert(ctx.songsAreaState.songListUUID)
    : null
  const result = reportSongCartTarget(event, target, {
    presenceOf: buildPresenceResolver(ctx, target),
    insertIndex
  })
  return result.accepted
}

export const handleSongsAreaCartDrop = async (
  event: DragEvent,
  ctx: SongsAreaCartContext
): Promise<void> => {
  const target = resolveSongsAreaCartTarget(ctx)
  if (target.kind === 'recycleBin') {
    await handleRecycleBinDrop(event)
    return
  }
  event.preventDefault()
  event.stopPropagation()
  const allowReorder = canPaneReorder(ctx, target)
  const insertIndex = allowReorder ? readSongCartPaneInsert(ctx.songsAreaState.songListUUID) : null
  const presenceOf = buildPresenceResolver(ctx, target)
  const rowKeyOf = (item: SongCartItem) => {
    const existing = findExistingRowInPane(ctx, target, item)
    return existing ? ctx.getRowKey(existing) : ''
  }
  const targetUuid = 'uuid' in target ? target.uuid : ''
  const isSameTarget = () => Boolean(targetUuid) && ctx.songsAreaState.songListUUID === targetUuid
  const reorderRows = async (rowKeys: string[], targetIndex: number) => {
    if (!isSameTarget()) return
    if (target.kind === 'mixtapeList') {
      await ctx.reorderMixtape({ sourceItemIds: rowKeys, targetIndex })
      return
    }
    await ctx.reorderPlaylist({ sourceItemIds: rowKeys, targetIndex })
  }
  const waitForRows =
    target.kind === 'songList'
      ? async (rowKeys: string[]) => {
          if (!isSameTarget()) return false
          await ctx.openSongList()
          if (!isSameTarget()) return false
          return waitForRowKeys(
            () =>
              isSameTarget()
                ? ctx.songsAreaState.songInfoArr.map((song) => ctx.getRowKey(song))
                : [],
            rowKeys,
            rendererFilePathKey
          )
        }
      : target.kind === 'setList'
        ? async (rowKeys: string[]) => {
            if (!isSameTarget()) return false
            return waitForRowKeys(
              () =>
                isSameTarget()
                  ? ctx.songsAreaState.songInfoArr.map((song) => ctx.getRowKey(song))
                  : [],
              rowKeys,
              (key) => key.trim()
            )
          }
        : undefined
  const didWrite = await performSongCartDrop(target, {
    presenceOf,
    insertIndex,
    rowKeyOf,
    reorderRows: allowReorder ? reorderRows : undefined,
    waitForRows
  })
  if (didWrite && target.kind === 'songList' && !allowReorder && isSameTarget()) {
    await ctx.openSongList()
  }
}
