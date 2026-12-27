import type { ISongInfo, IPioneerPlaylistTrack } from '../../../../../types/globals'
import {
  deviceSongPath,
  remapOrderKeys,
  sameUsbOrder,
  usbOrderKeys,
  type UsbOrderSource,
  type UsbOrderState,
  type UsbOrderPrefs
} from '@shared/usbOrder'
import type {
  SetAutoOrderRequest,
  SetAutoOrderResult,
  SetAutoOrderView,
  SetAutoOrderSong,
  SetAutoOrderPlans
} from '@shared/setAutoOrder'
import { normalizeSetOrderBlocks, type SetOrderBlock } from '@shared/setOrderBlocks'
import { showPioneerUsbWriteError } from '@renderer/utils/pioneerUsbWrite'
import { t } from '@renderer/utils/translate'

export type ApplyUsbOrder = (
  source: UsbOrderSource,
  name: string,
  ids: number[],
  paths: string[],
  next: number[]
) => Promise<boolean>

export function createUsbOrderSession(
  source: UsbOrderSource,
  name: string,
  getRows: () => IPioneerPlaylistTrack[],
  project: (row: IPioneerPlaylistTrack, index: number) => ISongInfo,
  apply: ApplyUsbOrder,
  refresh: () => Promise<void>
) {
  const { rootPath } = source
  const rows = getRows()
  const order = usbOrderKeys(rootPath, rows)
  const index = new Map(order.map((key, i) => [key, i]))
  const ids = rows.map((row) => row.trackId)
  const paths = rows.map((row) => deviceSongPath(rootPath, row.filePath))
  const current = () => sameUsbOrder(order, usbOrderKeys(rootPath, getRows()))
  const media = () =>
    current() ? getRows().map((row, i) => ({ ...project(row, i), setItemId: order[i] })) : []
  let state: UsbOrderState | undefined
  let savedView: SetAutoOrderView | null = null
  const prefs = (keys: string[], change?: UsbOrderState): Promise<UsbOrderState> =>
    window.electron.ipcRenderer.invoke('pioneer-device-library:order-prefs', source, keys, change)
  async function invoke(req: SetAutoOrderRequest): Promise<SetAutoOrderResult> {
    if (req.action === 'cancel-preview') {
      await window.electron.ipcRenderer.invoke('pioneer-device-library:order-plan', null)
      return { status: 'canceled' }
    }
    if (req.action === 'remember-view') return { status: 'remembered' }
    if (!current()) return { status: 'conflict' }
    if (req.action === 'preview') {
      if (!state) {
        state = await prefs(order)
        const p = state.prefs
        if (p)
          savedView = {
            mode: p.mode,
            priority: p.priority,
            harmonyMode: p.harmonyMode,
            keepFirst: !!p.openerKey,
            keepLast: !!p.closerKey,
            rowKey: '',
            rowOffset: 0,
            scrollTop: 0,
            scrollLeft: 0
          }
      }
      const options = req.options ?? savedView ?? {}
      const blocks = req.draftBlocks ?? state.prefs?.blocks ?? []
      const base = req.draftOrderIds ?? order
      if (
        base.length !== order.length ||
        new Set(base).size !== order.length ||
        base.some((k) => !index.has(k))
      )
        return { status: 'conflict' }
      const songs = media()
      if (!songs.length) return { status: 'conflict' }
      // Track Go can pin a block anywhere in the source list. Present that unit at
      // the matching boundary to the shared planner, preserving original indices.
      const unit = (key?: string) =>
        key ? (blocks.find((b) => b.itemIds.includes(key))?.itemIds ?? [key]) : []
      const start = unit(options.keepFirst ? state.prefs?.openerKey : undefined)
      const end = unit(options.keepLast ? state.prefs?.closerKey : undefined)
      const pinned = new Set([...start, ...end])
      const input = [...start, ...base.filter((k) => !pinned.has(k)), ...end]
      if (input.length !== order.length) return { status: 'conflict' }
      const result: { plans: SetAutoOrderPlans; tracks: SetAutoOrderSong[] } | null =
        await window.electron.ipcRenderer.invoke(
          'pioneer-device-library:order-plan',
          JSON.parse(JSON.stringify(input.map((k) => songs[index.get(k)!]))),
          blocks,
          options
        )
      if (!result) return { status: 'canceled' }
      const byKey = new Map(result.tracks.map((song) => [song.setItemId, song]))
      return {
        status: 'preview',
        tracks: order.map((key) => byKey.get(key)!),
        plans: result.plans,
        blocks,
        savedView
      }
    }
    if (!state || (req.action !== 'apply' && req.action !== 'undo')) return { status: 'failed' }
    const undo = req.action === 'undo'
    const before = undo ? req.undo.orderedIds : req.order.previousIds
    const next = undo ? req.undo.previousIds : req.order.orderedIds
    if (
      !sameUsbOrder(before, order) ||
      next.length !== order.length ||
      new Set(next).size !== order.length ||
      next.some((id) => !index.has(id))
    )
      return { status: 'conflict' }
    const ordered = next.map((id) => rows[index.get(id)!])
    const after = usbOrderKeys(rootPath, ordered)
    const map = remapOrderKeys(order, next, after)
    const remapBlocks = (blocks: SetOrderBlock[]) =>
      blocks.map((b) => ({ id: b.id, itemIds: b.itemIds.map(map) }))
    const view = req.view ?? savedView
    const settings: UsbOrderPrefs = {
      mode: view?.mode ?? 'steady',
      priority: view?.priority ?? 'balanced',
      harmonyMode: view?.harmonyMode ?? 'auto',
      openerKey: view?.keepFirst ? after[0] : undefined,
      closerKey: view?.keepLast ? after[after.length - 1] : undefined,
      blocks: normalizeSetOrderBlocks(
        after,
        remapBlocks(undo ? req.undo.previousBlocks : (req.blocks ?? []))
      )
    }
    const changed = !sameUsbOrder(order, after)
    if (
      changed &&
      !(await apply(
        source,
        name,
        ids,
        paths,
        ordered.map((row) => row.trackId)
      ))
    )
      return { status: 'canceled' }
    try {
      await prefs(after, { revision: state.revision, prefs: settings })
    } catch (error) {
      await showPioneerUsbWriteError(error, t('playlist.usbPrefsFailed'))
      if (!changed) return { status: 'failed' }
    }
    return undo
      ? { status: 'restored' }
      : changed
        ? {
            status: 'ordered',
            undo: {
              receiptId: crypto.randomUUID(),
              previousIds: order.map(map),
              orderedIds: after,
              previousBlocks: remapBlocks(state.prefs?.blocks ?? []),
              orderedBlocks: settings.blocks
            }
          }
        : { status: 'remembered' }
  }
  return {
    invoke,
    media,
    refresh,
    rootPath,
    undoKey: [source.usbUuid, source.libraryType, source.playlistId, name],
    locate: (key: string) => rows[index.get(key)!]?.rowKey
  }
}
export type UsbOrderSession = ReturnType<typeof createUsbOrderSession>
