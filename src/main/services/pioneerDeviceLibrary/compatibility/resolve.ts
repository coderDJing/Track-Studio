import fs from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type {
  CatalogSource,
  CatalogTrack,
  Library,
  ResolvedTrack
} from '../../../../shared/usbCompatibilityCatalog'
import type { IPioneerPlaylistTrack, ISongInfo, ISongMemoryCue } from '../../../../types/globals'
import { resolveAudioTimeBasisOffsetMsForFile } from '../../audioTimeBasisOffset'
import { attachPioneerAnlzRuntime } from '../tree'
import { assertUsbFileContainment, resolveUsbFile } from '../usbWriteFiles'
import { inspectCleanupAnalysis } from '../usbCleanupScanProbe'
import type { LibraryData, Media } from './read'
import { analysisFiles } from './slots'

const changed = '设备曲目或分析文件已变化，请重新检查'

async function fingerprint(root: string, file: string) {
  await assertUsbFileContainment(root, file)
  try {
    const stat = await fs.lstat(file, { bigint: true })
    if (!stat.isFile() || stat.nlink > 1n) throw new Error(changed)
    return {
      size: Number(stat.size),
      mtimeMs: Number(stat.mtimeMs),
      token: [stat.size, stat.mtimeNs, stat.ctimeNs, stat.dev, stat.ino].join('/')
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
}

type Stamps = Map<string, string | undefined>

async function checkAnalysis(root: string, media: Media, stamps: Stamps, signal: AbortSignal) {
  if (!media.entry.analyzePath) return
  const files = analysisFiles(root, media.entry.analyzePath)
  let usable = true
  for (const file of files) {
    signal.throwIfAborted()
    const stat = await fingerprint(root, file)
    stamps.set(file, stat?.token)
    if (!stat) {
      if (file === files[0]) usable = false
      continue
    }
    if (stat.size > 64 * 1024 * 1024) return
    const handle = await fs.open(file, 'r')
    try {
      const info = await inspectCleanupAnalysis(handle, stat.size, signal)
      if (!info.valid || (info.owner && info.owner !== media.id)) return
    } finally {
      await handle.close()
    }
  }
  return usable ? media.entry.analyzePath : undefined
}

function asRow(
  media: Media,
  filePath: string,
  library: Library,
  analyzePath: string | undefined
): IPioneerPlaylistTrack {
  const fileName = path.basename(filePath)
  const fileFormat = path.extname(filePath).slice(1).toLowerCase()
  const durationSec = media.durationSec ?? 0
  return {
    rowKey: library + ':' + media.entry.trackId,
    playlistId: 0,
    playlistName: '',
    entryIndex: 0,
    trackId: media.entry.trackId,
    title: media.title,
    artist: media.artist,
    album: '',
    label: '',
    genre: '',
    filePath,
    fileName,
    fileFormat,
    container: fileFormat,
    analyzePath,
    bpm: media.entry.bpm,
    durationSec,
    duration: durationSec
      ? Math.floor(durationSec / 60) + ':' + String(Math.floor(durationSec % 60)).padStart(2, '0')
      : ''
  }
}

const mark = (cue: ISongMemoryCue) => ({
  sec: cue.sec,
  comment: cue.comment ?? '',
  color: cue.color ?? '',
  colorIndex: cue.colorIndex ?? 0,
  activeLoop: !!cue.activeLoop,
  isLoop: !!cue.isLoop,
  loopEndSec: cue.loopEndSec,
  loopNumerator: cue.loopNumerator,
  loopDenominator: cue.loopDenominator
})

export function comparePerformance(
  a: ISongInfo,
  b: ISongInfo,
  deviceBpm?: number,
  oneBpm?: number
): ResolvedTrack['comparison'] {
  if ((deviceBpm && oneBpm && deviceBpm !== oneBpm) || (a.bpm && b.bpm && a.bpm !== b.bpm))
    return 'different'
  const hot = (song: ISongInfo) =>
    song.hotCues?.map((cue) => ({ slot: cue.slot, ...mark(cue) })).sort((x, y) => x.slot - y.slot)
  const memory = (song: ISongInfo) =>
    song.memoryCues?.map((cue) => ({ order: cue.order, ...mark(cue) }))
  if (
    (a.hotCues && b.hotCues && !isDeepStrictEqual(hot(a), hot(b))) ||
    (a.memoryCues && b.memoryCues && !isDeepStrictEqual(memory(a), memory(b))) ||
    (a.rekordboxGridEntries?.length &&
      b.rekordboxGridEntries?.length &&
      !isDeepStrictEqual(a.rekordboxGridEntries, b.rekordboxGridEntries))
  )
    return 'different'
  // Missing or unparseable data cannot prove that two editable exports are equivalent.
  if (
    !a.hotCues ||
    !b.hotCues ||
    !a.memoryCues ||
    !b.memoryCues ||
    !a.rekordboxGridEntries?.length ||
    !b.rekordboxGridEntries?.length ||
    !a.beatGridMap ||
    !b.beatGridMap
  )
    return 'unknown'
  if (!isDeepStrictEqual(a.beatGridMap, b.beatGridMap)) return 'different'
  if (!(deviceBpm || a.bpm) || !(oneBpm || b.bpm)) return 'unknown'
  return !!deviceBpm === !!oneBpm && !!a.bpm === !!b.bpm ? 'same' : 'unknown'
}

type Pending = { library: Library; media: Media; row: IPioneerPlaylistTrack; item: ResolvedTrack }

export async function deepRead(
  source: CatalogSource,
  data: LibraryData[],
  selected: CatalogTrack[],
  signal: AbortSignal
) {
  const root = source.rootPath
  const result: ResolvedTrack[] = []
  const stamps: Stamps = new Map()
  for (let start = 0; start < selected.length; start += 16) {
    const pending: Pending[] = []
    for (const track of selected.slice(start, start + 16)) {
      signal.throwIfAborted()
      const file = resolveUsbFile(root, track.path)
      const stat = await fingerprint(root, file)
      if (!stat || !stat.size) throw new Error(changed)
      stamps.set(file, stat.token)
      const item: ResolvedTrack = { id: track.id, bytes: stat.size, comparison: 'single' }
      result.push(item)
      const checked = new Map<string, string | undefined>()
      for (const db of data) {
        const library = db.libraryType
        const entry = track.entries[library]
        if (!entry) continue
        if (entry.ambiguous) throw new Error('同一音频在该曲库中有多条记录，无法确认打点来源')
        const media = db.tracks.get(entry.trackId)
        if (!media || media.id !== track.id) throw new Error(changed)
        const analysis = entry.analyzePath
        if (analysis && !checked.has(analysis))
          checked.set(analysis, await checkAnalysis(root, media, stamps, signal))
        const row = asRow(media, file, library, analysis ? checked.get(analysis) : undefined)
        pending.push({ library, media, row, item })
      }
      if (checked.size) await resolveAudioTimeBasisOffsetMsForFile(file, stat)
    }
    signal.throwIfAborted()
    const enriched = await attachPioneerAnlzRuntime(
      root,
      pending.map((p) => p.row),
      { includeCues: true }
    )
    pending.forEach(({ item, library, media }, i) => {
      const row = enriched[i]
      if (!row || row.fileMissing) throw new Error(changed)
      item[library] = {
        ...row,
        // DeviceSQL point rows lack ANLZ colors, labels and loop details. Prefer
        // a complete native ANLZ for those exports. SQL Cue rows in OneLibrary
        // can instead describe independent points on a shared analysis file.
        ...(library === 'oneLibrary' || (!row.hotCues?.length && !row.memoryCues?.length)
          ? media.native
          : undefined),
        cover: null,
        bitrate: row.bitrate,
        externalSourceKind: 'usb',
        externalWaveformRootPath: root,
        externalAnalyzePath: row.analyzePath,
        beatGridSource: row.beatGridMap ? 'rekordbox' : undefined,
        pioneerUsbSource: {
          rootPath: root,
          usbUuid: source.usbUuid,
          libraryType: library,
          trackId: row.trackId
        }
      }
    })
  }
  for (const [file, stamp] of stamps) {
    signal.throwIfAborted()
    if ((await fingerprint(root, file))?.token !== stamp) throw new Error(changed)
  }
  result.forEach((item, i) => {
    if (item.deviceLibrary && item.oneLibrary) {
      const entries = selected[i].entries
      item.comparison = comparePerformance(
        item.deviceLibrary,
        item.oneLibrary,
        entries.deviceLibrary?.bpm,
        entries.oneLibrary?.bpm
      )
    }
  })
  return result
}
