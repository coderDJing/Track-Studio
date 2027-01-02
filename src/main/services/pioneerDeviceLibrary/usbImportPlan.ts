import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  UsbImportInput,
  UsbImportLibrary,
  UsbImportPreview,
  UsbImportScope
} from '../../../shared/usbImport'
import { parseUsbOrderFile, usbOrderKeys } from '../../../shared/usbOrder'
import {
  type CatalogRow,
  type UsbCatalog,
  numberField as n,
  textField as s,
  catalogIndex,
  validateCatalog
} from './usbCatalog'
import { readUsbCatalogSources } from './usbCatalogStage'
import { loadSyncDisk, planDisk, stageSyncCatalog } from './usbSyncDisk'
import { deviceMergeView } from './usbSyncComparison'
import { deviceReferenceView } from './usbReferenceProjection'
import { usbRecovery } from './usbLocalRecovery'
import { mapUsbFiles } from './usbProgress'
import {
  assertUsbFileContainment,
  optionalUsbFileHash,
  resolveUsbFile,
  type UsbReplacement
} from './usbWriteFiles'
import {
  addImportMembers,
  createImportEditor,
  emptyUsbCatalog,
  importPlaylistPath,
  listImportPlaylists,
  nextNumber
} from './usbImportCatalog'
import {
  fileKey,
  importMemberIndexes,
  importNamespace,
  matchImportAudio
} from './usbImportIdentity'
import { importAssetIO, mediaPlanner, stageMedia, type ImportMedia } from './usbImportMedia'
import { addImportBank, validateImportCueOptions } from './usbImportBank'
import {
  associateImport,
  bindImportSources,
  exportCounter,
  type CollectionReader
} from './usbImportOrigins'

type Disk = Awaited<ReturnType<typeof loadSyncDisk>>
type Catalogs = Partial<Record<UsbImportLibrary, UsbCatalog>>
type State = UsbImportPreview['state']
const both: UsbImportLibrary[] = ['deviceLibrary', 'oneLibrary']
const issue = '设备曲库发生变化，请重新预览'

export function validateImport(input: UsbImportInput) {
  if (
    !input ||
    typeof input.rootPath !== 'string' ||
    !path.isAbsolute(input.rootPath) ||
    !Array.isArray(input.filePaths) ||
    !input.filePaths.length ||
    input.filePaths.some(
      (file) =>
        typeof file !== 'string' ||
        !path.isAbsolute(file) ||
        /^[\\/]{2}/.test(file) ||
        !/\.(mp3|flac|wav)$/i.test(file) ||
        file.includes('\0')
    ) ||
    (input.libraryType !== undefined && !both.includes(input.libraryType)) ||
    (input.scope !== undefined && input.scope !== 'both' && !both.includes(input.scope)) ||
    (input.preservePlaylistOrder !== undefined &&
      typeof input.preservePlaylistOrder !== 'boolean') ||
    (input.playlistId !== undefined &&
      (!input.libraryType ||
        input.playlistPath !== undefined ||
        !Number.isSafeInteger(input.playlistId) ||
        input.playlistId <= 0)) ||
    (input.playlistPath !== undefined &&
      (!Array.isArray(input.playlistPath) ||
        input.playlistPath.length > 256 ||
        input.playlistPath.some(
          (part) =>
            typeof part !== 'string' ||
            !part ||
            part === '.' ||
            part === '..' ||
            part.trim() !== part ||
            part.length > 255 ||
            /[\\/\x00-\x1f]/.test(part)
        )))
  )
    throw new Error('无效的 U 盘导歌请求，请选择本机 MP3、FLAC 或 WAV 文件和有效歌单')
  validateImportCueOptions(input)
}

