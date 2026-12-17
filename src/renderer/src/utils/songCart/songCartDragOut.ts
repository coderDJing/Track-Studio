import { shallowRef } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { SONG_CART_DRAG_MIME, resolveSongCartLocalPath, type SongCartItem } from '@shared/songCart'
import {
  MIXTAPE_DRAG_SESSION_MIME,
  buildMixtapeDragSessionText,
  type MixtapeDragSessionPayload,
  type MixtapeDragSessionPreview
} from '@shared/mixtapeDragSession'
import { isNeteasePendingPath, isNeteasePreviewUrl } from '@shared/netease'
import { useSongCartStore } from '@renderer/stores/songCart'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import {
  clearFloatingGhost,
  hideNativeDragImage,
  setFloatingGhostHint,
  startTrackFloatingGhost
} from '@renderer/utils/floatingDragGhost'
import {
  buildMixtapeDragSessionItem,
  createMixtapeDragSessionToken
} from '@renderer/utils/mixtapeDragSession'
import { selectBrowserSong } from '@renderer/utils/songListPlaybackSelection'
import { queueMainPlayerPlayingAnalysis } from '@renderer/utils/playlistAnalysisGate'
import { beginHorizontalBrowseDeckInteraction } from '@renderer/composables/horizontalBrowse/horizontalBrowseInteractionTimeline'
import { canPreviewSongCartItem } from './songCartOrigin'
import {
  resolveSongTransfer,
  songTransferActionLabelKey,
  type SongTransferAction,
  type SongTransferDecision,
  type SongTransferPresence,
  type SongTransferTarget
} from './songTransferRules'
import { executeSongTransfers } from './songTransferExecutor'

export type SongCartDragSession = { itemIds: string[]; primaryId: string }

/** 当前正在从购物车往外拖的条目；为空表示没有购物车拖拽。 */
export const songCartDragSession = shallowRef<SongCartDragSession | null>(null)

export const isSongCartDrag = () => songCartDragSession.value !== null

export type SongCartPresenceResolver = (item: SongCartItem) => SongTransferPresence

export type SongCartDropEvaluation = {
  accepted: boolean
  dropEffect: 'copy' | 'move' | 'none'
  label: string
  decisions: Array<{ item: SongCartItem; decision: SongTransferDecision }>
}

export type SongCartDropOptions = {
  presenceOf?: SongCartPresenceResolver
  /** 调用方若需先弹异步确认框（期间 dragend 会清空会话），可在 drop 同步阶段预评估后透传 */
  evaluation?: SongCartDropEvaluation
  /** 落在歌单窗格某一行时的插入位置；没有落点（树节点、按其它列排序）时为空 */
  insertIndex?: number | null
  rowKeyOf?: (item: SongCartItem) => string
  reorderRows?: (rowKeys: string[], targetIndex: number) => Promise<void>
  /** 等新加入的行出现在窗格里（后台刷新完成）再插到落点；超时则保持追加在末尾 */
  waitForRows?: (rowKeys: string[]) => Promise<boolean>
}

let reportedDuringEvent = false
let activeMixtapeSessionToken = ''
let paneInsert: { listUuid: string; index: number | null } | null = null

/** 歌单行区域在 dragover 时记录插入位置，窗格的 drop 处理读取它。 */
export const setSongCartPaneInsert = (listUuid: string, index: number | null) => {
  paneInsert = { listUuid, index }
}

export const readSongCartPaneInsert = (listUuid: string) =>
  paneInsert && paneInsert.listUuid === listUuid ? paneInsert.index : null

const sessionItems = (): SongCartItem[] => {
  const session = songCartDragSession.value
  if (!session) return []
  const store = useSongCartStore()
  return session.itemIds
    .map((id) => store.itemById(id))
    .filter((item): item is SongCartItem => Boolean(item))
}

const targetTitle = (target: SongTransferTarget) => {
  switch (target.kind) {
    case 'songList':
    case 'setList':
    case 'mixtapeList':
      return target.title
    case 'deck':
      return t(target.deck === 'top' ? 'songCart.target.deckTop' : 'songCart.target.deckBottom')
    case 'player':
      return t('songCart.target.player')
    default:
      return ''
  }
}

const describeAction = (
  action: SongTransferAction,
  target: SongTransferTarget,
  insertIndex: number | null | undefined
) => {
  if (action === 'reorder' && typeof insertIndex === 'number') {
    return t('songCart.action.reorderTo', { index: insertIndex + 1 })
  }
  return t(songTransferActionLabelKey(action), { target: targetTitle(target) })
}

