import { resolveQqDeckTrack } from '@renderer/utils/qqMusic'
import { isQqPendingPath, isQqVirtualTrackPath, qqPlaylistUuid } from '@shared/qqMusic'
import type { QqTracksRemoved } from '@renderer/utils/qqMusicCatalogView'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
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
  fulfillNeteasePendingSetSong,
  hydrateNeteaseSongAnalysis
} from '@renderer/utils/neteaseLocalFiles'
import type { HorizontalBrowseDeckKey as DeckKey } from './horizontalBrowseNativeTransport'
import type { HorizontalBrowseDeckAssignTransportOptions } from './horizontalBrowseDeckAssignment'
import type { HorizontalBrowseDeckSongSourceOptions } from './useHorizontalBrowseDeckSourceState'

interface AssignmentParams {
  confirmSongReplacement: () => boolean | Promise<boolean>
  isEditMode: Readonly<Ref<boolean>>
  isEditAudioPlaybackActive?: () => boolean
  restartEditPlayback?: () => void | Promise<void>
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
  isEditAudioPlaybackActive,
  restartEditPlayback,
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
      const inheritedSource =
        sourceOptions ??
        (decks[`${deck}SongListUUID`]
          ? {
              sourceSongListUUID: decks[`${deck}SongListUUID`],
              sourceSongListData: decks[`${deck}SongListData`]
            }
          : undefined)
      const source = { ...inheritedSource }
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
        if (userRequested && deck === 'top' && isEditMode.value) {
          if (!(await confirmSongReplacement()) || !isCurrent()) return
        }
        let nextSong: ISongInfo | undefined
        if (song.qqMusicOrigin) {
          const mid = song.qqMusicOrigin.mid
          let removed = false
          const onTracksRemoved = ({ id, mids }: QqTracksRemoved) => {
            const fromList = source.sourceSongListUUID === qqPlaylistUuid(id)
            const fromFile = id === 'downloaded' && !isQqVirtualTrackPath(song.filePath)
            if ((fromList || fromFile) && (!mids || mids.includes(mid))) {
              removed = true
            } else if (fromList && mids && source.sourceSongListData) {
              const deleted = new Set(mids)
              source.sourceSongListData = source.sourceSongListData.filter(
                (row) => !deleted.has(row.qqMusicOrigin?.mid || '')
              )
            }
          }
          emitter.on('qqmusic/tracksRemoved', onTracksRemoved)
          const resolved = await resolveQqDeckTrack(song).finally(() => {
            emitter.off('qqmusic/tracksRemoved', onTracksRemoved)
          })
          if (!resolved || removed || !isCurrent()) return
          if ('issue' in resolved) {
            void confirm({
              title: t('qqMusic.deckLoadFailed'),
              content: [song.qqMusicOrigin.title, t('qqMusic.downloadHint.' + resolved.issue)],
              confirmShow: false
            })
            return
          }
          nextSong = resolved.song
        } else if (isQqPendingPath(song.filePath)) {
          const ready = await fulfillNeteasePendingSetSong(song, () => isCurrent())
          if (!ready) return
          nextSong = ready
        } else {
          nextSong = (await mapNeteaseSongsToLocalFiles([song]))[0]
          if (nextSong?.neteaseSongId || nextSong?.neteaseLocalPath) {
            nextSong = (await hydrateNeteaseSongAnalysis([nextSong]))[0] || nextSong
          }
        }
        if (!nextSong || !isCurrent()) return
        if (
          song.setItemId &&
          !sameRendererFilePath(song.filePath, nextSong.filePath) &&
          source.sourceSongListData
        ) {
          const ready = nextSong
          source.sourceSongListData = source.sourceSongListData.map((row) =>
            row.setItemId === song.setItemId ? ready : row
          )
        }
        if (!isCurrent()) return
        const isSameSong = sameRendererFilePath(resolveDeckSong(deck)?.filePath, nextSong.filePath)
        const editAudioOwnsSameSongAutoplay = Boolean(
          transportOptions?.autoplay &&
          deck === 'top' &&
          isEditMode.value &&
          isSameSong &&
          isEditAudioPlaybackActive?.()
        )
        const effectiveTransportOptions = editAudioOwnsSameSongAutoplay
          ? { ...transportOptions, autoplay: false }
          : transportOptions
        if (effectiveTransportOptions?.autoplay) {
          if (deck === 'top' && isEditMode.value) suppressEditPause()
          if (isSameSong && resolveDeckPlaying(deck)) {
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
        await assignSongToDeckBase(deck, nextSong, effectiveTransportOptions)
        if (editAudioOwnsSameSongAutoplay && isCurrent()) {
          await restartEditPlayback?.()
        }
        return () =>
          isCurrent() && sameRendererFilePath(resolveDeckSong(deck)?.filePath, nextSong.filePath)
      } finally {
        if (pendingExternal.get(deck) === onRemoved) pendingExternal.delete(deck)
      }
    }
  return {
    cancelDeckAssignment: (deck: DeckKey) => {
      beginPlaybackSelection(deck)
    },
    assignSongToDeck: createAssignment(false),
    requestSongForDeck: createAssignment(true)
  }
}