export function selectImportScope(
  state: State,
  input: UsbImportInput,
  single?: UsbImportLibrary
): UsbImportScope {
  if (!['empty', 'single', 'separate', 'unified', 'pending'].includes(state))
    throw new Error('请在 U 盘菜单先处理冲突或恢复曲库')
  if (state === 'single') {
    if (!single || (input.scope && input.scope !== 'both' && input.scope !== single))
      throw new Error(issue)
    return input.scope ?? single
  }
  if (state === 'separate') {
    const scope = input.scope ?? input.libraryType ?? 'both'
    if (input.playlistId && scope !== 'both' && scope !== input.libraryType)
      throw new Error('请重新选择对应曲库的歌单')
    return scope
  }
  if (input.scope && input.scope !== 'both') throw new Error('此设备须同时写入两套曲库，请重新预览')
  return 'both'
}

function importCatalogs(disk: Disk, input: UsbImportInput) {
  const blank = ![...disk.hashes.values()].some(Boolean) && !disk.base
  const { report, catalog } = planDisk(disk)
  const state: State = blank ? 'empty' : report.state
  if (state === 'protected' && report.detail) throw new Error(report.detail)
  const scope = selectImportScope(
    state,
    input,
    disk.one ? 'oneLibrary' : disk.device ? 'deviceLibrary' : undefined
  )
  const managed = scope === 'both' && state !== 'separate'
  const libraries = scope === 'both' ? both : [scope]
  const originals: Catalogs = {}
  if (disk.one) originals.oneLibrary = disk.one
  if (disk.device) originals.deviceLibrary = disk.device
  const outputs: Catalogs = {}
  const logical = blank ? emptyUsbCatalog() : catalog
  for (const library of libraries) {
    const source = managed ? logical : originals[library]
    if (!source) throw new Error(issue)
    // Learn the existing device aliases before allocating IDs. A merged SQL
    // dictionary may include a second copy absent from the player's PDB.
    const local =
      managed && library === 'deviceLibrary' && disk.device && disk.one
        ? deviceReferenceView(disk.device, source, disk.one)
        : source
    outputs[library] = structuredClone(local)
  }
  const available = managed && logical ? { deviceLibrary: logical, oneLibrary: logical } : originals
  const playlists = both.flatMap((lib) => {
    const data = available[lib]
    if (!data || (state === 'single' && !originals[lib])) return []
    return listImportPlaylists(data, lib)
  })
  const playlistPath = importPlaylistPath(input, playlists)
  return { scope, state, managed, libraries, outputs, originals, playlists, playlistPath }
}

type Remember = (file: string) => Promise<string | null>
async function extendOrder(
  root: string,
  stage: string,
  library: UsbImportLibrary,
  rows: Map<number, CatalogRow>,
  change: ReturnType<typeof addImportMembers>,
  remember: Remember,
  replacements: UsbReplacement[],
  write: boolean
) {
  if (change.created || change.after.length === change.before.length) return
  const target = path.join(root, '.frkb', 'order', library + '-' + change.id + '.json')
  if (!(await remember(target))) return
  const keys = (ids: number[]) =>
    usbOrderKeys(
      root,
      ids.map((trackId) => ({
        trackId,
        filePath: resolveUsbFile(root, s(rows.get(trackId)!, 'path'))
      }))
    )
  const source = { rootPath: root, usbUuid: '', libraryType: library, playlistId: change.id }
  const previous: unknown = JSON.parse(await fs.readFile(target, 'utf8'))
  const before = keys(change.before)
  const prefs = parseUsbOrderFile(previous, source, before)
  if (!prefs) return
  const order = keys(change.after)
  // The saved keys include each track's total occurrence count. Appending a repeat
  // changes earlier keys, but existing members still occupy exactly the same positions.
  const byOldKey = new Map(before.map((key, i) => [key, order[i]]))
  const remap = (key: string) => byOldKey.get(key)!
  if (prefs.openerKey) prefs.openerKey = remap(prefs.openerKey)
  if (prefs.closerKey) prefs.closerKey = remap(prefs.closerKey)
  prefs.blocks = prefs.blocks.map((block) => ({ ...block, itemIds: block.itemIds.map(remap) }))
  const next = { version: 1, kind: library, playlistId: change.id, order, prefs }
  if (!parseUsbOrderFile(next, source, order)) throw new Error('导入会使排歌锁定或分组失效')
  if (write) {
    const staged = path.join(stage, library + '-order.json')
    await fs.writeFile(staged, JSON.stringify(next), { flag: 'wx' })
    replacements.push({ target, staged })
  }
}

