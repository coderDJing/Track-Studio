import fs from 'node:fs/promises'
import path from 'node:path'
import type { UsbImportLibrary } from '../../../shared/usbImport'
import { type CatalogRow, numberField as n, textField as s, type UsbCatalog } from './usbCatalog'
import { probeHotCueSlots } from './compatibility/slots'
import {
  readUsbImportCues,
  readUsbImportMetadata,
  stageUsbImportAssets,
  usbImportAnlzBucket
} from './importAssets'
import { fileKey, type MatchedAudio } from './usbImportIdentity'
import {
  assertUsbFileContainment,
  resolveUsbFile,
  usbAnalysisFamily,
  usbFileHash,
  type UsbReplacement
} from './usbWriteFiles'
import { parseUsbAnlz } from './usbAnlzContainer'
import { usbArtworkPair, usesSharedUsbArtwork } from './usbArtworkPaths'
import { type ImportMetadata, nextExportId } from './usbImportCatalog'

type Cues = Awaited<ReturnType<typeof readUsbImportCues>>
export const importAssetIO = { readUsbImportCues, readUsbImportMetadata, stageUsbImportAssets }
export type ImportMedia = {
  source: MatchedAudio
  meta: ImportMetadata
  audioPath: string
  datPath: string
  cues?: Cues
  slots?: number[]
  existing?: CatalogRow
  art: Partial<Record<UsbImportLibrary, string>>
  bytes: number
}

const emptySegment = { artist: 'UnknownArtist', album: 'UnknownAlbum', stem: 'Track' }

function clean(name: string, kind: keyof typeof emptySegment) {
  const folder = kind !== 'stem'
  const limit = folder ? 48 : 82
  let part = name.normalize('NFC')
  // An original final dot becomes "_". A dot exposed by clipping is trimmed below.
  if (folder) part = part.trim().replaceAll('~', '_').replace(/\.$/, '_')
  part = part.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
  let value = ''
  for (const letter of part) {
    if (value.length + letter.length > limit) break
    value += letter
  }
  value = value.trim().replace(/[. ]+$/g, '')
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(value)) value = '_' + value
  return value || emptySegment[kind]
}

export function usbImportAudioFolder(artist: string, album: string) {
  return '/Contents/' + clean(artist, 'artist') + '/' + clean(album, 'album') + '/'
}

const analyzePaths = (name: string) => [
  name,
  name.replace(/\.DAT$/i, '.EXT'),
  name.replace(/\.DAT$/i, '.2EX')
]

