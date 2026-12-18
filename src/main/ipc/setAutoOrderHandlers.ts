import { Worker } from 'node:worker_threads'
import { resolveMainWorkerPath } from '../workerPath'
import { ipcMain } from 'electron'
import {
  DEFAULT_SET_AUTO_ORDER_PRIORITY,
  SET_AUTO_ORDER_MODES,
  buildSetAutoOrderPlans,
  isSetAutoOrderHarmonyOption,
  isSetAutoOrderPriority,
  isSetAutoOrderView,
  type SetAutoOrderOptions,
  type SetAutoOrderPlans,
  type SetAutoOrderRequest,
  type SetAutoOrderResult,
  type SetAutoOrderSong
} from '../../shared/setAutoOrder'
import { normalizeSetOrderBlocks, type SetOrderBlock } from '../../shared/setOrderBlocks'
import { summarizeSongBeatGridV2Bpm } from '../../shared/songBeatGridMapV2'
import { hasUsableSongEnergyAnalysis } from '../../shared/songEnergy'
import { normalizeFilePathForComparison } from '../../shared/filePathComparison'
import type { ISongInfo } from '../../types/globals'
import { loadLibraryNodes } from '../libraryTreeDb'
import { log } from '../log'
import {
  editSetOrderBlocks,
  listSetItemsByPlaylist,
  loadSetAutoOrderView,
  loadSetOrderBlocks,
  reorderSetPlaylistItems,
  storeSetAutoOrderView,
  storeSetOrderBlocks
} from '../setListDb'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import store from '../store'

const isSameOrder = (a: readonly string[], b: readonly unknown[]) =>
  a.length === b.length && a.every((id, index) => id === b[index])

const isSameMembers = (a: readonly string[], b: readonly unknown[]) => {
  if (a.length !== b.length) return false
  const counts = new Map<string, number>()
  for (const id of a) counts.set(id, (counts.get(id) || 0) + 1)
  for (const id of b) {
    if (typeof id !== 'string') return false
    const next = (counts.get(id) || 0) - 1
    if (next < 0) return false
    counts.set(id, next)
  }
  return [...counts.values()].every((count) => count === 0)
}

const parseDurationSeconds = (duration: unknown): number | undefined => {
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) return duration
  if (typeof duration !== 'string') return undefined
  const parts = duration
    .trim()
    .split(':')
    .map((part) => Number(part))
  if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
    return undefined
  }
  const total = parts.reduce((acc, value) => acc * 60 + value, 0)
  return total > 0 ? total : undefined
}

const toPreviewTrack = (song: ISongInfo, setItemId: string): SetAutoOrderSong => {
  const tempo = summarizeSongBeatGridV2Bpm(song.beatGridMap, song.bpm)
  const durationSec = parseDurationSeconds(song.duration)
  return {
    setItemId,
    title: song.title || song.fileName,
    artist: song.artist,
    genre: song.genre,
    ...(durationSec !== undefined ? { durationSec } : {}),
    bpm: tempo.isDynamic ? undefined : tempo.values[0],
    dynamicBpms: tempo.isDynamic ? tempo.values : undefined,
    bpmDisplay: tempo.displayText,
    key: song.key,
    energyScore: hasUsableSongEnergyAnalysis(song) ? song.energyScore : undefined,
    energyAlgorithmVersion: hasUsableSongEnergyAnalysis(song)
      ? song.energyAlgorithmVersion
      : undefined,
    energyAnalysis:
      hasUsableSongEnergyAnalysis(song) &&
      song.energyAnalysis &&
      song.energyAnalysis.version === song.energyAlgorithmVersion
        ? {
            highEnergyCoverageScore: song.energyAnalysis.highEnergyCoverageScore,
            drivingScore: song.energyAnalysis.drivingScore,
            ...(song.energyAnalysis.energyCurve
              ? { energyCurve: song.energyAnalysis.energyCurve }
              : {})
          }
        : undefined,
    energySourceGridSignature: song.energySourceGridSignature,
    beatGridMap: song.beatGridMap && {
      signature: song.beatGridMap.signature,
      clips: song.beatGridMap.clips.map((clip) => ({
        startSec: clip.startSec,
        bpm: clip.bpm
      }))
    },
    fileMissing: song.fileMissing,
    neteasePendingDownload: song.neteasePendingDownload
  }
}