/** 对当前拖动的条目逐个判断能否落在目标上，并生成跟手提示文案。 */
export const evaluateSongCartDrop = (
  target: SongTransferTarget,
  options: Pick<SongCartDropOptions, 'presenceOf' | 'insertIndex'> = {}
): SongCartDropEvaluation => {
  const store = useSongCartStore()
  const session = songCartDragSession.value
  let items = sessionItems()
  // 播放器一次只加载一首：就是鼠标按住的那首。
  if (target.kind === 'deck' || target.kind === 'player') {
    items = items.filter((item) => item.id === session?.primaryId).slice(0, 1)
  }
  const decisions = items.map((item) => ({
    item,
    decision: resolveSongTransfer(
      { originKind: item.originKind, unavailableReasonKey: store.unavailable[item.id] },
      target,
      options.presenceOf ? options.presenceOf(item) : 'absent'
    )
  }))
  const accepted = decisions.filter(({ decision }) => decision.ok)
  const rejected = decisions.filter(({ decision }) => !decision.ok)
  const firstReason = rejected[0]?.decision
  const reasonText = firstReason && !firstReason.ok ? t(firstReason.reasonKey) : ''
  if (!accepted.length) {
    return {
      accepted: false,
      dropEffect: 'none',
      label: reasonText || t('songCart.hint.cannotDropHere'),
      decisions
    }
  }
  const actionCounts = new Map<SongTransferAction, number>()
  for (const { decision } of accepted) {
    if (decision.ok) actionCounts.set(decision.action, (actionCounts.get(decision.action) || 0) + 1)
  }
  const mainAction = [...actionCounts.entries()].sort((a, b) => b[1] - a[1])[0][0]
  let label = describeAction(mainAction, target, options.insertIndex)
  if (accepted.length > 1) label = t('songCart.hint.count', { count: accepted.length, label })
  if (rejected.length) {
    label += t('songCart.hint.skipped', { count: rejected.length, reason: reasonText })
  }
  const moves = mainAction === 'move' || mainAction === 'restore' || mainAction === 'reorder'
  return { accepted: true, dropEffect: moves ? 'move' : 'copy', label, decisions }
}

/**
 * 落放目标在 dragover 里调用：更新跟手提示，可以放时接受这次拖拽。
 * 返回值供调用方决定是否继续处理（例如高亮）。
 */
export const reportSongCartTarget = (
  event: DragEvent,
  target: SongTransferTarget,
  options: Pick<SongCartDropOptions, 'presenceOf' | 'insertIndex'> = {}
) => {
  const evaluation = evaluateSongCartDrop(target, options)
  reportedDuringEvent = true
  setFloatingGhostHint(evaluation.label, evaluation.accepted ? 'ok' : 'blocked')
  if (event.dataTransfer) event.dataTransfer.dropEffect = evaluation.dropEffect
  if (evaluation.accepted) event.preventDefault()
  return evaluation
}

/** 选歌车面板内部拖拽排序时上报，防止窗口捕获阶段把幽灵提示误标为无法放置。 */
export const reportSongCartSelfReorder = (insertIndex: number | null) => {
  reportedDuringEvent = true
  const label =
    typeof insertIndex === 'number'
      ? t('songCart.action.reorderTo', { index: insertIndex + 1 })
      : ''
  setFloatingGhostHint(label, 'ok')
}

const resolveListSnapshot = (uuid: string, song: ISongInfo): ISongInfo[] => {
  const runtime = useRuntimeStore()
  if (uuid) {
    for (const pane of ['single', 'left', 'right'] as const) {
      const state = runtime.songsAreaPanels.panes[pane]
      if (state.songListUUID === uuid && state.songInfoArr.length) return [...state.songInfoArr]
    }
    if (runtime.playingData.playingSongListUUID === uuid) {
      return [...runtime.playingData.playingSongListData]
    }
  }
  return [song]
}

/** 把一首车里的歌加载到播放器 / 双轨，等同于在原列表里双击它。 */
export const loadSongCartItem = (item: SongCartItem, target: SongTransferTarget) => {
  const runtime = useRuntimeStore()
  const song = { ...item.song }
  const filePath = resolveSongCartLocalPath(item)
  if (item.originKind === 'neteaseDownloaded') song.filePath = filePath
  const listData = resolveListSnapshot(item.sourceListUuid, song)
  try {
    emitter.emit('waveform-preview:stop', { reason: 'switch' })
  } catch {}
  const deck =
    target.kind === 'deck'
      ? target.deck
      : runtime.mainWindowBrowseMode === 'browser'
        ? null
        : ('top' as const)
  if (deck) {
    beginHorizontalBrowseDeckInteraction(deck, filePath)
    emitter.emit('horizontalBrowse/load-song', {
      deck,
      song,
      sourceSongListUUID: item.sourceListUuid,
      sourceSongListData: listData
    })
    return true
  }
  if (!isNeteasePreviewUrl(song.filePath) && !isNeteasePendingPath(song.filePath)) {
    queueMainPlayerPlayingAnalysis(runtime, song.filePath)
  }
  selectBrowserSong(runtime, item.sourceListUuid, listData, song)
  return true
}

