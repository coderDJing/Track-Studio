import { createHash, randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { resolveMainWorkerPath } from '../workerPath'
import { ipcMain } from 'electron'
import {
  buildSetAutoOrderPlans,
  toSetAutoOrderSong,
  isSetAutoOrderView,
  type SetAutoOrderPlans,
  SET_AUTO_ORDER_MODES,
  type SetAutoOrderRequest,
  type SetAutoOrderResult,
  type SetAutoOrderSong,
  type SetAutoOrderUndo
} from '../../shared/setAutoOrder'
import { normalizeSetOrderBlocks, type SetOrderBlock } from '../../shared/setOrderBlocks'
import { mainFilePathKey } from '../filePathComparison'
import { isNeteasePendingPath } from '../../shared/netease'
import { isQqPendingPath } from '../../shared/qqMusic'
import { resolveSetItemAbsPath } from '../services/setCustody'
import { decodeSetTransition } from '../services/setTransitionAudition'
import type { ISongInfo } from '../../types/globals'
import { loadLibraryNodes } from '../libraryTreeDb'
import { log } from '../log'
import {
  listSetItemsByPlaylist,
  commitSetAutoOrder,
  loadSetAutoOrderView,
  storeSetAutoOrderView,
  editSetOrderBlocks,
  readStoredSetOrderBlocks,
  sameSetOrderBlocks
} from '../setListDb'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import store from '../store'

const isSameOrder = (a: readonly string[], b: readonly unknown[]) =>
  a.length === b.length && a.every((id, index) => id === b[index])

const receiptDigest = (undo: SetAutoOrderUndo) =>
  createHash('sha256').update(JSON.stringify(undo)).digest('hex')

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
  // 每个 SET 仅记最后一次应用的回执摘要。曲序和锁块由窗口带回，重开预览不影响撤销。
  const receipts = new Map<string, { owner: WeakRef<Electron.WebContents>; digest: string }>()
  // Retain one authoritative preview. On apply the exact load must still match it.
  const previews = new WeakMap<
    Electron.WebContents,
    {
      databaseDir: string
      playlistUuid: string
      inputs?: string
      plans?: SetAutoOrderPlans
      auditionFiles?: Map<string, string>
      audition?: AbortController
    }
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
        const previousPreview = previews.get(_event.sender)
        if (payload.action === 'cancel-audition') {
          if (previousPreview?.playlistUuid === playlistUuid) previousPreview.audition?.abort()
          return { status: 'cancelled' }
        }
        assertLibraryMergeMutationAllowed()
        if (!databaseDir || !isSet()) return { status: 'conflict' }
        previousPreview?.audition?.abort()
        if (payload.action === 'audition') {
          if (
            previousPreview?.databaseDir !== databaseDir ||
            previousPreview.playlistUuid !== playlistUuid ||
            !previousPreview.auditionFiles
          )
            return { status: 'conflict' }
          // 只按本窗口已预览的 SET 条目取文件，渲染进程不提供磁盘路径。
          const { fromId, toId } = payload
          const from = previousPreview.auditionFiles.get(fromId)
          const to = previousPreview.auditionFiles.get(toId)
          if (!from || !to || fromId === toId) return { status: 'rejected' }
          const stillCurrent = () => {
            if (previews.get(_event.sender) !== previousPreview || !isSet()) return false
            const items = listSetItemsByPlaylist(playlistUuid)
            return (
              items.some(
                (item) =>
                  item.id === fromId && mainFilePathKey(item.filePath) === mainFilePathKey(from)
              ) &&
              items.some(
                (item) => item.id === toId && mainFilePathKey(item.filePath) === mainFilePathKey(to)
              )
            )
          }
          if (!stillCurrent()) return { status: 'conflict' }
          const controller = new AbortController()
          previousPreview.audition = controller
          const cancel = () => controller.abort()
          _event.sender.once('destroyed', cancel)
          try {
            const clips = await decodeSetTransition(
              resolveSetItemAbsPath(from),
              resolveSetItemAbsPath(to),
              controller.signal
            )
            if (controller.signal.aborted) return { status: 'cancelled' }
            return stillCurrent() ? { status: 'audition', clips } : { status: 'conflict' }
          } catch (error) {
            if (controller.signal.aborted) return { status: 'cancelled' }
            throw error
          } finally {
            _event.sender.removeListener('destroyed', cancel)
            if (previousPreview.audition === controller) previousPreview.audition = undefined
          }
        }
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
        const receiptKey = JSON.stringify([databaseDir, playlistUuid])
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
          receipts.delete(receiptKey)
          return { status: 'blocks-updated', blocks }
        }
        const session = { databaseDir, playlistUuid }
        if (payload.action === 'preview') previews.set(_event.sender, session)
        const before = listSetItemsByPlaylist(playlistUuid, { requireComplete: true })
        const fileKeys = before.map((item) => mainFilePathKey(item.filePath))
        if ('view' in payload && payload.view !== undefined && !isSetAutoOrderView(payload.view))
          return { status: 'failed' }
        const previousIds = before.map((item) => item.id)
        const receipt = receipts.get(receiptKey)
        if (payload.action === 'undo') {
          const { undo } = payload
          if (
            !receipt ||
            receipt.owner.deref() !== _event.sender ||
            !Array.isArray(undo?.orderedIds) ||
            !Array.isArray(undo?.previousIds) ||
            !Array.isArray(undo.orderedBlocks) ||
            !Array.isArray(undo.previousBlocks) ||
            !isSameOrder(previousIds, undo.orderedIds) ||
            !isSameMembers(previousIds, undo.previousIds) ||
            receipt.digest !== receiptDigest(undo)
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
          song.setItemId ? [toSetAutoOrderSong(song, song.setItemId)] : []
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
        const current = listSetItemsByPlaylist(playlistUuid, { requireComplete: true })
        if (
          current.length !== before.length ||
          current.some(
            (item, index) =>
              item.id !== before[index].id || mainFilePathKey(item.filePath) !== fileKeys[index]
          )
        ) {
          return { status: 'conflict' }
        }
        if (payload.action === 'undo') {
          if (receipts.get(receiptKey) !== receipt) return { status: 'conflict' }
          assertLibraryMergeMutationAllowed()
          const status = commitSetAutoOrder(
            playlistUuid,
            {
              previousIds,
              orderedIds: payload.undo.previousIds,
              previousBlocks: payload.undo.orderedBlocks,
              orderedBlocks: payload.undo.previousBlocks
            },
            payload.view
          )
          if (status !== 'committed') return { status }
          receipts.delete(receiptKey)
          return { status: 'restored' }
        }
        const storedBlocks = readStoredSetOrderBlocks(playlistUuid)
        const blocks = normalizeSetOrderBlocks(previousIds, storedBlocks)
        const inputs = JSON.stringify([databaseDir, playlistUuid, fileKeys, songs, storedBlocks])
        if (payload.action === 'preview') {
          const plans =
            previousPreview?.inputs === inputs && previousPreview.plans
              ? previousPreview.plans
              : await calculatePlans(songs, blocks)
          const auditionFiles = new Map<string, string>()
          for (const [index, item] of before.entries()) {
            if (
              songs[index].fileMissing ||
              songs[index].neteasePendingDownload ||
              isQqPendingPath(item.filePath) ||
              isNeteasePendingPath(item.filePath)
            )
              continue
            auditionFiles.set(item.id, item.filePath)
          }
          Object.assign(session, { inputs, plans, auditionFiles })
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
        if (!SET_AUTO_ORDER_MODES.includes(payload.mode)) return { status: 'failed' }
        const orderedIds = payload.order.orderedIds
        if (
          !Array.isArray(orderedIds) ||
          orderedIds.some((id) => typeof id !== 'string') ||
          !isSameMembers(previousIds, orderedIds)
        ) {
          return { status: 'conflict' }
        }
        if (payload.blocks !== undefined && !Array.isArray(payload.blocks))
          return { status: 'failed' }
        const orderedBlocks = normalizeSetOrderBlocks(orderedIds, payload.blocks ?? blocks)
        if (
          (payload.blocks && orderedBlocks.length !== payload.blocks.length) ||
          new Set(orderedBlocks.map((block) => block.id)).size !== orderedBlocks.length
        ) {
          return { status: 'failed' }
        }
        if (isSameOrder(previousIds, orderedIds) && sameSetOrderBlocks(blocks, orderedBlocks))
          return { status: 'unchanged' }
        const undo: SetAutoOrderUndo = {
          receiptId: randomUUID(),
          previousIds,
          orderedIds,
          previousBlocks: blocks,
          orderedBlocks
        }
        const digest = receiptDigest(undo)
        assertLibraryMergeMutationAllowed()
        // 对照预览时的磁盘记录提交，撤销只恢复当时有效的锁块。
        const status = commitSetAutoOrder(
          playlistUuid,
          { ...undo, previousBlocks: storedBlocks },
          payload.view
        )
        if (status !== 'committed') return { status }
        receipts.set(receiptKey, { owner: new WeakRef(_event.sender), digest })
        return { status: 'ordered', undo }
      } catch (error) {
        log.error('[setList] auto-order failed', error)
        return { status: 'failed' }
      }
    }
  )
}
