import { normalizeSetOrderBlocks, type SetOrderBlock } from './setOrderBlocks'
import {
  isSetAutoOrderHarmonyOption,
  isSetAutoOrderPriority,
  SET_AUTO_ORDER_MODES,
  type SetAutoOrderHarmonyOption,
  type SetAutoOrderMode,
  type SetAutoOrderPriority
} from './setAutoOrder'

export type UsbOrderSource = {
  rootPath: string
  usbUuid: string
  libraryType: 'deviceLibrary' | 'oneLibrary'
  playlistId: number
}
export type UsbOrderPrefs = {
  mode: SetAutoOrderMode
  priority: SetAutoOrderPriority
  harmonyMode: SetAutoOrderHarmonyOption
  openerKey?: string
  closerKey?: string
  blocks: SetOrderBlock[]
}
export type UsbOrderFile = {
  version: 1
  kind: UsbOrderSource['libraryType']
  playlistId: number
  order: string[]
  prefs: UsbOrderPrefs
}
export type UsbOrderState = { revision: string | null; prefs: UsbOrderPrefs | null }
type Row = { trackId: number; filePath: string }
export function deviceSongPath(root: string, file: string) {
  const prefix = root.replaceAll('\\', '/').replace(/\/+$/, '') + '/'
  const full = file.replaceAll('\\', '/')
  if (!full.toLowerCase().startsWith(prefix.toLowerCase()))
    throw new Error('Invalid USB track path')
  const parts = full.slice(prefix.length).split('/')
  if (parts.some((v) => !v || v === '.' || v === '..')) throw new Error('Invalid USB track path')
  return '/' + parts.join('/').normalize('NFC')
}

// Track Go also numbers repeated occurrences starting at one, in the saved order.
export function usbOrderKeys(root: string, rows: readonly Row[]) {
  const counts = new Map<number, number>(),
    seen = new Map<number, number>()
  for (const row of rows) counts.set(row.trackId, (counts.get(row.trackId) ?? 0) + 1)
  return rows.map(({ trackId: id, filePath }) => {
    const n = (seen.get(id) ?? 0) + 1
    seen.set(id, n)
    return [id, n, counts.get(id), deviceSongPath(root, filePath)].join(':')
  })
}

export const sameUsbOrder = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((k, i) => k === b[i])

export function parseUsbOrderFile(
  raw: unknown,
  source: UsbOrderSource,
  order: string[]
): UsbOrderPrefs | null {
  const doc = raw as Partial<UsbOrderFile> | null
  if (
    !doc ||
    doc.version !== 1 ||
    doc.kind !== source.libraryType ||
    doc.playlistId !== source.playlistId ||
    !Array.isArray(doc.order) ||
    !sameUsbOrder(order, doc.order)
  )
    return null
  const prefs = doc.prefs
  if (
    !prefs ||
    !SET_AUTO_ORDER_MODES.includes(prefs.mode) ||
    !isSetAutoOrderPriority(prefs.priority) ||
    !isSetAutoOrderHarmonyOption(prefs.harmonyMode) ||
    !Array.isArray(prefs.blocks)
  )
    return null
  const { mode, priority, harmonyMode, openerKey, closerKey } = prefs
  if (
    (openerKey !== undefined && !order.includes(openerKey)) ||
    (closerKey !== undefined && (!order.includes(closerKey) || closerKey === openerKey))
  )
    return null
  const blocks = normalizeSetOrderBlocks(order, prefs.blocks)
  if (
    blocks.length !== prefs.blocks.length ||
    blocks.some((b, i) => !sameUsbOrder(b.itemIds, prefs.blocks[i].itemIds))
  )
    return null
  return { mode, priority, harmonyMode, openerKey, closerKey, blocks }
}

export function remapOrderKeys(before: string[], desired: string[], after: string[]) {
  const keys = new Set(before)
  if (
    before.length !== desired.length ||
    after.length !== before.length ||
    new Set(desired).size !== before.length ||
    desired.some((k) => !keys.has(k)) ||
    after.some((k) => !keys.has(k))
  )
    throw new Error('Invalid USB order')
  const remap = new Map(desired.map((k, i) => [k, after[i]]))
  return (id: string) => remap.get(id)!
}
