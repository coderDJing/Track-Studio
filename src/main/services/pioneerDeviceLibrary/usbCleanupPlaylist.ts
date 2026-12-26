import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseFile } from 'music-metadata'
import type { IPioneerPlaylistTrack, ISongInfo } from '../../../types/globals'
import type { UsbCleanupItem, UsbCleanupPlaylist } from '../../../shared/pioneerUsbCleanup'
import { attachPioneerPlaylistRuntime } from './tree'
import { type CleanupState, checkScanFile, verifyCleanupCatalogs } from './usbCleanup'
import { resolveAudioTimeBasisOffsetMsForFile } from '../audioTimeBasisOffset'
import { cleanupStat } from './usbCleanupStorage'
import { loadSyncDisk, planDisk, stageSyncCatalog } from './usbSyncDisk'
import { readUsbCatalogSources } from './usbCatalogStage'
import { catalogTree, editUsbTree, storeTree } from './usbSyncTree'
import { usbPathKey } from './usbWritePlan'
import { cleanupUsbStage } from './usbWrite'
import { usbRecovery } from './usbLocalRecovery'
import { type UsbCatalog, type CatalogRow, numberField, textField } from './usbCatalog'
import {
  assertUsbFileContainment,
  commitUsbFiles,
  resolveUsbFile,
  usbAnalysisFamily,
  optionalUsbFileHash
} from './usbWriteFiles'
import { decodeUsbGrid } from './usbGridWrite'
import { inspectCleanupAnalysis } from './usbCleanupScanProbe'
import { cleanupKey } from './usbCleanupInventory'
import { mapUsbFiles } from './usbProgress'
import { isKnownUsbThreeEx } from './usbThreeEx'