function imageWriter(c: UsbCatalog) {
  const known = new Map(c.image.map((row) => [fileKey(s(row, 'path')), n(row, 'image_id')]))
  let next = nextNumber(c.image, 'image_id')
  return (file: string | undefined, fresh: boolean) => {
    if (!file) return 0
    const found = known.get(fileKey(file))
    if (found) return found
    // Keep the numeric suffix paired with its own record even when an
    // unindexed file on the volume forced the media planner to skip an ID.
    const allocated = fresh && /\/[ab](\d+)\.jpg$/.exec(file)
    if (allocated) next = Math.max(next, Number(allocated[1]))
    if (next > 0xffffffff) throw new Error('封面编号已用尽')
    const image_id = next++
    c.image.push({ image_id, path: file })
    known.set(fileKey(file), image_id)
    return image_id
  }
}

function mediaRevision(rows: ImportMedia[]) {
  return rows.map((m) => [
    m.source.file,
    m.source.hash,
    m.source.collection,
    m.audioPath,
    m.datPath,
    m.art,
    m.cues,
    m.slots,
    m.meta
  ])
}

export async function planUsbImport(
  input: UsbImportInput,
  stage: string,
  fileSystem: string,
  confirmedRevision?: string,
  io = importAssetIO,
  readSources?: CollectionReader
) {
  const root = input.rootPath
  const write = confirmedRevision !== undefined
  const expected = new Map<string, string | null>()
  const replacements: UsbReplacement[] = []
  const deletions: string[] = []
  const remember = async (file: string) => {
    await assertUsbFileContainment(root, file)
    const hash = await optionalUsbFileHash(file)
    if (expected.has(file) && expected.get(file) !== hash) throw new Error(issue)
    expected.set(file, hash)
    return hash
  }
  const sources = await readUsbCatalogSources(root, remember)
  const disk = await loadSyncDisk(root, stage, sources, await usbRecovery()?.checkpoint(root))
  if (disk.pdb) {
    const native: typeof import('rust_package') = require('rust_package')
    native.validatePioneerExport(disk.pdb)
  }
  const identity = await remember(path.join(root, '.frkb-usb-id.json'))
  const { scope, state, managed, libraries, outputs, originals, playlists, playlistPath } =
    importCatalogs(disk, input)
  const matches = await matchImportAudio(
    input.filePaths,
    root,
    originals,
    expected,
    readSources ? (list) => bindImportSources(list, root, readSources) : undefined
  )
  const memberIndexes =
    input.preservePlaylistOrder === true && playlistPath.length
      ? importMemberIndexes(input.filePaths, matches)
      : undefined
  const plan = mediaPlanner(root, originals, remember, io, managed ? outputs : undefined)
  const media = await mapUsbFiles(matches, 'prepare', (src) => plan(src, libraries), 1)
  const warnings: string[] = []
  if (state === 'pending') warnings.push('pending')
  if (state === 'single' && managed) warnings.push('complete')
  if (state === 'separate' && scope === 'both') warnings.push('separate')
  const reusedAudio = media.filter((m) => m.existing).length
  if (reusedAudio) warnings.push('reuse')
  if (readSources && matches.some((source) => !source.collection)) warnings.push('unlinked')
  if (media.length < input.filePaths.length)
    warnings.push(memberIndexes ? 'repeatedMembers' : 'duplicates')
  const ids = new Map<ImportMedia, number>()
  let next = Object.values(originals).reduce(
    (v, c) => Math.max(v, nextNumber(c.content, 'content_id')),
    1
  )
  for (const item of media) {
    if (!item.existing || libraries.some((lib) => !item.source.matches[lib])) {
      if (next > 0xffffffff) throw new Error('设备曲目编号已用尽')
      ids.set(item, next++)
    }
  }
  const targets: UsbImportPreview['targets'] = []
  const sourceEdits = new Set<number>()
  const registrations = new Map<
    ImportMedia,
    { row: CatalogRow; editor: ReturnType<typeof createImportEditor> }[]
  >()
  for (const library of libraries) {
    const c = outputs[library]!
    const editor = createImportEditor(
      c,
      library,
      managed && library === 'deviceLibrary' ? outputs.oneLibrary : undefined
    )
    const addImage = imageWriter(c)
    const origins = new Set(
      c.content.map((row) => String(row.masterDbId) + '/' + String(row.masterContentId))
    )
    const rows = catalogIndex(c.content, 'content_id')
    const before = c.content.length
    let updated = 0
    const members = media.map((item) => {
      const binding = item.source.collection
      const previous = item.source.matches[library] ?? (managed ? item.existing : undefined)
      if (previous) {
        const id = n(previous, 'content_id')
        const row = rows.get(id)
        if (!row || fileKey(s(row, 'path')) !== fileKey(s(previous, 'path'))) throw new Error(issue)
        const changed = editor.applyTags(row, item.meta)
        const relink = associateImport(
          row,
          binding,
          origins,
          changed,
          binding || managed ? item.source.matches.deviceLibrary : undefined
        )
        if (changed || relink) {
          if (relink && !warnings.includes('relink')) warnings.push('relink')
          updated++
          if (binding && library === 'deviceLibrary') sourceEdits.add(id)
        }
        return id
      }
      const peer = item.existing
      const peerId = peer ? n(peer, 'content_id') : 0
      const id = peerId && !rows.has(peerId) ? peerId : ids.get(item)!
      const masterDbId = binding?.masterDbId ?? (peer ? n(peer, 'masterDbId') : importNamespace)
      const masterContentId =
        binding?.masterContentId ?? (peer ? n(peer, 'masterContentId') : item.source.sourceId)
      const origin = masterDbId + '/' + masterContentId
      if (masterDbId && masterContentId && origins.has(origin))
        throw new Error('同一来源已关联其他曲目，请先核对曲库')
      origins.add(origin)
      const row = editor.add(item.meta, {
        id,
        collection: binding,
        masterDbId,
        masterContentId,
        audioPath: item.audioPath,
        datPath: item.datPath,
        imageId: addImage(item.art[library], !peer),
        bpm: peer ? n(peer, 'bpmx100') : item.meta.bpm,
        hotCueAutoLoad: peer ? !!n(peer, 'isHotCueAutoLoadOn') : input.hotCueAutoLoad,
        cueCount: peer
          ? n(peer, 'cueUpdateCount')
          : (item.cues?.hotCues.length ?? 0) + (item.cues?.memoryCues.length ?? 0),
        hasPhrase: false
      })
      if (binding && library === 'deviceLibrary') {
        row.informationUpdateCount = exportCounter(
          n(row, 'informationUpdateCount'),
          binding.information
        )
        if (!peer) row.cueUpdateCount = exportCounter(n(row, 'cueUpdateCount'), binding.cue)
      }
      if (peer) {
        for (const key of [
          'fileSize',
          'bitrate',
          'samplingRate',
          'fileType',
          'length',
          'bitDepth',
          'analysedBits'
        ])
          row[key] = n(peer, key)
        if (library === 'deviceLibrary')
          row.analysisDataUpdateCount = n(peer, 'analysisDataUpdateCount')
      } else {
        const pending = registrations.get(item) ?? []
        pending.push({ row, editor })
        registrations.set(item, pending)
      }
      rows.set(id, row)
      return id
    })
    const added = c.content.length - before
    const target = {
      libraryType: library,
      created: false,
      before,
      after: c.content.length,
      added,
      updated
    }
    if (playlistPath.length) {
      const change = addImportMembers(
        c,
        playlistPath,
        memberIndexes ? memberIndexes.map((index) => members[index]) : members,
        managed || input.libraryType === library ? input.playlistId : undefined,
        !!memberIndexes
      )
      target.before = change.before.length
      target.after = change.after.length
      target.created = change.created
      await extendOrder(root, stage, library, rows, change, remember, replacements, write)
    }
    if (input.hotCueBank) await addImportBank(root, input.hotCueBank, c, media, members, rows)
    validateCatalog(c)
    targets.push(target)
  }
  const bytes = media.reduce((sum, m) => sum + m.bytes, 0)
  const space = await fs.statfs(root)
  const freeBytes = space.bavail * space.bsize
  const count = (c: UsbCatalog) => c.playlist.filter((node) => !node.attribute).length
  const data = Object.values(outputs)
  const drive = {
    fileSystem,
    libraries,
    trackCount: Math.max(...data.map((c) => c.content.length)),
    playlistCount: Math.max(...data.map(count)),
    maxFolderDepth: media.reduce(
      (v, m) => Math.max(v, m.audioPath.split('/').filter(Boolean).length - 1),
      0
    ),
    maxPlaylistSize: playlistPath.length ? Math.max(...targets.map((t) => t.after)) : 0
  }
  const preview: Omit<UsbImportPreview, 'token'> = {
    state,
    scope,
    playlistPath,
    playlists,
    targets,
    newAudio: media.length - reusedAudio,
    reusedAudio,
    bytes,
    freeBytes,
    drive,
    audio: media.map((m) => ({ ...m.meta.audio, filePath: m.source.file, hotCueSlots: m.slots })),
    warnings
  }
  const revision = createHash('sha256')
    .update(
      JSON.stringify([
        disk.revision,
        identity,
        mediaRevision(media),
        [...expected].sort(([a], [b]) => a.localeCompare(b)),
        state,
        scope,
        targets,
        playlistPath,
        memberIndexes && [input.filePaths, memberIndexes],
        input.hotCueBank,
        input.hotCueAutoLoad,
        fileSystem
      ])
    )
    .digest('hex')
  if (write) {
    if (confirmedRevision !== revision)
      throw new Error('预览后源音频、歌单或设备已变化，请重新预览')
    if (bytes > freeBytes) throw new Error('U 盘剩余空间不足')
    await mapUsbFiles(
      [...registrations],
      'prepare',
      async ([item, entries], i) => {
        const result = await stageMedia(
          root,
          path.join(stage, 'media-' + i),
          item,
          replacements,
          io
        )
        for (const { row, editor } of entries) {
          row.bpmx100 = result.metadata.bpm
          editor.setAnalysisCounter(row, result.hasPhrase, item.source.collection)
          if (result.metadata.key) row.key_id = editor.keyId(result.metadata.key)
        }
      },
      1
    )
    const add = (staged: Awaited<ReturnType<typeof stageSyncCatalog>>) => {
      replacements.push(...staged.replacements)
      deletions.push(...staged.deletions)
    }
    if (managed) {
      const device = outputs.deviceLibrary!
      const view = disk.device ? deviceMergeView(device, disk.device) : device
      if (sourceEdits.size) {
        const changed = catalogIndex(device.content, 'content_id')
        for (const row of view.content) {
          const id = n(row, 'content_id')
          if (sourceEdits.has(id))
            row.informationUpdateCount = changed.get(id)!.informationUpdateCount
        }
      }
      add(
        await stageSyncCatalog(
          disk,
          outputs.oneLibrary!,
          'edit',
          'both',
          view,
          undefined,
          sourceEdits
        )
      )
    } else {
      for (const library of libraries) {
        const output = outputs[library]!
        add(
          await stageSyncCatalog(
            disk,
            output,
            'edit',
            library,
            library === 'deviceLibrary' ? output : undefined,
            undefined,
            sourceEdits
          )
        )
      }
    }
  }
  return { preview, revision, expected, replacements, deletions, libraries }
}
