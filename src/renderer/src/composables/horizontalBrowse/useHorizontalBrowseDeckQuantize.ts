import { reactive } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { HorizontalBrowseDeckKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import { isRekordboxExternalPlaybackSource } from '@renderer/utils/rekordboxExternalSource'
import { resolveNearestHotCueGridSec } from '@shared/hotCues'
import { resolveRekordboxBeatGridEntriesForHorizontalBrowseWorker } from './horizontalBrowseRawWaveformWorkerGrid'

type DeckKey = HorizontalBrowseDeckKey

type UseHorizontalBrowseDeckQuantizeParams = {
  resolveDeckPlaying: (deck: DeckKey) => boolean
  resolveDeckCurrentSeconds: (deck: DeckKey) => number
  resolveDeckRenderCurrentSeconds: (deck: DeckKey) => number
  resolveDeckActiveDragAnchorSec?: (deck: DeckKey) => number | null | undefined
  resolveDeckDurationSeconds: (deck: DeckKey) => number
  resolveDeckGridBpm: (deck: DeckKey) => number
  resolveDeckSong: (deck: DeckKey) => ISongInfo | null
  resolveDeckDisplayBeatGridMap?: (deck: DeckKey) => ISongInfo['beatGridMap'] | null | undefined
  resolveDeckDisplayRekordboxGridEntries?: (
    deck: DeckKey
  ) => ISongInfo['rekordboxGridEntries'] | undefined
  resolveCuePointSec: (song: ISongInfo | null, currentSec: number, durationSec: number) => number
}

const clampNumber = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export const useHorizontalBrowseDeckQuantize = (params: UseHorizontalBrowseDeckQuantizeParams) => {
  const deckQuantizeEnabled = reactive<Record<DeckKey, boolean>>({
    top: true,
    bottom: true
  })

  const resolveDeckAnchorSeconds = (deck: DeckKey, anchorOverrideSec?: number | null) => {
    // 单轨试听按帧合并，Cue 和 Hot Cue 都要优先读取按键瞬间的大波形位置。
    const dragSec = params.resolveDeckActiveDragAnchorSec?.(deck)
    if (dragSec != null && Number.isFinite(dragSec)) return dragSec
    if (anchorOverrideSec != null) {
      const overrideSec = Number(anchorOverrideSec)
      if (Number.isFinite(overrideSec)) return overrideSec
    }
    return params.resolveDeckPlaying(deck)
      ? params.resolveDeckRenderCurrentSeconds(deck)
      : params.resolveDeckCurrentSeconds(deck)
  }

  const resolveDeckUnquantizedSec = (deck: DeckKey, anchorOverrideSec?: number | null) => {
    const durationSec = params.resolveDeckDurationSeconds(deck)
    const anchorSec = Number(resolveDeckAnchorSeconds(deck, anchorOverrideSec)) || 0
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      return Math.max(0, Number(anchorSec.toFixed(3)))
    }
    return Number(clampNumber(anchorSec, 0, durationSec).toFixed(3))
  }

  const resolveDeckGridSong = (deck: DeckKey): ISongInfo | null => {
    const song = params.resolveDeckSong(deck)
    if (!song) return null
    const gridBpm = params.resolveDeckGridBpm(deck)
    const displayBeatGridMap = params.resolveDeckDisplayBeatGridMap?.(deck)
    const externalRekordbox = isRekordboxExternalPlaybackSource('', song)
    const displayEntries = params.resolveDeckDisplayRekordboxGridEntries
    const rekordboxGridEntries = externalRekordbox
      ? resolveRekordboxBeatGridEntriesForHorizontalBrowseWorker(
          displayEntries ? () => displayEntries(deck) : undefined,
          song.rekordboxGridEntries
        )
      : undefined
    return {
      ...song,
      ...(Number.isFinite(gridBpm) && gridBpm > 0 ? { bpm: gridBpm } : {}),
      ...(displayBeatGridMap ? { beatGridMap: displayBeatGridMap } : {}),
      rekordboxGridEntries
    }
  }

  const resolveDeckCuePlacementSec = (deck: DeckKey, anchorOverrideSec?: number | null) => {
    if (!deckQuantizeEnabled[deck]) {
      return resolveDeckUnquantizedSec(deck, anchorOverrideSec)
    }
    const gridSong = resolveDeckGridSong(deck)
    const anchorSec = Number(resolveDeckAnchorSeconds(deck, anchorOverrideSec)) || 0
    const durationSec = params.resolveDeckDurationSeconds(deck)
    return params.resolveCuePointSec(gridSong, anchorSec, durationSec)
  }

  const resolveDeckMarkerPlacementSec = (deck: DeckKey, anchorOverrideSec?: number | null) => {
    if (!deckQuantizeEnabled[deck]) {
      return resolveDeckUnquantizedSec(deck, anchorOverrideSec)
    }
    const song = resolveDeckGridSong(deck)
    const anchorSec = resolveDeckAnchorSeconds(deck, anchorOverrideSec)
    const durationSec = params.resolveDeckDurationSeconds(deck)
    const gridBpm = params.resolveDeckGridBpm(deck)
    return resolveNearestHotCueGridSec({
      currentSec: anchorSec,
      durationSec,
      bpm: gridBpm,
      firstBeatMs: song?.firstBeatMs,
      beatGridMap: song?.beatGridMap,
      rekordboxGridEntries: song?.rekordboxGridEntries?.filter(
        (entry) => !(durationSec > 0) || entry.timeMs <= durationSec * 1000
      )
    })
  }

  const toggleDeckQuantize = (deck: DeckKey) => {
    deckQuantizeEnabled[deck] = !deckQuantizeEnabled[deck]
  }

  return {
    deckQuantizeEnabled,
    toggleDeckQuantize,
    resolveDeckCuePlacementSec,
    resolveDeckMarkerPlacementSec
  }
}