const summarize = (done: number, skipped: number) => {
  const store = useSongCartStore()
  if (!done && !skipped) return
  if (!skipped) store.showToast(t('songCart.result.done', { count: done }))
  else store.showToast(t('songCart.result.partial', { count: done, skipped }), 'warn')
}

/** 执行落放：按出身分组走现有流程，已在目标里的歌改为排序；可选地把成功的歌移出购物车。 */
export const performSongCartDrop = async (
  target: SongTransferTarget,
  options: SongCartDropOptions = {}
): Promise<boolean> => {
  const store = useSongCartStore()
  const evaluation = options.evaluation ?? evaluateSongCartDrop(target, options)
  if (!evaluation.accepted) return false
  const okEntries = evaluation.decisions.filter(({ decision }) => decision.ok)
  const skipped = evaluation.decisions.length - okEntries.length
  if (target.kind === 'deck' || target.kind === 'player') {
    const primary = okEntries[0]?.item
    if (primary && loadSongCartItem(primary, target)) {
      if (store.autoRemoveOnDragOut) store.removeItems([primary.id])
      return true
    }
    return false
  }
  const reorderItems: SongCartItem[] = []
  const requests = okEntries.flatMap(({ item, decision }) => {
    if (!decision.ok) return []
    if (decision.action === 'reorder') {
      reorderItems.push(item)
      return []
    }
    return [{ key: item.id, item, action: decision.action }]
  })
  const result = await executeSongTransfers(target, requests)
  const succeededIds = [...result.succeededKeys]
  let reorderFailedCount = 0
  const insertIndex = options.insertIndex
  if (options.reorderRows && typeof insertIndex === 'number' && options.rowKeyOf) {
    const presentKeys = reorderItems.map((item) => options.rowKeyOf!(item)).filter(Boolean)
    let insertedKeys =
      target.kind === 'songList' || target.kind === 'setList' ? result.insertedRowKeys : []
    if (insertedKeys.length && options.waitForRows) {
      const ready = await options.waitForRows(insertedKeys)
      if (!ready) insertedKeys = []
    }
    const rowKeys = [...presentKeys, ...insertedKeys]
    if (rowKeys.length) {
      try {
        await options.reorderRows(rowKeys, insertIndex)
        succeededIds.push(...reorderItems.map((item) => item.id))
      } catch (error) {
        console.error('[song-cart] reorder after drop failed', error)
        reorderFailedCount += reorderItems.length
      }
    } else if (reorderItems.length) {
      reorderFailedCount += reorderItems.length
    }
  } else if (reorderItems.length) {
    reorderFailedCount += reorderItems.length
  }
  if (store.autoRemoveOnDragOut && succeededIds.length) store.removeItems(succeededIds)
  const failedOrSkipped = skipped + result.failedKeys.size + reorderFailedCount
  const didWrite = result.succeededKeys.size > 0 || result.insertedRowKeys.length > 0
  if (result.canceledKeys.size > 0 && succeededIds.length === 0 && failedOrSkipped === 0)
    return didWrite
  summarize(succeededIds.length, failedOrSkipped)
  return didWrite
}

const cancelMixtapeSession = (delayMs = 0) => {
  if (!activeMixtapeSessionToken) return
  const token = activeMixtapeSessionToken
  activeMixtapeSessionToken = ''
  const send = () => window.electron.ipcRenderer.send('mixtape-drag-session:cancel', token)
  if (delayMs > 0) setTimeout(send, delayMs)
  else send()
}