const activeWorkers = new WeakMap<Electron.WebContents, { worker: Worker; cancel: () => void }>()
const destroyedSenders = new WeakSet<Electron.WebContents>()

const terminateActiveWorker = (sender: Electron.WebContents) => {
  const current = activeWorkers.get(sender)
  if (!current) return
  activeWorkers.delete(sender)
  current.cancel()
}

const isValidBlockPayload = (value: unknown): value is SetOrderBlock[] =>
  Array.isArray(value) &&
  value.every(
    (block) =>
      block &&
      typeof block === 'object' &&
      typeof (block as SetOrderBlock).id === 'string' &&
      Array.isArray((block as SetOrderBlock).itemIds) &&
      (block as SetOrderBlock).itemIds.every((id) => typeof id === 'string')
  )

function calculatePlans(
  sender: Electron.WebContents,
  songs: SetAutoOrderSong[],
  blocks: SetOrderBlock[],
  options: SetAutoOrderOptions
): Promise<SetAutoOrderPlans | null> {
  terminateActiveWorker(sender)
  if (songs.length <= 9) return Promise.resolve(buildSetAutoOrderPlans(songs, blocks, options))
  if (!destroyedSenders.has(sender) && typeof sender.once === 'function') {
    destroyedSenders.add(sender)
    sender.once('destroyed', () => terminateActiveWorker(sender))
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(resolveMainWorkerPath(__dirname, 'setAutoOrderWorker.js'), {
      workerData: { songs, blocks, options }
    })
    let settled = false
    const clearIfCurrent = () => {
      if (activeWorkers.get(sender)?.worker === worker) activeWorkers.delete(sender)
    }
    const cancel = () => {
      if (settled) return
      settled = true
      void worker.terminate().catch(() => {})
      resolve(null)
    }
    activeWorkers.set(sender, { worker, cancel })
    worker.once('message', (plans: SetAutoOrderPlans) => {
      clearIfCurrent()
      if (settled) return
      settled = true
      resolve(plans)
    })
    worker.once('error', (error) => {
      clearIfCurrent()
      if (settled) return
      settled = true
      reject(error)
    })
    worker.once('exit', (code) => {
      clearIfCurrent()
      if (settled) return
      settled = true
      reject(new Error(`SET ordering worker exited before returning a plan (${code})`))
    })
  })
}