export function mediaPlanner(
  root: string,
  catalogs: Partial<Record<UsbImportLibrary, UsbCatalog>>,
  remember: (file: string) => Promise<string | null>,
  io = importAssetIO,
  planned?: Partial<Record<UsbImportLibrary, UsbCatalog>>
) {
  const taken = new Set<string>()
  const sharedCovers = usesSharedUsbArtwork(
    catalogs.deviceLibrary?.image.map((row) => s(row, 'path')) ?? [],
    catalogs.oneLibrary?.image.map((row) => s(row, 'path')) ?? []
  )
  let pictureNumber = 0
  for (const c of Object.values(catalogs)) {
    for (const row of c.content) {
      taken.add(fileKey(s(row, 'path')))
      if (row.analysisDataFilePath) taken.add(fileKey(s(row, 'analysisDataFilePath')))
    }
    for (const row of c.image) {
      taken.add(fileKey(s(row, 'path')))
      pictureNumber = Math.max(pictureNumber, n(row, 'image_id'))
    }
  }
  // Native a/b artwork on merged volumes has independent high-water marks.
  // The shared c series instead represents one file pair for both libraries.
  const counter = (library: UsbImportLibrary) => {
    if (sharedCovers || !planned?.deviceLibrary || !planned.oneLibrary) return pictureNumber
    return library === 'deviceLibrary'
      ? nextExportId(planned.deviceLibrary, 'image', planned.oneLibrary) - 1
      : nextExportId(planned.oneLibrary, 'image') - 1
  }
  const pictures = { deviceLibrary: counter('deviceLibrary'), oneLibrary: counter('oneLibrary') }
  const reserve = async (files: string[]) => {
    for (const file of files) {
      if (taken.has(fileKey(file))) return false
      const target = resolveUsbFile(root, file)
      await assertUsbFileContainment(root, target)
      try {
        await fs.lstat(target)
        return false
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    for (const file of files) {
      taken.add(fileKey(file))
      if ((await remember(resolveUsbFile(root, file))) !== null) throw new Error('设备文件已变化')
    }
    return true
  }
  return async function plan(
    source: MatchedAudio,
    libraries: UsbImportLibrary[]
  ): Promise<ImportMedia> {
    const meta = await io.readUsbImportMetadata(source.file)
    const { deviceLibrary: device, oneLibrary: one } = source.matches
    const existing = one ?? device
    if (existing) {
      const owner = one ? catalogs.oneLibrary : catalogs.deviceLibrary
      const audioPath = s(existing, 'path')
      const datPath = s(existing, 'analysisDataFilePath')
      const slots = new Set<number>()
      let known = true
      const seen = new Set<string>()
      for (const row of new Set([device, one])) {
        if (!row) continue
        const analysis = s(row, 'analysisDataFilePath')
        if (!analysis) {
          known = false
          continue
        }
        if (seen.has(fileKey(analysis))) continue
        seen.add(fileKey(analysis))
        for (const file of analyzePaths(analysis)) {
          const hash = await remember(resolveUsbFile(root, file))
          if (!hash && file === analysis) throw new Error('复用音频缺少原分析文件，请先核对设备')
        }
        const found = await probeHotCueSlots(
          root,
          analysis,
          new AbortController().signal,
          fileKey(s(row, 'path'))
        )
        if (!found) known = false
        else found.forEach((slot) => slots.add(slot))
      }
      const art: ImportMedia['art'] = {}
      for (const library of libraries) {
        if (source.matches[library]) continue
        if (!datPath) throw new Error('原库没有可共享的分析文件，请先检查曲库')
        const image = owner?.image.find((row) => row.image_id === existing.image_id)
        if (image) {
          const file = s(image, 'path')
          if (!(await remember(resolveUsbFile(root, file)))) throw new Error('原库缺少引用的封面')
          art[library] = file
        }
      }
      return {
        source,
        meta,
        audioPath,
        datPath,
        existing,
        art,
        bytes: 0,
        slots: known ? [...slots] : undefined
      }
    }
    const parsed = path.parse(source.file)
    const folder = usbImportAudioFolder(meta.artist, meta.album)
    const stem = clean(parsed.name, 'stem')
    let audioPath = ''
    for (let i = 0; i < 10000; i++) {
      const attempt = folder + stem + (i ? ' ' + i : '') + parsed.ext.toLowerCase()
      if (await reserve([attempt])) {
        audioPath = attempt
        break
      }
    }
    if (!audioPath) throw new Error('无法分配音频路径')
    const bucket = usbImportAnlzBucket(audioPath)
    if (!/^P[a-f0-9]{3}\/[a-f0-9]{8}$/i.test(bucket)) throw new Error('分析目录无效')
    let datPath = ''
    for (let i = 0; i < 10000; i++) {
      const attempt = '/PIONEER/USBANLZ/' + bucket + '/ANLZ' + String(i).padStart(4, '0') + '.DAT'
      if (await reserve(usbAnalysisFamily(attempt))) {
        datPath = attempt
        break
      }
    }
    if (!datPath) throw new Error('无法分配分析路径')
    const art: ImportMedia['art'] = {}
    if (meta.hasArtwork) {
      for (;;) {
        for (const library of libraries) {
          const number = ++pictures[library]
          if (number >= 1000000) throw new Error('封面编号已用尽')
          const folder =
            '/PIONEER/Artwork/' + String(1 + Math.floor(number / 20)).padStart(5, '0') + '/'
          const prefix = sharedCovers ? 'c' : library === 'deviceLibrary' ? 'a' : 'b'
          art[library] = folder + prefix + number + '.jpg'
        }
        if (await reserve([...new Set(Object.values(art))].flatMap(usbArtworkPair))) break
      }
    }
    const cues = await io.readUsbImportCues(source.file)
    const slots = cues.hotCues.map((cue) => cue.slot)
    // Estimate for the dialog. Check actual staged sizes and backups again before publication.
    const bytes =
      source.size +
      Math.ceil(meta.length * 2400) +
      65536 +
      new Set(Object.values(art)).size * 131072
    return { source, meta, audioPath, datPath, cues, slots, art, bytes }
  }
}

export async function stageMedia(
  root: string,
  stage: string,
  media: ImportMedia,
  replacements: UsbReplacement[],
  io = importAssetIO
) {
  if (media.existing) throw new Error('禁止覆盖已共享的分析文件')
  await fs.mkdir(stage)
  const { source, audioPath, datPath } = media
  const add = (name: string, staged: string) =>
    replacements.push({ target: resolveUsbFile(root, name), staged })
  const result = await io.stageUsbImportAssets(source.file, audioPath, stage)
  if (
    JSON.stringify(media.cues) !==
    JSON.stringify({ hotCues: result.hotCues, memoryCues: result.memoryCues })
  )
    throw new Error('Cue 在分析期间发生变化，请重新预览')
  const copy = path.join(stage, 'audio' + path.extname(audioPath))
  await fs.copyFile(source.file, copy, fs.constants.COPYFILE_EXCL)
  if ((await usbFileHash(copy)) !== source.hash) throw new Error('源音频在分析期间变化，请重新预览')
  add(audioPath, copy)
  const files = [result.dat, result.ext, result.twoEx]
  for (const [index, name] of analyzePaths(datPath).entries()) {
    const file = files[index]
    const data = parseUsbAnlz(await fs.readFile(file))
    const owner = data.sections.find((section) => section.kind === 'PPTH')?.bytes
    if (!owner || owner.subarray(16).swap16().toString('utf16le').replace(/\0+$/, '') !== audioPath)
      throw new Error('分析文件引用的音频路径不一致')
    add(name, file)
  }
  for (const art of new Set(Object.values(media.art))) {
    if (!result.artwork) throw new Error('无法生成歌曲封面')
    const [small, medium] = usbArtworkPair(art)
    add(small, result.artwork.small)
    add(medium, result.artwork.medium)
  }
  return result
}