const mismatch = '曲目或目标歌单已变化，请重新扫描'
async function checkedAudio(root: string, item: UsbCleanupItem) {
  if (!['unassigned', 'orphan'].includes(item.kind) || !/^Contents\//i.test(item.path))
    throw new Error(mismatch)
  const file = resolveUsbFile(root, item.path)
  await assertUsbFileContainment(root, file)
  const s = await cleanupStat(file)
  if (s.directory || s.bytes !== item.bytes) throw new Error(mismatch)
  return file
}

export async function resolveCleanupSongs(
  state: CleanupState,
  items: UsbCleanupItem[]
): Promise<ISongInfo[]> {
  const { root, uuid } = state
  await verifyCleanupCatalogs(state)
  const verify = async (item: UsbCleanupItem) => {
    const stat = await checkScanFile(state, item.path)
    if (!stat?.isFile() || Number(stat.size) !== item.bytes) throw new Error(mismatch)
    if (item.analyzePath) {
      for (const file of usbAnalysisFamily(item.analyzePath)) await checkScanFile(state, file)
    }
  }
  const rows = await mapUsbFiles(
    items,
    'prepare',
    async (item, i): Promise<IPioneerPlaylistTrack> => {
      await verify(item)
      const filePath = await checkedAudio(root, item)
      const fileName = path.basename(filePath)
      const fileFormat = path.extname(fileName).slice(1).toLowerCase()
      if (item.analyzePath)
        await resolveAudioTimeBasisOffsetMsForFile(filePath, await fs.stat(filePath))
      const durationSec = item.durationSec || 0
      return {
        rowKey: item.id,
        playlistId: 0,
        playlistName: '',
        trackId: item.trackId ?? 0,
        entryIndex: i + 1,
        title: item.title || path.parse(fileName).name,
        artist: item.artist || '',
        album: '',
        genre: '',
        label: '',
        fileName,
        filePath,
        fileFormat,
        container: fileFormat,
        durationSec,
        duration: durationSec
          ? Math.floor(durationSec / 60) +
            ':' +
            String(Math.floor(durationSec % 60)).padStart(2, '0')
          : '',
        analyzePath: item.analyzePath,
        artworkPath: item.artworkPath
      }
    }
  )
  const enriched = await attachPioneerPlaylistRuntime(root, rows, { includeCues: true })
  await mapUsbFiles(items, 'prepare', verify)
  return enriched.map((row, i) => {
    if (row.fileMissing) throw new Error(mismatch)
    const item = items[i]
    return {
      ...row,
      cover: null,
      bitrate: row.bitrate,
      externalSourceKind: 'usb',
      externalWaveformRootPath: root,
      externalAnalyzePath: row.analyzePath,
      beatGridSource: row.beatGridMap ? 'rekordbox' : undefined,
      ...(item.trackId && item.libraryType
        ? {
            pioneerUsbSource: {
              rootPath: root,
              usbUuid: uuid,
              libraryType: item.libraryType,
              trackId: item.trackId
            }
          }
        : {})
    }
  })
}

const unavailable = '无法核实原分析数据与音频的对应关系，请改为导入本地'
/** Reuse native device data only. Never synthesize waveforms, seek tables or cue locators. */
async function reconnect(
  root: string,
  item: UsbCleanupItem,
  catalog: UsbCatalog,
  id: number,
  expected: Map<string, string | null>
): Promise<CatalogRow> {
  if (
    !item.analyzePath ||
    !/^PIONEER\/USBANLZ\/.+\.DAT$/i.test(item.analyzePath) ||
    !['1000', '10000'].includes(String(catalog.property[0].dbVersion)) ||
    catalog.cue.some((c) => c.kind !== 101)
  )
    throw new Error(unavailable)
  const file = await checkedAudio(root, item)
  const documents: Buffer[] = []
  for (const target of usbAnalysisFamily(resolveUsbFile(root, item.analyzePath))) {
    await assertUsbFileContainment(root, target)
    const hash = await optionalUsbFileHash(target)
    expected.set(target, hash)
    if (!hash) continue
    if (/\.CUE$/i.test(target)) throw new Error(unavailable)
    if (/\.3EX$/i.test(target)) {
      if (
        (await fs.stat(target)).size > 2 * 1024 * 1024 ||
        !isKnownUsbThreeEx(await fs.readFile(target))
      )
        throw new Error(unavailable)
      continue
    }
    const handle = await fs.open(target, 'r')
    try {
      const { size } = await handle.stat()
      if (size > 64 * 1024 * 1024) throw new Error(unavailable)
      const probe = await inspectCleanupAnalysis(handle, size, new AbortController().signal)
      if (
        !probe.valid ||
        (probe.owner && probe.owner !== cleanupKey(item.path)) ||
        (/\.DAT$/i.test(target) && !probe.owner)
      )
        throw new Error(unavailable)
      documents.push(await fs.readFile(target))
    } finally {
      await handle.close()
    }
  }
  const grid = decodeUsbGrid(documents)
  const { common, format } = await parseFile(file, { duration: false, skipCovers: true })
  if (
    !format.duration ||
    Math.abs(format.duration * 1000 - grid.durationMs) > 1000 ||
    !format.sampleRate ||
    format.duration > 65535 ||
    item.bytes > 0xffffffff ||
    !grid.entries.length
  )
    throw new Error(unavailable)
  const suffix = path.extname(file).toLowerCase()
  const types = new Set(
    catalog.content
      .filter((row) => path.extname(textField(row, 'path')).toLowerCase() === suffix)
      .map((row) => numberField(row, 'fileType'))
  )
  // Do not guess an unknown player's codec code.
  const [fileType] = types
  if (!fileType || types.size !== 1) throw new Error('该盘没有可核实的同格式曲目，请改为导入本地')
  const fileName = path.basename(file)
  const title = common.title || path.parse(fileName).name
  const artist = catalog.artist.filter((row) => row.name === common.artist)
  const added = new Date().toISOString().slice(0, 10)
  return {
    content_id: id,
    title,
    titleForSearch: title.toUpperCase(),
    subtitle: '',
    bpmx100: Math.round(grid.entries[0].bpm * 100),
    length: Math.round(format.duration),
    trackNo: common.track.no || 0,
    discNo: common.disk.no || 0,
    artist_id_artist: artist.length === 1 ? artist[0].artist_id : 0,
    artist_id_remixer: 0,
    artist_id_originalArtist: 0,
    artist_id_composer: 0,
    artist_id_lyricist: 0,
    album_id: 0,
    genre_id: 0,
    label_id: 0,
    key_id: 0,
    color_id: 0,
    image_id: 0,
    djComment: '',
    rating: 0,
    releaseYear: common.year || 0,
    releaseDate: '',
    dateCreated: added,
    dateAdded: added,
    path: '/' + item.path,
    fileName,
    fileSize: item.bytes,
    fileType,
    bitrate: Math.round((format.bitrate ?? 0) / 1000),
    bitDepth: format.bitsPerSample ?? 0,
    samplingRate: format.sampleRate,
    isrc: '',
    djPlayCount: 0,
    isHotCueAutoLoadOn: 0,
    isKuvoDeliverStatusOn: 0,
    kuvoDeliveryComment: '',
    masterDbId: 0,
    masterContentId: 0,
    analysisDataFilePath: '/' + item.analyzePath,
    analysedBits: 0,
    contentLink: 0,
    hasModified: 0,
    cueUpdateCount: 0,
    analysisDataUpdateCount: 0,
    informationUpdateCount: 0
  }
}

export function organizeCleanupPlaylist(
  catalog: UsbCatalog,
  request: Pick<UsbCleanupPlaylist, 'playlistId' | 'playlistName'>,
  ids: number[]
) {
  if (typeof request.playlistName !== 'string' || !ids.length || new Set(ids).size !== ids.length)
    throw new Error(mismatch)
  const original = catalogTree(catalog)
  const created = request.playlistId === undefined
  const nodes = created
    ? editUsbTree(original, {
        type: 'create',
        parentId: 0,
        isFolder: false,
        name: request.playlistName
      })
    : original
  const target = nodes.find((node) =>
    created
      ? node.parent === 0 && node.name === request.playlistName.trim()
      : node.id === request.playlistId && node.name === request.playlistName
  )
  if (!target || target.folder) throw new Error(mismatch)
  const used = new Set(original.flatMap((node) => node.members))
  if (ids.some((id) => used.has(id))) throw new Error(mismatch)
  target.members = target.members.concat(ids)
  storeTree(catalog, nodes)
}

export async function addCleanupTracks(
  state: CleanupState,
  items: UsbCleanupItem[],
  req: UsbCleanupPlaylist,
  guard: () => Promise<void>
) {
  const { root } = state
  const type = req.libraryType
  if (type !== 'deviceLibrary' && type !== 'oneLibrary') throw new Error(mismatch)
  const restore = items.every((row) => row.kind === 'orphan' && row.analyzePath)
  if (
    restore
      ? req.playlistId !== undefined
      : items.some((row) => row.kind !== 'unassigned' || row.libraryType !== type)
  )
    throw new Error(mismatch)
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-usb-write-'))
  try {
    const expected = await verifyCleanupCatalogs(state)
    const sources = await readUsbCatalogSources(root, async (file) => {
      if (!expected.has(file)) throw new Error(mismatch)
      return expected.get(file)!
    })
    const disk = await loadSyncDisk(root, stage, sources, await usbRecovery()?.checkpoint(root))
    if (disk.pdb) {
      const native: typeof import('rust_package') = require('rust_package')
      native.validatePioneerExport(disk.pdb)
    }
    const sync = disk.base ? planDisk(disk) : undefined
    if (disk.errors.length || disk.unsupported || (sync && sync.report.state !== 'unified'))
      throw new Error(mismatch)
    const source = sync ? sync.catalog : type === 'oneLibrary' ? disk.one : disk.device
    if (!source) throw new Error(mismatch)
    const catalog = structuredClone(source)
    const existing = new Map(
      catalog.content.map((r) => [usbPathKey(textField(r, 'path')), numberField(r, 'content_id')])
    )
    let maxId = catalog.content.reduce((id, row) => Math.max(id, numberField(row, 'content_id')), 0)
    const ids: number[] = []
    const stamps = new Map<string, string>()
    for (const item of items) {
      const audio = await checkedAudio(root, item)
      await checkScanFile(state, item.path)
      stamps.set(audio, (await cleanupStat(audio)).stamp)
      const key = usbPathKey(item.path)
      if (restore) {
        if (existing.has(key) || ++maxId > 0x7fffffff) throw new Error(mismatch)
        catalog.content.push(await reconnect(root, item, catalog, maxId, expected))
        existing.set(key, maxId)
        ids.push(maxId)
      } else {
        if (!item.trackId || existing.get(key) !== item.trackId) throw new Error(mismatch)
        ids.push(item.trackId)
      }
    }
    if (restore) catalog.property[0].numberOfContents = catalog.content.length
    organizeCleanupPlaylist(catalog, req, ids)
    const write = await stageSyncCatalog(disk, catalog, 'edit', sync ? 'both' : type)
    for (const { target, staged } of write.replacements) {
      if (path.basename(target) === 'export.pdb') {
        const native: typeof import('rust_package') = require('rust_package')
        native.validatePioneerExport(await fs.readFile(staged))
      }
    }
    for (const [file, stamp] of stamps)
      if ((await cleanupStat(file)).stamp !== stamp) throw new Error(mismatch)
    await guard()
    await commitUsbFiles(root, write.replacements, write.deletions, expected)
  } finally {
    await cleanupUsbStage(stage)
  }
}
