import { normalizePioneerUsbLoopBeatFields } from '@shared/pioneerUsbLoopBeats'
import { resolveCueSourceTimes } from '@shared/songCueTimeBasis'
import { matchesUsbEditScope } from '@shared/pioneerUsbEditing'
import { rendererFilePathKey, sameRendererFilePath } from '@renderer/utils/filePathComparison'
import {
  areSongMemoryCuesEqual,
  normalizeSongMemoryCueSec,
  normalizeSongMemoryCues,
  removeSongMemoryCue,
  sameEngineMemoryCueAddress,
  setSongActiveLoop,
  upsertSongMemoryCue,
  upsertSongMemoryCueDefinition
} from '@shared/memoryCues'
import type { EngineMemoryCueAddress, ISongInfo, ISongMemoryCue } from 'src/types/globals'
import {
  editPioneerUsbSong,
  isEditablePioneerUsbSong,
  canEditSongCues
} from '@renderer/utils/pioneerUsbEditing'
import { mergeHorizontalBrowseSongWithMemoryCues } from '@renderer/composables/horizontalBrowse/horizontalBrowseShellSongs'
import type { HorizontalBrowseDeckKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'

type DeckKey = HorizontalBrowseDeckKey

type SongMemoryCuePayload = {
  setItemId?: string
  filePath?: string
  memoryCues?: ISongMemoryCue[]
} | null

type UseHorizontalBrowseDeckMemoryCuesParams = {
  resolveDeckSong: (deck: DeckKey) => ISongInfo | null
  setDeckSong: (deck: DeckKey, song: ISongInfo | null) => void
  buildDeckStoredCueDefinition: (
    deck: DeckKey,
    forceMain?: boolean
  ) => Pick<
    ISongMemoryCue,
    'sec' | 'isLoop' | 'loopEndSec' | 'loopNumerator' | 'loopDenominator'
  > | null
  handleDeckMemoryCueRecall: (
    deck: DeckKey,
    cue: Pick<ISongMemoryCue, 'sec' | 'isLoop' | 'loopEndSec' | 'source'>
  ) => Promise<void>
}

type FileWriteQueueState = {
  chain: Promise<void>
  pendingCount: number
  confirmedMemoryCues: ISongMemoryCue[]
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

export const useHorizontalBrowseDeckMemoryCues = (
  params: UseHorizontalBrowseDeckMemoryCuesParams
) => {
  const writeQueues = new Map<string, FileWriteQueueState>()

  const patchDeckSongMemoryCues = (deck: DeckKey, memoryCues: ISongMemoryCue[]) => {
    const currentSong = params.resolveDeckSong(deck)
    if (!currentSong) return
    if (
      Array.isArray(currentSong.memoryCues) &&
      areSongMemoryCuesEqual(currentSong.memoryCues, memoryCues)
    ) {
      return
    }
    params.setDeckSong(deck, {
      ...currentSong,
      memoryCues
    })
  }

  const patchMatchingDecksMemoryCues = (song: ISongInfo, memoryCues: ISongMemoryCue[]) => {
    for (const deck of ['top', 'bottom'] as const) {
      const current = params.resolveDeckSong(deck)
      if (
        current?.setItemId === song.setItemId &&
        sameRendererFilePath(current?.filePath, song.filePath)
      ) {
        patchDeckSongMemoryCues(deck, memoryCues)
      }
    }
  }

  const enqueueLocalMemoryCueWrite = (
    song: ISongInfo,
    previousMemoryCues: ISongMemoryCue[] | undefined,
    task: () => Promise<{ memoryCues?: ISongMemoryCue[] } | null>
  ) => {
    const key = song.setItemId || rendererFilePathKey(song.filePath)
    let state = writeQueues.get(key)
    if (!state) {
      state = {
        chain: Promise.resolve(),
        pendingCount: 0,
        confirmedMemoryCues: normalizeSongMemoryCues(previousMemoryCues)
      }
      writeQueues.set(key, state)
    }
    const queueState = state
    queueState.pendingCount += 1

    const run = async () => {
      try {
        await yieldAfterPaint()
        const result = await task()
        if (Array.isArray(result?.memoryCues)) {
          queueState.confirmedMemoryCues = normalizeSongMemoryCues(result.memoryCues)
        }
        if (queueState.pendingCount === 1) {
          patchMatchingDecksMemoryCues(song, queueState.confirmedMemoryCues)
        }
      } catch (error) {
        console.error('[memoryCue] background persist failed', error)
        if (queueState.pendingCount === 1) {
          patchMatchingDecksMemoryCues(song, queueState.confirmedMemoryCues)
        }
      } finally {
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

  const handleDeckMemoryCueCreate = async (deck: DeckKey, address?: EngineMemoryCueAddress) => {
    const song = params.resolveDeckSong(deck)
    if (!song || !canEditSongCues(song)) return
    const cueDefinition = params.buildDeckStoredCueDefinition(deck, address?.kind === 'main')
    if (!cueDefinition) return
    const engine = song.pioneerUsbSource?.libraryType === 'engineLibrary'
    if (address && (!engine || (address.kind === 'saved-loop' && !cueDefinition.isLoop))) return
    const main = engine && (address?.kind === 'main' || !cueDefinition.isLoop)

    if (isEditablePioneerUsbSong(song)) {
      const result = await editPioneerUsbSong(song, {
        kind: 'add-memory-cue',
        ...(engine && !main && !address ? { newLoop: true } : {}),
        cue: {
          ...cueDefinition,
          ...(engine && (address || main) ? { engineCue: address ?? { kind: 'main' } } : {}),
          ...resolveCueSourceTimes(cueDefinition, engine ? 0 : song.timeBasisOffsetMs)
        }
      })
      if (!result || !matchesUsbEditScope(params.resolveDeckSong(deck), result.usbScope)) return
      if (!sameRendererFilePath(params.resolveDeckSong(deck)?.filePath, song.filePath)) return
      patchDeckSongMemoryCues(deck, Array.isArray(result.memoryCues) ? result.memoryCues : [])
      return
    }

    const previousMemoryCues = song.memoryCues
    const optimisticMemoryCues =
      cueDefinition.isLoop && normalizeSongMemoryCueSec(cueDefinition.loopEndSec) !== null
        ? upsertSongMemoryCueDefinition(previousMemoryCues, {
            sec: cueDefinition.sec,
            isLoop: true,
            ...normalizePioneerUsbLoopBeatFields(cueDefinition, true),
            loopEndSec: cueDefinition.loopEndSec
          })
        : upsertSongMemoryCue(previousMemoryCues, cueDefinition.sec)

    patchMatchingDecksMemoryCues(song, optimisticMemoryCues)

    await enqueueLocalMemoryCueWrite(
      song,
      previousMemoryCues,
      () =>
        window.electron.ipcRenderer.invoke('song:add-memory-cue', {
          filePath: song.filePath,
          ...(song.setItemId ? { setItemId: song.setItemId } : {}),
          sec: cueDefinition.sec,
          isLoop: cueDefinition.isLoop,
          ...normalizePioneerUsbLoopBeatFields(cueDefinition, Boolean(cueDefinition.isLoop)),
          loopEndSec: cueDefinition.loopEndSec
        }) as Promise<{ memoryCues?: ISongMemoryCue[] } | null>
    )
  }

  const handleDeckActiveLoop = async (
    deck: DeckKey,
    sec: number,
    loopEndSec: number,
    activeLoop: boolean
  ) => {
    const song = params.resolveDeckSong(deck)
    if (!song || !canEditSongCues(song) || song.pioneerUsbSource?.libraryType === 'engineLibrary')
      return
    if (isEditablePioneerUsbSong(song)) {
      const result = await editPioneerUsbSong(song, {
        kind: 'set-active-loop',
        sec,
        loopEndSec,
        activeLoop
      })
      if (!result?.memoryCues) return
      for (const target of ['top', 'bottom'] as const) {
        const current = params.resolveDeckSong(target)
        if (
          matchesUsbEditScope(current, result.usbScope) &&
          sameRendererFilePath(current?.filePath, song.filePath)
        )
          patchDeckSongMemoryCues(target, result.memoryCues)
      }
      return
    }

    const previous = song.memoryCues
    patchMatchingDecksMemoryCues(song, setSongActiveLoop(previous, sec, loopEndSec, activeLoop))
    await enqueueLocalMemoryCueWrite(
      song,
      previous,
      () =>
        window.electron.ipcRenderer.invoke('song:add-memory-cue', {
          filePath: song.filePath,
          ...(song.setItemId ? { setItemId: song.setItemId } : {}),
          sec,
          isLoop: true,
          loopEndSec,
          activeLoop
        }) as Promise<{ memoryCues?: ISongMemoryCue[] } | null>
    )
  }

  const handleDeckMemoryCueDelete = async (
    deck: DeckKey,
    sec: number,
    engineCue?: EngineMemoryCueAddress,
    identity?: { isLoop?: boolean; loopEndSec?: number }
  ) => {
    const song = params.resolveDeckSong(deck)
    if (!song || !canEditSongCues(song)) return
    const hasIdentity =
      identity !== undefined && (identity.isLoop !== undefined || identity.loopEndSec !== undefined)
    const identityPayload =
      !engineCue && hasIdentity
        ? {
            ...(identity.isLoop !== undefined ? { isLoop: identity.isLoop } : {}),
            ...(identity.isLoop && identity.loopEndSec !== undefined
              ? { loopEndSec: identity.loopEndSec }
              : {})
          }
        : {}

    if (isEditablePioneerUsbSong(song)) {
      const result = await editPioneerUsbSong(song, {
        kind: 'delete-memory-cue',
        sec,
        ...(engineCue ? { engineCue } : {}),
        ...identityPayload
      })
      if (!result || !matchesUsbEditScope(params.resolveDeckSong(deck), result.usbScope)) return
      if (!sameRendererFilePath(params.resolveDeckSong(deck)?.filePath, song.filePath)) return
      patchDeckSongMemoryCues(deck, Array.isArray(result.memoryCues) ? result.memoryCues : [])
      return
    }

    const previousMemoryCues = song.memoryCues
    const optimisticMemoryCues = removeSongMemoryCue(
      previousMemoryCues,
      sec,
      undefined,
      hasIdentity ? identityPayload : undefined
    )
    patchMatchingDecksMemoryCues(song, optimisticMemoryCues)

    await enqueueLocalMemoryCueWrite(
      song,
      previousMemoryCues,
      () =>
        window.electron.ipcRenderer.invoke('song:delete-memory-cue', {
          filePath: song.filePath,
          ...(song.setItemId ? { setItemId: song.setItemId } : {}),
          sec,
          ...identityPayload
        }) as Promise<{ memoryCues?: ISongMemoryCue[] } | null>
    )
  }

  const handleDeckMemoryCueRecallPress = async (
    deck: DeckKey,
    sec: number,
    engineCue?: EngineMemoryCueAddress,
    identity?: { isLoop?: boolean; loopEndSec?: number }
  ) => {
    const song = params.resolveDeckSong(deck)
    if (!song) return
    const hasIdentity =
      identity !== undefined && (identity.isLoop !== undefined || identity.loopEndSec !== undefined)
    const targetIsLoop = Boolean(identity?.isLoop)
    const targetLoopEndSec = targetIsLoop ? Number(identity?.loopEndSec || 0) : 0
    const memoryCue = Array.isArray(song.memoryCues)
      ? song.memoryCues.find((item) => {
          if (engineCue) return sameEngineMemoryCueAddress(item.engineCue, engineCue)
          if (Math.abs(item.sec - sec) > 0.0005) return false
          if (!hasIdentity) return true
          const itemIsLoop = Boolean(item.isLoop) && Number(item.loopEndSec) > item.sec + 0.0001
          if (itemIsLoop !== targetIsLoop) return false
          return !targetIsLoop || Math.abs((item.loopEndSec || 0) - targetLoopEndSec) <= 0.0005
        })
      : null
    if (!memoryCue) return
    await params.handleDeckMemoryCueRecall(deck, memoryCue)
  }

  const handleSongMemoryCuesUpdated = (_event: unknown, payload: SongMemoryCuePayload) => {
    const payloadPath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
    if (payloadPath) {
      const pending = writeQueues.get(payload?.setItemId || rendererFilePathKey(payloadPath))
      if (pending && pending.pendingCount > 0) return
    }

    const topSong = params.resolveDeckSong('top')
    if (topSong) {
      const nextTopSong = mergeHorizontalBrowseSongWithMemoryCues(topSong, payload)
      if (nextTopSong !== topSong) {
        params.setDeckSong('top', nextTopSong)
      }
    }

    const bottomSong = params.resolveDeckSong('bottom')
    if (bottomSong) {
      const nextBottomSong = mergeHorizontalBrowseSongWithMemoryCues(bottomSong, payload)
      if (nextBottomSong !== bottomSong) {
        params.setDeckSong('bottom', nextBottomSong)
      }
    }
  }

  return {
    handleDeckActiveLoop,
    handleDeckMemoryCueCreate,
    handleDeckMemoryCueDelete,
    handleDeckMemoryCueRecallPress,
    handleSongMemoryCuesUpdated
  }
}
