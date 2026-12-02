import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { captureExternalPlaybackQueue } from '@renderer/utils/externalPlaylist'
import { beginPlaybackSelection } from '@renderer/utils/songListPlaybackSelection'
import { onScopeDispose, type Ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import { retainQueueOrigin } from '@renderer/utils/playbackQueueSnapshot'
import { rendererFilePathKey, sameRendererFilePath } from '@renderer/utils/filePathComparison'
import {
  mapNeteaseSongsToLocalFiles,
  hydrateNeteaseSongAnalysis
} from '@renderer/utils/neteaseLocalFiles'
import { resolveInitialPlaybackRangeStartSec } from '@shared/playbackRange'
import { parseHorizontalBrowseDurationToSeconds } from './horizontalBrowseShellState'
import type { HorizontalBrowseDeckKey as DeckKey } from './horizontalBrowseNativeTransport'
import type { HorizontalBrowseDeckAssignTransportOptions } from './horizontalBrowseDeckAssignment'
import type { HorizontalBrowseDeckSongSourceOptions } from './useHorizontalBrowseDeckSourceState'

interface AssignmentParams {
  confirmSongReplacement: () => boolean | Promise<boolean>
  isEditMode: Readonly<Ref<boolean>>
  resolveDeckSong: (deck: DeckKey) => ISongInfo | null
  resolveDeckPlaying: (deck: DeckKey) => boolean
  pauseDeck: (deck: DeckKey) => Promise<unknown>
  suppressEditPause: () => void
  updateSource: (deck: DeckKey, source?: HorizontalBrowseDeckSongSourceOptions) => void
  assignSongToDeckBase: (
    deck: DeckKey,
    song: ISongInfo,
    options?: HorizontalBrowseDeckAssignTransportOptions
  ) => Promise<void>
}

export function useHorizontalBrowseDeckAssignment({
  isEditMode,
  confirmSongReplacement,
  resolveDeckSong,
  resolveDeckPlaying,
  pauseDeck,
  suppressEditPause,
  updateSource,
  assignSongToDeckBase
}: AssignmentParams) {
  const runtime = useRuntimeStore()
  const pendingExternal = new Map<DeckKey, (removed: Set<string>) => void>()
  const onQueueChange = ({ mode, changed }: { mode: string; changed: ISongInfo[] }) => {
    if (mode !== 'remove' || !pendingExternal.size) return
    const removed = new Set(changed.map((song) => rendererFilePathKey(song.filePath)))
    for (const update of pendingExternal.values()) update(removed)
  }
  emitter.on('external-playlist/refresh', onQueueChange)
  let disposed = false
  onScopeDispose(() => {
    disposed = true
    emitter.off('external-playlist/refresh', onQueueChange)
    pendingExternal.clear()
  })
  const createAssignment =
    (userRequested: boolean) =>
    async (
      deck: DeckKey,
      song: ISongInfo,
      sourceOptions?: HorizontalBrowseDeckSongSourceOptions,
      transportOptions?: HorizontalBrowseDeckAssignTransportOptions
    ) => {
      const currentSelection = beginPlaybackSelection(deck)
      const isCurrent = () => !disposed && currentSelection()
      const decks = runtime.horizontalBrowseDecks
      const source =
        sourceOptions ??
        (decks[`${deck}SongListUUID`]
          ? {
              sourceSongListUUID: decks[`${deck}SongListUUID`],
              sourceSongListData: decks[`${deck}SongListData`]
            }
          : undefined)
      const externalQueue =
        source?.sourceSongListUUID === EXTERNAL_PLAYLIST_UUID
          ? captureExternalPlaybackQueue(
              source.sourceSongListData ?? runtime.externalPlaylist.songs
            )
          : undefined
      const removedPaths = new Set<string>()
      const onRemoved = (removed: Set<string>) => {
        if (!isCurrent()) return
        if (removed.has(rendererFilePathKey(song.filePath))) beginPlaybackSelection(deck)
        for (const path of removed) removedPaths.add(path)
      }
      pendingExternal.delete(deck)
      if (externalQueue) pendingExternal.set(deck, onRemoved)
      try {
        const mappedSongs = await mapNeteaseSongsToLocalFiles([song])
        let nextSong = mappedSongs[0]
        if (!nextSong) return
        if (nextSong.neteaseSongId || nextSong.neteaseLocalPath) {
          nextSong = (await hydrateNeteaseSongAnalysis([nextSong]))[0] || nextSong
        }
        if (!isCurrent()) return
        if (userRequested && deck === 'top' && isEditMode.value) {
          if (!(await confirmSongReplacement()) || !isCurrent()) return
        }
        if (transportOptions?.autoplay) {
          if (deck === 'top' && isEditMode.value) suppressEditPause()
          if (
            sameRendererFilePath(resolveDeckSong(deck)?.filePath, nextSong.filePath) &&
            resolveDeckPlaying(deck)
          ) {
            await pauseDeck(deck)
            if (!isCurrent()) return
          }
        }
        if (externalQueue) {
          const queue = externalQueue()
          const remaining = removedPaths.size
            ? retainQueueOrigin(
                queue,
                queue.filter((item) => !removedPaths.has(rendererFilePathKey(item.filePath)))
              )
            : queue
          updateSource(deck, { ...source, sourceSongListData: remaining })
        } else {
          updateSource(deck, source)
        }
        const shouldApplyEditPlaybackRange =
          deck === 'top' &&
          isEditMode.value &&
          runtime.setting.enablePlaybackRange === true &&
          !Number.isFinite(transportOptions?.initialCurrentSec)
        const resolvedTransportOptions = shouldApplyEditPlaybackRange
          ? {
              ...(transportOptions || {}),
              initialCurrentSec: resolveInitialPlaybackRangeStartSec(
                runtime.setting,
                nextSong.songStructure,
                parseHorizontalBrowseDurationToSeconds(nextSong.duration)
              )
            }
          : transportOptions
        await assignSongToDeckBase(deck, nextSong, resolvedTransportOptions)
        return () =>
          isCurrent() && sameRendererFilePath(resolveDeckSong(deck)?.filePath, nextSong.filePath)
      } finally {
        if (pendingExternal.get(deck) === onRemoved) pendingExternal.delete(deck)
      }
    }
  return {
    assignSongToDeck: createAssignment(false),
    requestSongForDeck: createAssignment(true)
  }
}
