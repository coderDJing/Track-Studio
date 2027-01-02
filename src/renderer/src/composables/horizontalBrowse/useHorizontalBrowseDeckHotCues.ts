import { normalizePioneerUsbLoopBeatFields } from '@shared/pioneerUsbLoopBeats'
import { resolveCueSourceTimes } from '@shared/songCueTimeBasis'
import { matchesUsbEditScope } from '@shared/pioneerUsbEditing'
import { previewSetHotCues } from '@renderer/utils/setHotCuePreview'
import { rendererFilePathKey, sameRendererFilePath } from '@renderer/utils/filePathComparison'
import {
  areSongHotCuesEqual,
  normalizeSongHotCueSec,
  normalizeSongHotCues,
  removeSongHotCue,
  upsertSongHotCue,
  upsertSongHotCueDefinition
} from '@shared/hotCues'
import type { ISongHotCue, ISongInfo } from 'src/types/globals'
import { mergeHorizontalBrowseSongWithHotCues } from '@renderer/composables/horizontalBrowse/horizontalBrowseShellSongs'
import type {
  HorizontalBrowseDeckKey,
  HorizontalBrowseTransportDeckSnapshot
} from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import type { HorizontalBrowseRenderSyncOptions } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseRenderSync'
import { isRekordboxExternalPlaybackSource } from '@renderer/utils/rekordboxExternalSource'
import { editPioneerUsbSong, isEditablePioneerUsbSong } from '@renderer/utils/pioneerUsbEditing'

type DeckKey = HorizontalBrowseDeckKey

type SongHotCuePayload = {
  setItemId?: string
  filePath?: string
  hotCues?: ISongHotCue[]
} | null

type UseHorizontalBrowseDeckHotCuesParams = {
  resolveDeckSong: (deck: DeckKey) => ISongInfo | null
  setDeckSong: (deck: DeckKey, song: ISongInfo | null) => void
  resolveDeckMarkerPlacementSec: (deck: DeckKey) => number
  resolveDeckPlaying: (deck: DeckKey) => boolean
  resolveDeckDurationSeconds: (deck: DeckKey) => number
  resolveTransportDeckSnapshot: (deck: DeckKey) => HorizontalBrowseTransportDeckSnapshot
  buildDeckStoredCueDefinition: (
    deck: DeckKey
  ) => Pick<
    ISongHotCue,
    'sec' | 'isLoop' | 'loopEndSec' | 'loopNumerator' | 'loopDenominator'
  > | null
  handleDeckHotCueRecall: (
    deck: DeckKey,
    cue: Pick<ISongHotCue, 'sec' | 'isLoop' | 'loopEndSec' | 'source'>
  ) => Promise<void>
  nativeTransport: {
    seek: (deck: DeckKey, currentSec: number) => Promise<unknown>
    setPlaying: (deck: DeckKey, playing: boolean) => Promise<unknown>
    beatsync: (deck: DeckKey) => Promise<unknown>
  }
  commitDeckStatesToNative: () => Promise<unknown>
  syncDeckRenderState: (input?: number | HorizontalBrowseRenderSyncOptions) => void
  isDeckLoopActive: (deck: DeckKey) => boolean
}

type FileWriteQueueState = {
  chain: Promise<void>
  pendingCount: number
  confirmedHotCues: ISongHotCue[]
}

const yieldAfterPaint = (): Promise<void> => {
  if (typeof requestAnimationFrame === 'function') {
    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        setTimeout(resolve, 0)
      })
    })
  }
  return Promise.resolve()
}

