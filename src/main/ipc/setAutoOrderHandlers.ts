import { createHash, randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { resolveMainWorkerPath } from '../workerPath'
import { ipcMain } from 'electron'
import {
  DEFAULT_SET_AUTO_ORDER_PRIORITY,
  toSetAutoOrderSong as toPreviewTrack,
  SET_AUTO_ORDER_MODES,
  buildSetAutoOrderPlans,
  isSetAutoOrderHarmonyOption,
  isSetAutoOrderPriority,
  isSetAutoOrderView,
  type SetAutoOrderOptions,
  type SetAutoOrderPlans,
  type SetAutoOrderRequest,
  type SetAutoOrderResult,
  type SetAutoOrderSong,
  type SetAutoOrderUndo
} from '../../shared/setAutoOrder'
import { normalizeSetOrderBlocks, type SetOrderBlock } from '../../shared/setOrderBlocks'
import {
  buildSetBridge,
  type SetBridgeInput,
  type SetBridgePlan
} from '../../shared/setAutoOrderBridge'
import {
  bindSources,
  bridgeSourceUnchanged,
  curatedCandidates,
  prepareBridgeItems,
  setCandidates,
  undoBridge,
  writeBridge,
  type BridgeReceipt,
  type BridgeSources
} from '../services/setAutoOrderBridge'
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

export { toPreviewTrack }

const activeWorkers = new WeakMap<Electron.WebContents, { worker: Worker; cancel: () => void }>()
const destroyedSenders = new WeakSet<Electron.WebContents>()

export const terminateActiveWorker = (sender: Electron.WebContents) => {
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

export function calculatePlans(
  sender: Electron.WebContents,
  songs: SetAutoOrderSong[],
  blocks: SetOrderBlock[],
  options: SetAutoOrderOptions
): Promise<SetAutoOrderPlans | null> {
  terminateActiveWorker(sender)
  if (songs.length <= 9) return Promise.resolve(buildSetAutoOrderPlans(songs, blocks, options))
  return runWorker<SetAutoOrderPlans>(sender, { songs, blocks, options })
}

function runWorker<T extends SetAutoOrderPlans | SetBridgePlan>(
  sender: Electron.WebContents,
  workerData:
    | SetBridgeInput
    | { songs: SetAutoOrderSong[]; blocks: SetOrderBlock[]; options: SetAutoOrderOptions }
): Promise<T | null> {
  if (!destroyedSenders.has(sender) && typeof sender.once === 'function') {
    destroyedSenders.add(sender)
    sender.once('destroyed', () => terminateActiveWorker(sender))
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(resolveMainWorkerPath(__dirname, 'setAutoOrderWorker.js'), {
      workerData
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
    worker.once('message', (plans: T) => {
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
  // 每个 SET 只接受末次应用的原始回执。搭桥新增的条目只能按主进程记录删除。
  const receipts = new Map<
    string,
    { owner: WeakRef<Electron.WebContents>; digest: string; bridge?: BridgeReceipt }
  >()
  // Retain one authoritative preview. On apply the exact load must still match it.
  const previews = new WeakMap<
    Electron.WebContents,
    {
      databaseDir: string
      playlistUuid: string
      inputs?: string
      planCacheKey?: string
      plans?: SetAutoOrderPlans
      sources?: BridgeSources
      bridgePlan?: SetBridgePlan
      bridgeRequest?: object
      auditionFiles?: Map<string, string>
      audition?: AbortController
    }
  >()
  ipcMain.handle(
    'setList:auto-order',
    async (_event, payload: SetAutoOrderRequest | undefined): Promise<SetAutoOrderResult> => {
      if (!payload || typeof payload.playlistUuid !== 'string') return { status: 'failed' }
      if (payload.action === 'cancel-preview') {
        terminateActiveWorker(_event.sender)
        previews.get(_event.sender)?.audition?.abort()
        previews.delete(_event.sender)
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
          // 只按本窗口已预览的 SET 条目或精选库搭桥候选取文件，渲染进程不提供磁盘路径。
          const { fromId, toId } = payload
          const fromSource = previousPreview.sources?.get(fromId)
          const toSource = previousPreview.sources?.get(toId)
          const from = fromSource?.filePath ?? previousPreview.auditionFiles.get(fromId)
          const to = toSource?.filePath ?? previousPreview.auditionFiles.get(toId)
          if (!from || !to || fromId === toId) return { status: 'rejected' }
          const bridgeChanged = async () =>
            (fromSource && !(await bridgeSourceUnchanged(fromSource))) ||
            (toSource && !(await bridgeSourceUnchanged(toSource)))
          const stillCurrent = () => {
            if (previews.get(_event.sender) !== previousPreview || !isSet()) return false
            const items = listSetItemsByPlaylist(playlistUuid, { requireComplete: true })
            const matches = (id: string, path: string) =>
              items.some(
                (item) => item.id === id && mainFilePathKey(item.filePath) === mainFilePathKey(path)
              )
            return (
              (fromSource
                ? previousPreview.sources?.get(fromId) === fromSource
                : matches(fromId, from)) &&
              (toSource ? previousPreview.sources?.get(toId) === toSource : matches(toId, to))
            )
          }
          const controller = new AbortController()
          previousPreview.audition = controller
          const cancel = () => controller.abort()
          _event.sender.once('destroyed', cancel)
          try {
            if (((fromSource || toSource) && (await bridgeChanged())) || !stillCurrent())
              return { status: 'conflict' }
            if (controller.signal.aborted) return { status: 'cancelled' }
            const clips = await decodeSetTransition(
              resolveSetItemAbsPath(from),
              resolveSetItemAbsPath(to),
              controller.signal
            )
            if ((fromSource || toSource) && (await bridgeChanged())) return { status: 'conflict' }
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
            (payload.draftBlocks !== undefined && !isValidBlockPayload(payload.draftBlocks)) ||
            (payload.draftOrderIds !== undefined && !Array.isArray(payload.draftOrderIds)))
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
            (!receipt.bridge && !isSameMembers(previousIds, undo.previousIds)) ||
            receipt.digest !== receiptDigest(undo)
          ) {
            return { status: 'conflict' }
          }
        } else if (
          payload.action !== 'preview' &&
          payload.action !== 'apply' &&
          payload.action !== 'bridge'
        )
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
          if (!receipt || receipts.get(receiptKey) !== receipt) return { status: 'conflict' }
          assertLibraryMergeMutationAllowed()
          if (receipt.bridge) {
            if (!undoBridge(playlistUuid, receipt.bridge, payload.view))
              return { status: 'conflict' }
            receipts.delete(receiptKey)
            previews.delete(_event.sender)
            return { status: 'restored' }
          }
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
          previews.delete(_event.sender)
          return { status: 'restored' }
        }
        const storedBlocks = readStoredSetOrderBlocks(playlistUuid)
        const blocks = normalizeSetOrderBlocks(previousIds, storedBlocks)
        const inputs = JSON.stringify([databaseDir, playlistUuid, fileKeys, songs, storedBlocks])
        if (payload.action === 'preview') {
          if (previews.get(_event.sender) !== session) return { status: 'canceled' }
          const planIds = payload.draftOrderIds ?? previousIds
          if (!isSameMembers(previousIds, planIds)) return { status: 'conflict' }
          // 用户可以在拖动后的顺序里锁定片段。重算以草稿为准，应用前仍核对原始曲序。
          let planSongs = songs
          if (payload.draftOrderIds) {
            const byId = new Map(songs.map((song) => [song.setItemId, song]))
            planSongs = planIds.map((id) => byId.get(id)!)
          }
          const savedView = loadSetAutoOrderView(playlistUuid)
          const planOptions: SetAutoOrderOptions = {
            priority:
              payload.options?.priority ?? savedView?.priority ?? DEFAULT_SET_AUTO_ORDER_PRIORITY,
            keepFirst: payload.options?.keepFirst ?? savedView?.keepFirst ?? false,
            keepLast: payload.options?.keepLast ?? savedView?.keepLast ?? false,
            harmonyMode: payload.options?.harmonyMode ?? savedView?.harmonyMode ?? 'auto'
          }
          const planBlocks =
            payload.draftBlocks !== undefined
              ? normalizeSetOrderBlocks(planIds, payload.draftBlocks)
              : blocks
          const planCacheKey = JSON.stringify([
            inputs,
            planOptions.priority,
            planOptions.keepFirst,
            planOptions.keepLast,
            planOptions.harmonyMode,
            payload.draftOrderIds,
            planBlocks
          ])
          const plans =
            previousPreview?.planCacheKey === planCacheKey && previousPreview.plans
              ? previousPreview.plans
              : await calculatePlans(_event.sender, planSongs, planBlocks, planOptions)
          if (!plans || previews.get(_event.sender) !== session) return { status: 'canceled' }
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
          Object.assign(session, { inputs, planCacheKey, plans, auditionFiles })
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
        if (payload.action === 'bridge') {
          const { bridge, baseIds } = payload
          if (
            !bridge ||
            !Array.isArray(baseIds) ||
            !isSameMembers(previousIds, baseIds) ||
            !isValidBlockPayload(payload.blocks) ||
            !Array.isArray(bridge.anchorIds) ||
            !bridge.anchorIds.length ||
            new Set(bridge.anchorIds).size !== bridge.anchorIds.length ||
            bridge.anchorIds.some((id) => !baseIds.includes(id)) ||
            !['set', 'curated'].includes(bridge.source) ||
            ![1, 2, 3].includes(bridge.limit) ||
            typeof bridge.preserveOrder !== 'boolean' ||
            !SET_AUTO_ORDER_MODES.includes(bridge.mode) ||
            !isSetAutoOrderPriority(bridge.priority) ||
            !isSetAutoOrderHarmonyOption(bridge.harmonyMode) ||
            typeof bridge.keepFirst !== 'boolean' ||
            typeof bridge.keepLast !== 'boolean'
          )
            return { status: 'failed' }
          const request = {}
          previousPreview.bridgeRequest = request
          previousPreview.sources = undefined
          previousPreview.bridgePlan = undefined
          terminateActiveWorker(_event.sender)
          const canceled = () =>
            previews.get(_event.sender) !== previousPreview ||
            previousPreview.bridgeRequest !== request ||
            store.databaseDir !== databaseDir ||
            _event.sender.isDestroyed?.()
          const paths = new Map(scanData.map((s) => [s.setItemId!, mainFilePathKey(s.filePath)]))
          const byId = new Map(songs.map((s) => [s.setItemId, s]))
          const ordered = baseIds.map((id) => byId.get(id)!)
          const draft = normalizeSetOrderBlocks(baseIds, payload.blocks)
          const sources: BridgeSources | null =
            bridge.source === 'curated'
              ? await curatedCandidates(new Set(paths.values()), toPreviewTrack, canceled)
              : new Map()
          if (!sources || canceled()) return { status: 'canceled' }
          const excluded = [...bridge.anchorIds, ...draft.flatMap((g) => g.itemIds)]
          if (bridge.keepFirst) excluded.push(baseIds[0])
          if (bridge.keepLast) excluded.push(baseIds.at(-1)!)
          const candidates =
            bridge.source === 'curated'
              ? [...sources.values()].map((s) => s.track)
              : setCandidates(ordered, paths, excluded)
          const job: SetBridgeInput = { songs: ordered, candidates, blocks: draft, options: bridge }
          const plan =
            songs.length + candidates.length <= 18
              ? buildSetBridge(job)
              : await runWorker<SetBridgePlan>(_event.sender, job)
          if (!plan || canceled()) return { status: 'canceled' }
          const chosen: BridgeSources | null =
            bridge.source === 'curated' ? await bindSources(plan, sources) : new Map()
          if (canceled()) return { status: 'canceled' }
          if (!chosen || !isSet()) return { status: 'conflict' }
          previousPreview.sources = chosen
          previousPreview.bridgePlan = plan
          return { status: 'bridged', plan, additions: [...chosen.values()].map((s) => s.track) }
        }
        if (!SET_AUTO_ORDER_MODES.includes(payload.mode)) return { status: 'failed' }
        const orderedIds = payload.order.orderedIds
        const sources = previousPreview.sources
        const additions = orderedIds.flatMap((id) => {
          const source = sources?.get(id)
          return source ? [source] : []
        })
        if (
          !Array.isArray(orderedIds) ||
          orderedIds.some((id) => typeof id !== 'string') ||
          !isSameMembers([...previousIds, ...additions.map((s) => s.track.setItemId)], orderedIds)
        ) {
          return { status: 'conflict' }
        }
        if (payload.blocks !== undefined && !isValidBlockPayload(payload.blocks))
          return { status: 'failed' }
        const orderedBlocks = normalizeSetOrderBlocks(orderedIds, payload.blocks ?? blocks)
        if (
          (payload.blocks && orderedBlocks.length !== payload.blocks.length) ||
          new Set(orderedBlocks.map((block) => block.id)).size !== orderedBlocks.length
        ) {
          return { status: 'failed' }
        }
        if (isSameOrder(previousIds, orderedIds) && sameSetOrderBlocks(blocks, orderedBlocks)) {
          if (payload.view) storeSetAutoOrderView(playlistUuid, payload.view)
          return { status: 'unchanged' }
        }
        assertLibraryMergeMutationAllowed()
        if (additions.length) {
          const plan = previousPreview.bridgePlan
          if (
            !plan ||
            additions.length !== plan.slots.length ||
            plan.slots.some(
              (slot, index) =>
                ![slot.id, ...slot.alternatives].includes(additions[index].track.setItemId)
            )
          )
            return { status: 'conflict' }
          const prepared = await prepareBridgeItems(additions, toPreviewTrack, payload.cueAnswer)
          if (prepared.status !== 'ready') return prepared
          if (
            !isSet() ||
            previews.get(_event.sender) !== previousPreview ||
            sources !== previousPreview.sources ||
            !sameSetOrderBlocks(readStoredSetOrderBlocks(playlistUuid), storedBlocks) ||
            JSON.stringify(listSetItemsByPlaylist(playlistUuid, { requireComplete: true })) !==
              JSON.stringify(before)
          )
            return { status: 'conflict' }
          assertLibraryMergeMutationAllowed()
          const result = writeBridge(
            playlistUuid,
            prepared.items,
            payload.order,
            blocks,
            orderedBlocks,
            payload.view
          )
          receipts.set(receiptKey, {
            owner: new WeakRef(_event.sender),
            digest: receiptDigest(result.undo),
            bridge: result
          })
          previews.delete(_event.sender)
          return { status: 'ordered', undo: result.undo }
        }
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
        previews.delete(_event.sender)
        return { status: 'ordered', undo }
      } catch (error) {
        log.error('[setList] auto-order failed', error)
        return { status: 'failed' }
      }
    }
  )
}
