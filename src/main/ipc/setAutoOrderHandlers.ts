import { Worker } from 'node:worker_threads'
import { resolveMainWorkerPath } from '../workerPath'
import { ipcMain } from 'electron'
import {
  buildSetAutoOrderPlans,
  isSetAutoOrderView,
  type SetAutoOrderPlans,
  SET_AUTO_ORDER_MODES,
  type SetAutoOrderRequest,
  type SetAutoOrderResult,
  type SetAutoOrderSong
} from '../../shared/setAutoOrder'
import type { SetOrderBlock } from '../../shared/setOrderBlocks'
import { summarizeSongBeatGridV2Bpm } from '../../shared/songBeatGridMapV2'
import { normalizeFilePathForComparison } from '../../shared/filePathComparison'
import type { ISongInfo } from '../../types/globals'
import { loadLibraryNodes } from '../libraryTreeDb'
import { log } from '../log'
import {
  listSetItemsByPlaylist,
  reorderSetPlaylistItems,
  loadSetAutoOrderView,
  storeSetAutoOrderView,
  editSetOrderBlocks,
  loadSetOrderBlocks
} from '../setListDb'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import store from '../store'

const isSameOrder = (a: readonly string[], b: readonly unknown[]) =>
  a.length === b.length && a.every((id, index) => id === b[index])

const toPreviewTrack = (song: ISongInfo, setItemId: string): SetAutoOrderSong => {
  const tempo = summarizeSongBeatGridV2Bpm(song.beatGridMap, song.bpm)
  return {
    setItemId,
    title: song.title || song.fileName,
    artist: song.artist,
    genre: song.genre,
    bpm: tempo.isDynamic ? undefined : tempo.values[0],
    dynamicBpms: tempo.isDynamic ? tempo.values : undefined,
    bpmDisplay: tempo.displayText,
    key: song.key,
    energyScore: song.energyScore,
    energyAlgorithmVersion: song.energyAlgorithmVersion,
    energyAnalysis:
      song.energyAnalysis && song.energyAnalysis.version === song.energyAlgorithmVersion
        ? {
            highEnergyCoverageScore: song.energyAnalysis.highEnergyCoverageScore,
            drivingScore: song.energyAnalysis.drivingScore
          }
        : undefined,
    energySourceGridSignature: song.energySourceGridSignature,
    beatGridMap: song.beatGridMap && { signature: song.beatGridMap.signature },
    fileMissing: song.fileMissing,
    neteasePendingDownload: song.neteasePendingDownload
  }
}

function calculatePlans(
  songs: SetAutoOrderSong[],
  blocks: SetOrderBlock[]
): Promise<SetAutoOrderPlans> {
  if (songs.length <= 9) return Promise.resolve(buildSetAutoOrderPlans(songs, blocks))
  return new Promise((resolve, reject) => {
    const worker = new Worker(resolveMainWorkerPath(__dirname, 'setAutoOrderWorker.js'), {
      workerData: { songs, blocks }
    })
    worker.once('message', resolve)
    worker.once('error', reject)
    worker.once('exit', (code) =>
      reject(new Error(`SET ordering worker exited before returning a plan (${code})`))
    )
  })
}

export function registerSetAutoOrderHandlers(
  loadSetSongs: (uuid: string, persistSnapshot: false) => Promise<{ scanData: ISongInfo[] }>
) {
  // Retain one authoritative preview. On apply the exact load must still match it.
  const previews = new WeakMap<
    Electron.WebContents,
    { databaseDir: string; playlistUuid: string; inputs?: string; plans?: SetAutoOrderPlans }
  >()
  ipcMain.handle(
    'setList:auto-order',
    async (_event, payload: SetAutoOrderRequest | undefined): Promise<SetAutoOrderResult> => {
      if (!payload || typeof payload.playlistUuid !== 'string') return { status: 'failed' }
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
            undo.previousIds[0] !== previousIds[0] ||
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
          const plans =
            previousPreview?.inputs === inputs && previousPreview.plans
              ? previousPreview.plans
              : await calculatePlans(songs, blocks)
          Object.assign(session, { inputs, plans })
          if (!isSet()) return { status: 'conflict' }
          return {
            status: 'preview',
            tracks: songs,
            plans,
            blocks,
            savedView: loadSetAutoOrderView(playlistUuid)
          }
        }
        if (
          previousPreview?.inputs !== inputs ||
          !previousPreview.plans ||
          previews.get(_event.sender) !== previousPreview
        )
          return { status: 'conflict' }
        const orderedIds = previousPreview.plans.modes[payload.mode].orderedIds
        if (!isSameOrder(orderedIds, payload.order.orderedIds)) return { status: 'conflict' }
        if (isSameOrder(previousIds, orderedIds)) return { status: 'unchanged' }
        assertLibraryMergeMutationAllowed()
        if (!reorderSetPlaylistItems(playlistUuid, orderedIds, previousIds, payload.view))
          return { status: 'failed' }
        return { status: 'ordered', undo: { previousIds, orderedIds } }
      } catch (error) {
        log.error('[setList] auto-order failed', error)
        return { status: 'failed' }
      }
    }
  )
}
