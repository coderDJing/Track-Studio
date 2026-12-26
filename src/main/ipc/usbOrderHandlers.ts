import { ipcMain } from 'electron'
import path from 'node:path'
import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import type { ISongInfo } from '../../types/globals'
import {
  parseUsbOrderFile,
  usbOrderKeys,
  type UsbOrderFile,
  type UsbOrderState,
  type UsbOrderSource
} from '../../shared/usbOrder'
import { normalizeSetOrderBlocks, type SetOrderBlock } from '../../shared/setOrderBlocks'
import type { SetAutoOrderOptions } from '../../shared/setAutoOrder'
import { readUsbText, publishUsbText } from '../libraryCacheDb/usbCheckedFile'
import { assertUsbFileContainment } from '../services/pioneerDeviceLibrary/usbWriteFiles'
import { isPioneerUsbWriteRoot } from '../services/pioneerDeviceLibrary/deviceDetection'
import { readPioneerUsbUuid } from '../services/pioneerDeviceLibrary/usbIdentity'
import {
  withPioneerUsbRead,
  withPioneerUsbExclusive
} from '../services/pioneerDeviceLibrary/usbWrite'
import { loadPioneerPlaylistTracksByDrivePath } from '../services/pioneerDeviceLibrary/tree'
import { calculatePlans, terminateActiveWorker, toPreviewTrack } from './setAutoOrderHandlers'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'

async function verify(source: UsbOrderSource) {
  if (
    !source?.usbUuid ||
    !path.isAbsolute(source.rootPath) ||
    !['deviceLibrary', 'oneLibrary'].includes(source.libraryType) ||
    !Number.isSafeInteger(source.playlistId) ||
    source.playlistId <= 0 ||
    !(await isPioneerUsbWriteRoot(source.rootPath)) ||
    (await readPioneerUsbUuid(source.rootPath)) !== source.usbUuid
  )
    throw new Error('USB unavailable')
}
const digest = (s: string | null) =>
  s === null ? null : createHash('sha256').update(s).digest('hex')

export async function usbOrderState(
  source: UsbOrderSource,
  order: string[],
  change?: UsbOrderState
): Promise<UsbOrderState> {
  if (
    !Array.isArray(order) ||
    order.length > 50000 ||
    order.some((s) => typeof s !== 'string') ||
    new Set(order).size !== order.length
  )
    throw new Error('Invalid USB order')
  const { rootPath: root, libraryType: kind, playlistId } = source
  const file = path.join(root, '.frkb', 'order', kind + '-' + playlistId + '.json')
  const check = async () => {
    await verify(source)
    await assertUsbFileContainment(root, file)
  }
  const read = async () => {
    await check()
    const text = await readUsbText(file)
    const revision = digest(text)
    const raw = text === null ? null : JSON.parse(text)
    if (raw !== null && (raw.version !== 1 || raw.kind !== kind || raw.playlistId !== playlistId))
      throw new Error('Unknown USB order format')
    return { text, revision, prefs: parseUsbOrderFile(raw, source, order) }
  }
  const { text, revision, prefs } = await withPioneerUsbRead(root, read)
  if (!change) return { revision, prefs }
  if (revision !== change.revision) throw new Error('USB order settings changed')
  return withPioneerUsbExclusive(root, async () => {
    assertLibraryMergeMutationAllowed()
    await check()
    const list = await loadPioneerPlaylistTracksByDrivePath(root, playlistId, kind, {
      includeRuntime: false,
      includeMissingEntries: true
    })
    const doc = { version: 1, kind, playlistId, order, prefs: change.prefs }
    const clean = parseUsbOrderFile(doc, source, usbOrderKeys(root, list.tracks))
    if (!clean || list.partial || list.trackTotal !== order.length)
      throw new Error('USB playlist changed')
    const next = JSON.stringify({
      version: 1,
      kind,
      playlistId,
      order,
      prefs: clean
    } satisfies UsbOrderFile)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await check()
    await publishUsbText(file, text, next, check)
    return { revision: digest(next), prefs: clean }
  })
}

export async function probeUsbAudio(source: UsbOrderSource, file: string, sample: number) {
  if (
    !Number.isSafeInteger(sample) ||
    sample < 0 ||
    typeof file !== 'string' ||
    !path.isAbsolute(file)
  )
    throw new Error('Invalid USB probe')
  const root = source.rootPath
  return withPioneerUsbRead(root, async () => {
    await verify(source)
    await assertUsbFileContainment(root, file)
    const start = performance.now()
    const handle = await fs.open(file, 'r')
    try {
      const stat = await handle.stat()
      if (!stat.isFile() || !stat.size || stat.dev !== (await fs.stat(root)).dev)
        throw new Error('Invalid USB file')
      const size = Math.min(256 * 1024, stat.size)
      const offset = Math.floor((stat.size - size) * ((sample * 0.61803398875) % 1))
      const { bytesRead } = await handle.read(Buffer.allocUnsafe(size), 0, size, offset)
      if (bytesRead !== size) throw new Error('Short USB read')
      if ((await readPioneerUsbUuid(root)) !== source.usbUuid) throw new Error('USB changed')
      return { bytesRead, ms: Math.round(performance.now() - start) }
    } finally {
      await handle.close()
    }
  })
}
export function registerUsbOrderHandlers() {
  ipcMain.handle(
    'pioneer-device-library:order-prefs',
    (_, s: UsbOrderSource, order: string[], change?: UsbOrderState) =>
      usbOrderState(s, order, change)
  )
  ipcMain.handle(
    'pioneer-device-library:health-probe',
    (_, s: UsbOrderSource, file: string, sample: number) => probeUsbAudio(s, file, sample)
  )
  ipcMain.handle(
    'pioneer-device-library:order-plan',
    async (
      { sender },
      songs: (ISongInfo & { setItemId: string })[] | null,
      blocks: SetOrderBlock[],
      options: SetAutoOrderOptions
    ) => {
      if (!songs) {
        terminateActiveWorker(sender)
        return null
      }
      if (
        !Array.isArray(songs) ||
        songs.length > 50000 ||
        songs.some((song) => typeof song?.setItemId !== 'string') ||
        !Array.isArray(blocks)
      )
        throw new Error('Invalid USB preview')
      const tracks = songs.map((song) => toPreviewTrack(song, song.setItemId))
      const plans = await calculatePlans(
        sender,
        tracks,
        normalizeSetOrderBlocks(
          tracks.map((s) => s.setItemId),
          blocks
        ),
        options
      )
      return plans ? { tracks, plans } : null
    }
  )
}
