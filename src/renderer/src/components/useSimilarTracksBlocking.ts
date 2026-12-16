import { nextTick, ref, type Ref } from 'vue'
import { t } from '@renderer/utils/translate'
import {
  normalizeSimilarTrackText as normalizeText,
  similarTrackBlockKeys as blockKeysOfTrack
} from '@shared/similarTrackIdentity'
import type {
  ISimilarTrackBlockResult,
  ISimilarTrackBlockTarget,
  ISimilarTrackItem
} from 'src/types/globals'

export interface BlockedUndoEntry {
  track: ISimilarTrackItem
  keys: string[]
  label: string
}

export function useSimilarTracksBlocking(options: {
  shell: Readonly<Ref<HTMLElement | null>>
  getViewport: () => HTMLElement | undefined
  getPageTracks: () => ISimilarTrackItem[]
}) {
  const blockedRecommendationKeys = ref(new Set<string>())
  const blockingTrackKeys = ref(new Set<string>())
  const blockListError = ref('')
  const lastBlockedUndo = ref<BlockedUndoEntry | null>(null)
  const undoingBlock = ref(false)

  const isTrackBlocked = (track: ISimilarTrackItem): boolean =>
    blockKeysOfTrack(track).some((key) => blockedRecommendationKeys.value.has(key))

  const blockActionKey = (track: ISimilarTrackItem): string =>
    blockKeysOfTrack(track).join('|') || track.id

  const isBlockingTrack = (track: ISimilarTrackItem): boolean =>
    blockingTrackKeys.value.has(blockActionKey(track))

  const loadBlockedRecommendationKeys = async () => {
    try {
      const keys = (await window.electron.ipcRenderer.invoke(
        'similarTracks:getBlockedRecommendationKeys'
      )) as string[]
      blockedRecommendationKeys.value = new Set([
        ...blockedRecommendationKeys.value,
        ...keys.filter((key) => typeof key === 'string' && key.length > 0)
      ])
    } catch {
      blockListError.value = t('similarTracks.blockListUnavailable')
    }
  }

  const focusAdjacentAfterBlock = async (rowIndex: number) => {
    await nextTick()
    const root = options.shell.value
    if (!root) return
    const buttons = Array.from(
      root.querySelectorAll<HTMLButtonElement>('.block-recommendation-button')
    )
    if (buttons.length > 0) {
      const nextIndex = Math.min(Math.max(0, rowIndex), buttons.length - 1)
      buttons[nextIndex].focus({ preventScroll: true })
      return
    }
    const fallback =
      root.querySelector<HTMLButtonElement>('.undo-block-button') ??
      root.querySelector<HTMLButtonElement>('.filter-tab.active') ??
      (options.getViewport()?.isConnected ? options.getViewport() : null) ??
      root
    fallback?.focus({ preventScroll: true })
  }

  const blockTrackRecommendation = async (track: ISimilarTrackItem) => {
    const localKeys = blockKeysOfTrack(track)
    if (!localKeys.length) return
    const actionKey = blockActionKey(track)
    if (blockingTrackKeys.value.has(actionKey)) return

    const rowIndex = options.getPageTracks().findIndex((item) => item.id === track.id)
    const hadFocus =
      document.activeElement instanceof HTMLElement &&
      document.activeElement.matches('.block-recommendation-button:focus')
    blockListError.value = ''
    blockingTrackKeys.value = new Set(blockingTrackKeys.value).add(actionKey)
    try {
      const payload: ISimilarTrackBlockTarget = {
        title: normalizeText(track.title) || undefined,
        artist: normalizeText(track.artist) || undefined,
        album: normalizeText(track.album) || undefined,
        recordingMbid: normalizeText(track.recordingMbid) || undefined,
        sources: track.sources.filter((source) => source === 'listenbrainz' || source === 'lastfm')
      }
      const result = (await window.electron.ipcRenderer.invoke(
        'similarTracks:blockRecommendation',
        payload
      )) as ISimilarTrackBlockResult
      const addedKeys = [
        ...new Set(
          [...localKeys, ...(Array.isArray(result.keys) ? result.keys : [])].filter(
            (key): key is string => typeof key === 'string' && key.length > 0
          )
        )
      ]
      const nextKeys = new Set(blockedRecommendationKeys.value)
      for (const key of addedKeys) nextKeys.add(key)
      blockedRecommendationKeys.value = nextKeys
      const label = [normalizeText(track.title), normalizeText(track.artist)]
        .filter(Boolean)
        .join(' - ')
      lastBlockedUndo.value = {
        track,
        keys: addedKeys,
        label: label || track.title || track.artist || ''
      }
      if (hadFocus) {
        await focusAdjacentAfterBlock(rowIndex)
      }
    } catch {
      blockListError.value = t('similarTracks.blockFailed')
    } finally {
      const nextBlockingKeys = new Set(blockingTrackKeys.value)
      nextBlockingKeys.delete(actionKey)
      blockingTrackKeys.value = nextBlockingKeys
    }
  }

  const undoLastBlock = async () => {
    const entry = lastBlockedUndo.value
    if (!entry || undoingBlock.value) return
    undoingBlock.value = true
    blockListError.value = ''
    try {
      const result = (await window.electron.ipcRenderer.invoke(
        'similarTracks:unblockRecommendation',
        {
          keys: entry.keys,
          title: normalizeText(entry.track.title) || undefined,
          artist: normalizeText(entry.track.artist) || undefined,
          recordingMbid: normalizeText(entry.track.recordingMbid) || undefined
        }
      )) as { removedKeys?: string[] }
      const nextKeys = new Set(blockedRecommendationKeys.value)
      for (const key of entry.keys) nextKeys.delete(key)
      if (Array.isArray(result?.removedKeys)) {
        for (const key of result.removedKeys) nextKeys.delete(key)
      }
      blockedRecommendationKeys.value = nextKeys
      lastBlockedUndo.value = null
      await nextTick()
      options.shell.value?.focus({ preventScroll: true })
    } catch {
      blockListError.value = t('similarTracks.undoBlockFailed')
    } finally {
      undoingBlock.value = false
    }
  }

  const dismissUndoBanner = () => {
    lastBlockedUndo.value = null
    void nextTick(() => options.shell.value?.focus({ preventScroll: true }))
  }

  return {
    blockListError,
    lastBlockedUndo,
    undoingBlock,
    isTrackBlocked,
    isBlockingTrack,
    loadBlockedRecommendationKeys,
    blockTrackRecommendation,
    undoLastBlock,
    dismissUndoBanner
  }
}