/** 拖进独立的 Mixtape 窗口时，那边只认这条跨窗口会话。 */
const registerMixtapeSession = (event: DragEvent, items: SongCartItem[]) => {
  const store = useSongCartStore()
  const sessionItems = items
    .filter(
      (item) =>
        canPreviewSongCartItem(item) && item.originKind !== 'recycle' && !store.unavailable[item.id]
    )
    .map((item) =>
      buildMixtapeDragSessionItem({
        song: item.song,
        filePath: resolveSongCartLocalPath(item),
        sourceSongListUUID: item.sourceListUuid,
        originPathSnapshot: item.originLabel
      })
    )
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
  if (!sessionItems.length || !event.dataTransfer) return
  cancelMixtapeSession()
  const token = createMixtapeDragSessionToken()
  const payload: MixtapeDragSessionPayload = { token, sourceSongListUUID: '', items: sessionItems }
  const preview: MixtapeDragSessionPreview = { token, itemCount: sessionItems.length }
  activeMixtapeSessionToken = token
  window.electron.ipcRenderer.send('mixtape-drag-session:create', payload)
  try {
    event.dataTransfer.setData(MIXTAPE_DRAG_SESSION_MIME, JSON.stringify(preview))
    event.dataTransfer.setData('text/plain', buildMixtapeDragSessionText(token))
  } catch {}
}

const onWindowDragOver = () => {
  if (!songCartDragSession.value) return
  reportedDuringEvent = false
  // 目标的 dragover 在冒泡阶段同步执行；派发结束后仍没人认领，说明这里放不了。
  queueMicrotask(() => {
    if (songCartDragSession.value && !reportedDuringEvent) {
      setFloatingGhostHint(t('songCart.hint.cannotDropHere'), 'blocked')
    }
  })
}

const endSession = () => {
  window.removeEventListener('dragover', onWindowDragOver, true)
  window.removeEventListener('dragend', endSession, true)
  window.removeEventListener('blur', endSession)
  songCartDragSession.value = null
  paneInsert = null
  cancelMixtapeSession(2000)
  clearFloatingGhost(true)
}

const isMacPlatform = () => useRuntimeStore().setting.platform === 'darwin'

/** 从购物车行开始拖拽。按住 Ctrl（mac 为 Option）时把真实文件拖到资源管理器。 */
export const startSongCartDrag = (
  event: DragEvent,
  itemIds: string[],
  primaryId: string,
  sourceElement: HTMLElement | null
) => {
  const store = useSongCartStore()
  const items = itemIds
    .map((id) => store.itemById(id))
    .filter((item): item is SongCartItem => Boolean(item))
  if (!items.length || !event.dataTransfer) {
    event.preventDefault()
    return
  }
  if (isMacPlatform() ? event.altKey : event.ctrlKey) {
    event.preventDefault()
    const filePaths = items
      .filter((item) => canPreviewSongCartItem(item) && !store.unavailable[item.id])
      .map((item) => resolveSongCartLocalPath(item))
      .filter(Boolean)
    if (filePaths.length) window.electron.ipcRenderer.send('startExternalSongDrag', { filePaths })
    else store.showToast(t('songCart.reason.externalDragNeedsLocal'), 'warn')
    return
  }
  event.dataTransfer.effectAllowed = 'copyMove'
  event.dataTransfer.setData(SONG_CART_DRAG_MIME, JSON.stringify({ ids: items.map((i) => i.id) }))
  registerMixtapeSession(event, items)
  songCartDragSession.value = { itemIds: items.map((item) => item.id), primaryId }
  const primary = items.find((item) => item.id === primaryId) || items[0]
  startTrackFloatingGhost(event, {
    title: String(primary.song.title || primary.song.fileName || '').trim(),
    artist: String(primary.song.artist || '').trim(),
    techText: [primary.song.bpm ? Math.round(primary.song.bpm) : '', primary.song.key || '']
      .filter(Boolean)
      .join(' · '),
    count: items.length,
    countLabel: items.length > 1 ? t('tracks.dragGhostCount', { count: items.length }) : undefined,
    sourceElement
  })
  if (event.isTrusted) hideNativeDragImage(event)
  window.addEventListener('dragover', onWindowDragOver, true)
  window.addEventListener('dragend', endSession, true)
  window.addEventListener('blur', endSession)
}

/** 轮询等待一批行键出现在列表里（用于新歌加入后再插到落点）。 */
export const waitForRowKeys = (
  readKeys: () => string[],
  expected: string[],
  normalize: (key: string) => string,
  timeoutMs = 4000
) =>
  new Promise<boolean>((resolve) => {
    const expectedKeys = expected.map(normalize)
    const startedAt = Date.now()
    const check = () => {
      const present = new Set(readKeys().map(normalize))
      if (expectedKeys.every((key) => present.has(key))) {
        resolve(true)
        return
      }
      if (Date.now() - startedAt >= timeoutMs) {
        resolve(false)
        return
      }
      setTimeout(check, 100)
    }
    check()
  })