export const useHorizontalBrowseDeckHotCues = (params: UseHorizontalBrowseDeckHotCuesParams) => {
  const writeQueues = new Map<string, FileWriteQueueState>()

  const patchDeckSongHotCues = (deck: DeckKey, hotCues: ISongHotCue[]) => {
    const currentSong = params.resolveDeckSong(deck)
    if (!currentSong) return
    if (Array.isArray(currentSong.hotCues) && areSongHotCuesEqual(currentSong.hotCues, hotCues)) {
      return
    }
    params.setDeckSong(deck, {
      ...currentSong,
      hotCues
    })
  }

  const patchMatchingDecksHotCues = (song: ISongInfo, hotCues: ISongHotCue[]) => {
    for (const deck of ['top', 'bottom'] as const) {
      const current = params.resolveDeckSong(deck)
      if (
        current?.setItemId === song.setItemId &&
        sameRendererFilePath(current?.filePath, song.filePath)
      ) {
        patchDeckSongHotCues(deck, hotCues)
      }
    }
  }

  const enqueueLocalHotCueWrite = (
    song: ISongInfo,
    previousHotCues: ISongHotCue[] | undefined,
    optimisticHotCues: ISongHotCue[],
    task: () => Promise<{ hotCues?: ISongHotCue[] } | null>
  ) => {
    const key = song.setItemId || rendererFilePathKey(song.filePath)
    let state = writeQueues.get(key)
    if (!state) {
      state = {
        chain: Promise.resolve(),
        pendingCount: 0,
        confirmedHotCues: normalizeSongHotCues(previousHotCues)
      }
      writeQueues.set(key, state)
    }
    const queueState = state
    queueState.pendingCount += 1
    const clearPreview = previewSetHotCues(song, optimisticHotCues)

    const run = async () => {
      try {
        await yieldAfterPaint()
        const result = await task()
        if (Array.isArray(result?.hotCues)) {
          queueState.confirmedHotCues = normalizeSongHotCues(result.hotCues)
        }
        if (queueState.pendingCount === 1) {
          patchMatchingDecksHotCues(song, queueState.confirmedHotCues)
        }
      } catch (error) {
        console.error('[hotCue] background persist failed', error)
        if (queueState.pendingCount === 1) {
          patchMatchingDecksHotCues(song, queueState.confirmedHotCues)
        }
      } finally {
        clearPreview?.()
        queueState.pendingCount = Math.max(0, queueState.pendingCount - 1)
        if (queueState.pendingCount === 0) {
          writeQueues.delete(key)
        }
      }
    }

    const next = queueState.chain.then(run, run)
    queueState.chain = next
    return next
  }

  const triggerDeckHotCuePlayback = async (deck: DeckKey, cueSec: number) => {
    const targetSec = Math.max(0, Number(cueSec) || 0)
    const snapshot = params.resolveTransportDeckSnapshot(deck)
    const wasPlaying = Boolean(snapshot.playing)
    await params.nativeTransport.seek(deck, targetSec)
    if (!wasPlaying && snapshot.syncEnabled && !params.isDeckLoopActive(deck)) {
      await params.commitDeckStatesToNative()
      await params.nativeTransport.beatsync(deck)
    }
    if (!wasPlaying) {
      await params.nativeTransport.setPlaying(deck, true)
    }
    params.syncDeckRenderState({ force: deck })
  }

  const handleDeckHotCuePress = async (deck: DeckKey, slot: number) => {
    const song = params.resolveDeckSong(deck)
    if (!song) return
    const existingHotCue = Array.isArray(song.hotCues)
      ? song.hotCues.find((item) => item.slot === slot)
      : null
    if (existingHotCue && Number.isFinite(Number(existingHotCue.sec))) {
      await params.handleDeckHotCueRecall(deck, existingHotCue)
      return
    }
    if (isRekordboxExternalPlaybackSource('', song) && !isEditablePioneerUsbSong(song)) return

    const definition = params.buildDeckStoredCueDefinition(deck)
    if (!definition) return
    const engine = song.pioneerUsbSource?.libraryType === 'engineLibrary'
    const cueDefinition =
      definition.isLoop && !engine
        ? definition
        : { sec: params.resolveDeckMarkerPlacementSec(deck), isLoop: false, loopEndSec: undefined }

    if (isEditablePioneerUsbSong(song)) {
      const result = await editPioneerUsbSong(song, {
        kind: 'set-hot-cue',
        cue: {
          slot,
          ...cueDefinition,
          ...resolveCueSourceTimes(cueDefinition, engine ? 0 : song.timeBasisOffsetMs)
        }
      })
      if (!result || !matchesUsbEditScope(params.resolveDeckSong(deck), result.usbScope)) return
      if (!sameRendererFilePath(params.resolveDeckSong(deck)?.filePath, song.filePath)) return
      const nextHotCues = Array.isArray(result.hotCues)
        ? result.hotCues
        : [{ slot, sec: cueDefinition.sec }]
      patchDeckSongHotCues(deck, nextHotCues)
      return
    }

    const durationSec = params.resolveDeckDurationSeconds(deck)
    const previousHotCues = song.hotCues
    const optimisticHotCues =
      cueDefinition.isLoop && normalizeSongHotCueSec(cueDefinition.loopEndSec, durationSec) !== null
        ? upsertSongHotCueDefinition(
            previousHotCues,
            {
              slot,
              sec: cueDefinition.sec,
              isLoop: true,
              ...normalizePioneerUsbLoopBeatFields(cueDefinition, true),
              loopEndSec: cueDefinition.loopEndSec
            },
            durationSec
          )
        : upsertSongHotCue(previousHotCues, slot, cueDefinition.sec, durationSec)

    patchMatchingDecksHotCues(song, optimisticHotCues)

    await enqueueLocalHotCueWrite(
      song,
      previousHotCues,
      optimisticHotCues,
      () =>
        window.electron.ipcRenderer.invoke('song:set-hot-cue', {
          filePath: song.filePath,
          ...(song.setItemId ? { setItemId: song.setItemId } : {}),
          slot,
          sec: cueDefinition.sec,
          isLoop: cueDefinition.isLoop,
          ...normalizePioneerUsbLoopBeatFields(cueDefinition, Boolean(cueDefinition.isLoop)),
          loopEndSec: cueDefinition.loopEndSec,
          durationSec
        }) as Promise<{ hotCues?: ISongHotCue[] } | null>
    )
  }

  const handleDeckHotCueTrigger = async (deck: DeckKey, sec: number) => {
    await triggerDeckHotCuePlayback(deck, sec)
  }

  const handleDeckHotCueDelete = async (deck: DeckKey, slot: number) => {
    const song = params.resolveDeckSong(deck)
    if (!song) return
    const existingHotCue = Array.isArray(song.hotCues)
      ? song.hotCues.find((item) => item.slot === slot)
      : null
    if (!existingHotCue) return
    if (isRekordboxExternalPlaybackSource('', song) && !isEditablePioneerUsbSong(song)) return

    if (isEditablePioneerUsbSong(song)) {
      const result = await editPioneerUsbSong(song, { kind: 'delete-hot-cue', slot })
      if (!result || !matchesUsbEditScope(params.resolveDeckSong(deck), result.usbScope)) return
      if (!sameRendererFilePath(params.resolveDeckSong(deck)?.filePath, song.filePath)) return
      patchDeckSongHotCues(deck, Array.isArray(result.hotCues) ? result.hotCues : [])
      params.syncDeckRenderState({ force: deck })
      return
    }

    const durationSec = params.resolveDeckDurationSeconds(deck)
    const previousHotCues = song.hotCues
    const optimisticHotCues = removeSongHotCue(previousHotCues, slot, durationSec)
    patchMatchingDecksHotCues(song, optimisticHotCues)
    params.syncDeckRenderState({ force: deck })

    await enqueueLocalHotCueWrite(
      song,
      previousHotCues,
      optimisticHotCues,
      () =>
        window.electron.ipcRenderer.invoke('song:delete-hot-cue', {
          filePath: song.filePath,
          ...(song.setItemId ? { setItemId: song.setItemId } : {}),
          slot,
          durationSec
        }) as Promise<{ hotCues?: ISongHotCue[] } | null>
    )
  }

  const handleSongHotCuesUpdated = (_event: unknown, payload: SongHotCuePayload) => {
    const payloadPath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
    if (payloadPath) {
      const pending = writeQueues.get(payload?.setItemId || rendererFilePathKey(payloadPath))
      if (pending && pending.pendingCount > 0) return
    }

    const topSong = params.resolveDeckSong('top')
    if (topSong) {
      const nextTopSong = mergeHorizontalBrowseSongWithHotCues(topSong, payload)
      if (nextTopSong !== topSong) {
        params.setDeckSong('top', nextTopSong)
      }
    }

    const bottomSong = params.resolveDeckSong('bottom')
    if (bottomSong) {
      const nextBottomSong = mergeHorizontalBrowseSongWithHotCues(bottomSong, payload)
      if (nextBottomSong !== bottomSong) {
        params.setDeckSong('bottom', nextBottomSong)
      }
    }
  }

  return {
    handleDeckHotCuePress,
    handleDeckHotCueTrigger,
    handleDeckHotCueDelete,
    handleSongHotCuesUpdated
  }
}
