import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { getCurrentScope, onScopeDispose, reactive, ref, watch } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type {
  HorizontalBrowseDeckKey,
  HorizontalBrowseTransportDeckSnapshot
} from '@shared/horizontalBrowseTransport'

type DeckKey = HorizontalBrowseDeckKey

type Params = {
  editMode: () => boolean
  resolveDeckSong: (deck: DeckKey) => ISongInfo | null
  resolveDeckSnapshot: (deck: DeckKey) => HorizontalBrowseTransportDeckSnapshot
  resolveLeaderDeck: () => string | null | undefined
  touchDeckInteraction: (deck: DeckKey) => void
  activateMaster: (deck: DeckKey, isCurrent: () => boolean) => Promise<unknown>
  activateBeatSync: (deck: DeckKey, desired: boolean, isCurrent: () => boolean) => Promise<unknown>
}

const otherDeck = (deck: DeckKey): DeckKey => (deck === 'top' ? 'bottom' : 'top')

export const useHorizontalBrowseDeckPreselection = (params: Params) => {
  const pendingMasterDeck = ref<DeckKey | null>(null)
  const failedMasterDeck = ref<DeckKey | null>(null)
  const pendingBeatSync = reactive<Record<DeckKey, boolean>>({ top: false, bottom: false })
  type SyncRequest = { desired: boolean; task: Promise<void> }
  const applyingBeatSync: Record<DeckKey, SyncRequest | null> = { top: null, bottom: null }
  let disposed = false
  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true
    })
  }
  // 先使旧曲目的异步操作失效。默认预选仍由加载状态的 watcher 在新组合准备好后兑现。
  watch(
    [
      () => params.resolveDeckSong('top')?.filePath,
      () => params.resolveDeckSong('bottom')?.filePath
    ],
    ([top, bottom], [previousTop, previousBottom]) => {
      const topChanged = !sameRendererFilePath(top, previousTop)
      const bottomChanged = !sameRendererFilePath(bottom, previousBottom)
      if (topChanged || (bottomChanged && applyingBeatSync.top?.desired))
        applyingBeatSync.top = null
      if (bottomChanged || (topChanged && applyingBeatSync.bottom?.desired))
        applyingBeatSync.bottom = null
      if (
        (topChanged && failedMasterDeck.value === 'top') ||
        (bottomChanged && failedMasterDeck.value === 'bottom')
      ) {
        failedMasterDeck.value = null
      }
    },
    { flush: 'sync' }
  )
  let masterRevision = 0
  let masterOperation: Promise<void> = Promise.resolve()
  let masterOperationRunning = false
  let priorMasterDeck: DeckKey | null = null
  let queuedMasterRevision: number | null = null
  let pendingMasterSongPath = ''
  let masterDecodeSeen = false

  const queueMasterActivation = (deck: DeckKey, revision: number) => {
    const path = params.resolveDeckSong(deck)?.filePath
    const isCurrent = () =>
      !disposed &&
      revision === masterRevision &&
      sameRendererFilePath(path, params.resolveDeckSong(deck)?.filePath)
    masterOperation = masterOperation
      .catch(() => {})
      .then(async () => {
        if (!isCurrent()) return
        masterOperationRunning = true
        try {
          await params.activateMaster(deck, isCurrent)
          if (!isCurrent()) return
          if (params.resolveLeaderDeck() !== deck) {
            throw new Error(`Master selection did not activate for ${deck}`)
          }
          if (revision === masterRevision && pendingMasterDeck.value === deck) {
            pendingMasterDeck.value = null
          }
        } catch (error) {
          if (!isCurrent()) return
          failedMasterDeck.value = deck
          console.error('[horizontal-browse] select Master failed', error)
        } finally {
          masterOperationRunning = false
        }
      })
    return masterOperation
  }

  const toggleDeckMaster = async (deck: DeckKey): Promise<void> => {
    params.touchDeckInteraction(deck)
    const song = params.resolveDeckSong(deck)
    const loaded = params.resolveDeckSnapshot(deck).loaded
    if (pendingMasterDeck.value === deck && (!song || !loaded)) {
      pendingMasterDeck.value = null
      failedMasterDeck.value = null
      const revision = ++masterRevision
      if (masterOperationRunning && priorMasterDeck) {
        void queueMasterActivation(priorMasterDeck, revision)
      }
      priorMasterDeck = null
      return
    }
    const revision = ++masterRevision
    failedMasterDeck.value = null
    if (!song || !loaded) {
      const current = params.resolveLeaderDeck()
      priorMasterDeck = current === 'top' || current === 'bottom' ? current : null
      pendingMasterDeck.value = deck
      pendingMasterSongPath = String(song?.filePath || '')
      masterDecodeSeen = false
      return
    }
    pendingMasterDeck.value = null
    priorMasterDeck = null
    await queueMasterActivation(deck, revision)
  }

  // 同一轨只允许一个操作在途。快照、音频命令或画面提交期间再次点击，只更新最终目标。
  const requestBeatSync = (deck: DeckKey, desired: boolean): Promise<void> => {
    const applying = applyingBeatSync[deck]
    if (applying) {
      applying.desired = desired
      return applying.task
    }
    const request: SyncRequest = { desired, task: Promise.resolve() }
    applyingBeatSync[deck] = request
    const isCurrent = () => !disposed && applyingBeatSync[deck] === request
    request.task = (async () => {
      try {
        while (isCurrent() && params.resolveDeckSnapshot(deck).syncEnabled !== request.desired) {
          const target = request.desired
          await params.activateBeatSync(
            deck,
            target,
            () => isCurrent() && target === request.desired
          )
          if (target === request.desired) break
        }
        if (isCurrent()) {
          const snapshot = params.resolveDeckSnapshot(deck)
          const reference = params.resolveDeckSnapshot(otherDeck(deck))
          if (
            snapshot.syncEnabled ||
            (request.desired &&
              pendingBeatSync[deck] &&
              snapshot.loaded &&
              reference.loaded &&
              snapshot.bpm > 0 &&
              reference.bpm > 0)
          ) {
            pendingBeatSync[deck] = false
          }
        }
      } catch (error) {
        if (isCurrent()) pendingBeatSync[deck] = false
        throw error
      } finally {
        if (applyingBeatSync[deck] === request) applyingBeatSync[deck] = null
      }
    })()
    return request.task
  }

  const triggerDeckBeatSync = async (deck: DeckKey): Promise<void> => {
    const applying = applyingBeatSync[deck]
    const snapshot = params.resolveDeckSnapshot(deck)
    const enabled = snapshot.syncEnabled
    if (pendingBeatSync[deck]) {
      pendingBeatSync[deck] = false
      if (applying || enabled) await requestBeatSync(deck, false)
      return
    }
    const song = params.resolveDeckSong(deck)
    if (!applying && !enabled && song && snapshot.decoding && !snapshot.loaded) {
      params.touchDeckInteraction(deck)
      pendingBeatSync[deck] = true
      return
    }
    if (applying || song || enabled) {
      await requestBeatSync(deck, !(applying?.desired ?? enabled))
      return
    }
    params.touchDeckInteraction(deck)
    pendingBeatSync[deck] = true
  }

  const tryActivatePendingBeatSync = (deck: DeckKey) => {
    if (!pendingBeatSync[deck] || applyingBeatSync[deck]) return
    const song = params.resolveDeckSong(deck)
    const snapshot = params.resolveDeckSnapshot(deck)
    const reference = params.resolveDeckSnapshot(otherDeck(deck))
    if (!song || !snapshot.loaded || !reference.loaded) return
    if (snapshot.syncEnabled) {
      pendingBeatSync[deck] = false
      return
    }
    if (!(snapshot.bpm > 0) || !(reference.bpm > 0)) return
    void requestBeatSync(deck, true).catch((error) =>
      console.error('[horizontal-browse] preselected Beat Sync failed', error)
    )
  }

  // 播放头和 BPM 可能在同一条快照里刚刚就绪，播放请求无需等下一轮 watch。
  const prepareBeatSyncForPlay = (deck: DeckKey) => {
    tryActivatePendingBeatSync(deck)
    return applyingBeatSync[deck]?.task
  }

  watch(
    () => [
      pendingMasterDeck.value,
      params.resolveDeckSong('top')?.filePath,
      params.resolveDeckSong('bottom')?.filePath,
      params.resolveDeckSnapshot('top').loaded,
      params.resolveDeckSnapshot('bottom').loaded,
      params.resolveDeckSnapshot('top').decoding,
      params.resolveDeckSnapshot('bottom').decoding,
      params.resolveDeckSnapshot('top').bpm,
      params.resolveDeckSnapshot('bottom').bpm,
      pendingBeatSync.top,
      pendingBeatSync.bottom
    ],
    () => {
      const master = pendingMasterDeck.value
      if (master) {
        const songPath = String(params.resolveDeckSong(master)?.filePath || '')
        const snapshot = params.resolveDeckSnapshot(master)
        if (!sameRendererFilePath(songPath, pendingMasterSongPath)) {
          ++masterRevision
          pendingMasterSongPath = songPath
          masterDecodeSeen = false
          failedMasterDeck.value = null
        }
        if (songPath && snapshot.decoding) {
          masterDecodeSeen = true
          failedMasterDeck.value = null
        } else if (songPath && masterDecodeSeen && !snapshot.loaded) {
          masterDecodeSeen = false
          failedMasterDeck.value = master
        }
      }
      if (
        master &&
        failedMasterDeck.value !== master &&
        params.resolveDeckSong(master) &&
        params.resolveDeckSnapshot(master).loaded &&
        queuedMasterRevision !== masterRevision
      ) {
        const revision = masterRevision
        queuedMasterRevision = revision
        void queueMasterActivation(master, revision).finally(() => {
          if (queuedMasterRevision === revision) queuedMasterRevision = null
        })
      }
      tryActivatePendingBeatSync('top')
      tryActivatePendingBeatSync('bottom')
    }
  )

  const clearPending = () => {
    ++masterRevision
    pendingMasterDeck.value = null
    failedMasterDeck.value = null
    for (const deck of ['top', 'bottom'] as const) {
      const applying = applyingBeatSync[deck]
      if (applying && pendingBeatSync[deck]) applying.desired = false
      pendingBeatSync[deck] = false
    }
  }

  // 进入双轨模式时两轨 Beat Sync 默认开启：复用 pending 机制，等两轨都加载完成并有 BPM
  // 后按手动点击的同一路径激活（允许对齐）；已开启的轨道不再重复请求。
  const requestDefaultBeatSync = () => {
    for (const deck of ['top', 'bottom'] as const) {
      const applying = applyingBeatSync[deck]
      if (applying) applying.desired = true
      if (params.resolveDeckSnapshot(deck).syncEnabled || pendingBeatSync[deck]) continue
      pendingBeatSync[deck] = true
    }
  }

  watch(
    params.editMode,
    (editMode) => {
      if (editMode) {
        clearPending()
        return
      }
      requestDefaultBeatSync()
    },
    { immediate: true }
  )

  return {
    pendingMasterDeck,
    failedMasterDeck,
    pendingBeatSync,
    prepareBeatSyncForPlay,
    toggleDeckMaster,
    triggerDeckBeatSync
  }
}