export function registerSetAutoOrderHandlers(
  loadSetSongs: (uuid: string, persistSnapshot: false) => Promise<{ scanData: ISongInfo[] }>
) {
  // Retain one authoritative preview. On apply the exact load must still match it.
  const previews = new WeakMap<
    Electron.WebContents,
    {
      databaseDir: string
      playlistUuid: string
      inputs?: string
      planCacheKey?: string
      plans?: SetAutoOrderPlans
    }
  >()
  ipcMain.handle(
    'setList:auto-order',
    async (_event, payload: SetAutoOrderRequest | undefined): Promise<SetAutoOrderResult> => {
      if (!payload || typeof payload.playlistUuid !== 'string') return { status: 'failed' }
      if (payload.action === 'cancel-preview') {
        terminateActiveWorker(_event.sender)
        return { status: 'canceled' }
      }
      const { playlistUuid } = payload
      const databaseDir = store.databaseDir
      const isSet = () =>
        databaseDir === store.databaseDir &&
        loadLibraryNodes(databaseDir)?.some(
          (node) => node.uuid === playlistUuid && node.nodeType === 'setList'
        )
      try {
        assertLibraryMergeMutationAllowed()
        if (!databaseDir || !isSet()) return { status: 'conflict' }
        const previousPreview = previews.get(_event.sender)
        if (payload.action === 'remember-view') {
          if (
            previousPreview?.databaseDir !== databaseDir ||
            previousPreview.playlistUuid !== playlistUuid ||
            !previousPreview.plans ||
            !isSetAutoOrderView(payload.view)
          )
            return { status: 'conflict' }
          storeSetAutoOrderView(playlistUuid, payload.view)
          return { status: 'remembered' }
        }
        if (payload.action === 'set-blocks') {
          if (
            (payload.op !== 'lock' && payload.op !== 'unlock') ||
            !Array.isArray(payload.itemIds) ||
            payload.itemIds.some((id) => typeof id !== 'string')
          ) {
            return { status: 'failed' }
          }
          const blocks = editSetOrderBlocks(playlistUuid, payload.op, payload.itemIds)
          if (!blocks) return { status: 'rejected' }
          previews.delete(_event.sender)
          return { status: 'blocks-updated', blocks }
        }
        if (
          payload.action === 'preview' &&
          ((payload.options !== undefined &&
            (!payload.options ||
              typeof payload.options !== 'object' ||
              (payload.options.priority !== undefined &&
                !isSetAutoOrderPriority(payload.options.priority)) ||
              (payload.options.keepFirst !== undefined &&
                typeof payload.options.keepFirst !== 'boolean') ||
              (payload.options.keepLast !== undefined &&
                typeof payload.options.keepLast !== 'boolean') ||
              (payload.options.harmonyMode !== undefined &&
                !isSetAutoOrderHarmonyOption(payload.options.harmonyMode)))) ||
            (payload.draftBlocks !== undefined && !isValidBlockPayload(payload.draftBlocks)))
        ) {
          return { status: 'failed' }
        }
        if (
          payload.action === 'apply' &&
          ((payload.priority !== undefined && !isSetAutoOrderPriority(payload.priority)) ||
            (payload.keepFirst !== undefined && typeof payload.keepFirst !== 'boolean') ||
            (payload.keepLast !== undefined && typeof payload.keepLast !== 'boolean'))
        ) {
          return { status: 'failed' }
        }
        const session = { databaseDir, playlistUuid }
        if (payload.action === 'preview') previews.set(_event.sender, session)
        const before = listSetItemsByPlaylist(playlistUuid)
        const fileKeys = before.map((item) =>
          normalizeFilePathForComparison(item.filePath, process.platform === 'win32')
        )
        if ('view' in payload && payload.view !== undefined && !isSetAutoOrderView(payload.view))
          return { status: 'failed' }
        const previousIds = before.map((item) => item.id)
        if (payload.action === 'undo') {
          const { undo } = payload
          if (
            !Array.isArray(undo?.orderedIds) ||
            !Array.isArray(undo?.previousIds) ||
            !isSameMembers(previousIds, undo.previousIds) ||
            !isSameOrder(previousIds, undo.orderedIds)
          ) {
            return { status: 'conflict' }
          }
        } else if (payload.action !== 'preview' && payload.action !== 'apply')
          return { status: 'failed' }
        if (
          payload.action === 'apply' &&
          (!SET_AUTO_ORDER_MODES.includes(payload.mode) ||
            !Array.isArray(payload.order?.previousIds) ||
            !Array.isArray(payload.order?.orderedIds) ||
            !isSameOrder(previousIds, payload.order.previousIds))
        ) {
          return { status: 'conflict' }
        }

        const { scanData } = await loadSetSongs(playlistUuid, false)
        const songs = scanData.flatMap((song) =>
          song.setItemId ? [toPreviewTrack(song, song.setItemId)] : []
        )
        if (
          !isSameOrder(
            previousIds,
            songs.map((song) => song.setItemId)
          )
        ) {
          return { status: 'conflict' }
        }
        if (!isSet()) return { status: 'conflict' }
        const current = listSetItemsByPlaylist(playlistUuid)
        if (
          current.length !== before.length ||
          current.some(
            (item, index) =>
              item.id !== before[index].id ||
              normalizeFilePathForComparison(item.filePath, process.platform === 'win32') !==
                fileKeys[index]
          )
        ) {
          return { status: 'conflict' }
        }
        if (payload.action === 'undo') {
          assertLibraryMergeMutationAllowed()
          return {
            status: reorderSetPlaylistItems(
              playlistUuid,
              payload.undo.previousIds,
              previousIds,
              payload.view
            )
              ? 'restored'
              : 'failed'
          }
        }
        const blocks = loadSetOrderBlocks(playlistUuid)
        const inputs = JSON.stringify([databaseDir, playlistUuid, fileKeys, songs, blocks])
        if (payload.action === 'preview') {
          const savedView = loadSetAutoOrderView(playlistUuid)
          const planOptions: SetAutoOrderOptions = {
            priority:
              payload.options?.priority ?? savedView?.priority ?? DEFAULT_SET_AUTO_ORDER_PRIORITY,
            keepFirst: payload.options?.keepFirst ?? savedView?.keepFirst ?? false,
            keepLast: payload.options?.keepLast ?? savedView?.keepLast ?? false,
            harmonyMode: payload.options?.harmonyMode ?? 'auto'
          }
          const planBlocks =
            payload.draftBlocks !== undefined
              ? normalizeSetOrderBlocks(previousIds, payload.draftBlocks)
              : blocks
          const planCacheKey = JSON.stringify([
            inputs,
            planOptions.priority,
            planOptions.keepFirst,
            planOptions.keepLast,
            planOptions.harmonyMode,
            planBlocks
          ])
          const plans =
            previousPreview?.planCacheKey === planCacheKey && previousPreview.plans
              ? previousPreview.plans
              : await calculatePlans(_event.sender, songs, planBlocks, planOptions)
          if (!plans || previews.get(_event.sender) !== session) return { status: 'canceled' }
          Object.assign(session, { inputs, planCacheKey, plans })
          if (!isSet()) return { status: 'conflict' }
          return {
            status: 'preview',
            tracks: songs,
            plans,
            blocks,
            savedView
          }
        }
        if (
          previousPreview?.inputs !== inputs ||
          !previousPreview.plans ||
          previews.get(_event.sender) !== previousPreview
        )
          return { status: 'conflict' }
        if (!SET_AUTO_ORDER_MODES.includes(payload.mode)) return { status: 'failed' }
        const orderedIds = payload.order.orderedIds
        if (
          !Array.isArray(orderedIds) ||
          orderedIds.some((id) => typeof id !== 'string') ||
          !isSameMembers(previousIds, orderedIds)
        ) {
          return { status: 'conflict' }
        }
        const nextBlocks =
          payload.blocks === undefined
            ? null
            : normalizeSetOrderBlocks(
                orderedIds,
                Array.isArray(payload.blocks) ? payload.blocks : []
              )
        if (nextBlocks) {
          const allowed = new Set(orderedIds)
          if (
            nextBlocks.some(
              (block) =>
                block.itemIds.length < 2 || block.itemIds.some((itemId) => !allowed.has(itemId))
            )
          ) {
            return { status: 'failed' }
          }
        }
        const blocksUnchanged =
          nextBlocks === null ||
          JSON.stringify(nextBlocks.map((block) => block.itemIds)) ===
            JSON.stringify(blocks.map((block) => block.itemIds))
        if (isSameOrder(previousIds, orderedIds) && blocksUnchanged) {
          if (payload.view) storeSetAutoOrderView(playlistUuid, payload.view)
          return { status: 'unchanged' }
        }
        assertLibraryMergeMutationAllowed()
        if (!isSameOrder(previousIds, orderedIds)) {
          if (!reorderSetPlaylistItems(playlistUuid, orderedIds, previousIds, payload.view))
            return { status: 'failed' }
        } else if (payload.view) {
          storeSetAutoOrderView(playlistUuid, payload.view)
        }
        if (nextBlocks) storeSetOrderBlocks(playlistUuid, nextBlocks)
        return { status: 'ordered', undo: { previousIds, orderedIds } }
      } catch (error) {
        log.error('[setList] auto-order failed', error)
        return { status: 'failed' }
      }
    }
  )
}
