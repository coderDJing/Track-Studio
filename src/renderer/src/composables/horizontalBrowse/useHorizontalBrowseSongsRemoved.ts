import { onMounted, onUnmounted } from 'vue'
import emitter from '@renderer/utils/mitt'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import type { ISongInfo } from 'src/types/globals'
import type { HorizontalBrowseDeckKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'

type DeckKey = HorizontalBrowseDeckKey

type SongsRemovedPayload = {
  listUUID?: string
  paths?: string[]
}

type UseHorizontalBrowseSongsRemovedParams = {
  resolveDeckSong: (deck: DeckKey) => ISongInfo | null
  handleDeckEjectSong: (deck: DeckKey) => Promise<unknown>
}

const normalizePath = (value: string | null | undefined) => rendererFilePathKey(String(value || ''))

export const useHorizontalBrowseSongsRemoved = (params: UseHorizontalBrowseSongsRemovedParams) => {
  const handleSongsRemoved = (payload: SongsRemovedPayload) => {
    const removedPaths = Array.isArray(payload?.paths) ? payload.paths : []
    if (!removedPaths.length) return
    const removedSet = new Set(removedPaths.map(normalizePath))
    for (const deck of ['top', 'bottom'] as DeckKey[]) {
      const songPath = params.resolveDeckSong(deck)?.filePath
      if (songPath && removedSet.has(normalizePath(songPath))) {
        void params.handleDeckEjectSong(deck)
      }
    }
  }

  const onExternalQueueChange = ({ mode, changed }: { mode: string; changed: ISongInfo[] }) => {
    if (mode !== 'remove') return
    const runtime = useRuntimeStore()
    const removed = new Set(changed.map((song) => normalizePath(song.filePath)))
    for (const deck of ['top', 'bottom'] as const) {
      const source =
        deck === 'top'
          ? runtime.horizontalBrowseDecks.topSongListUUID
          : runtime.horizontalBrowseDecks.bottomSongListUUID
      if (
        source === EXTERNAL_PLAYLIST_UUID &&
        removed.has(normalizePath(params.resolveDeckSong(deck)?.filePath))
      ) {
        void params.handleDeckEjectSong(deck)
      }
    }
  }
  onMounted(() => {
    emitter.on('external-playlist/refresh', onExternalQueueChange)
    emitter.on('playback:release-tracks', handleSongsRemoved)
  })
  onUnmounted(() => {
    emitter.off('external-playlist/refresh', onExternalQueueChange)
    emitter.off('playback:release-tracks', handleSongsRemoved)
  })
  return { handleSongsRemoved }
}
