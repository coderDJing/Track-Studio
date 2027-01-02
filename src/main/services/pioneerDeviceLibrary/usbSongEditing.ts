import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  PioneerUsbSongEditRequest,
  PioneerUsbSongEditResponse,
  PioneerUsbSongEditResult
} from '../../../shared/pioneerUsbEditing'
import { upsertSongHotCueDefinition } from '../../../shared/hotCues'
import {
  pioneerUsbCueColorIndex,
  pioneerUsbMemoryCueDisplayColor
} from '../../../shared/pioneerUsbCueColors'
import { isValidFrkbEnergyCommentTag } from '../../../shared/djFrkbAnalysis'
import { isValidTrackColorId, isValidTrackRating } from '../../../shared/trackAttributes'
import { resolveCanonicalClassicKey } from '../../../shared/keyDisplay'
import { setSongActiveLoop, upsertSongMemoryCueDefinition } from '../../../shared/memoryCues'
import {
  createSongBeatGridMapV2FromRekordboxEntries,
  normalizeSongBeatGridMapV2
} from '../../../shared/songBeatGridMapV2'
import { emitSongHotCuesUpdated } from '../songHotCueEvents'
import { emitSongMemoryCuesUpdated } from '../songMemoryCueEvents'
import { emitSongGridUpdated } from '../songGridEvents'
import { emitSongTrackAttributesUpdated } from '../songTrackAttributeEvents'
import { normalizeRequiredPioneerCueDump } from './cues'
import { readPioneerCuesInWorker } from './workerPool'
import { resolveUsbFile, usbFileHash } from './usbWriteFiles'
import { parseUsbAnlz, validateUsbCues } from './usbAnlzWrite'
import { executePioneerUsbWrite, type UsbWriteOperationResolver } from './usbWrite'
import type {
  PioneerUsbWriteRequest,
  PioneerUsbWriteResponse
} from '../../../shared/pioneerUsbWrite'
import { requiresPioneerUsbDeleteConfirmation } from '../../../shared/pioneerUsbWrite'

const queue = new Map<string, Promise<unknown>>()
const pathKey = (value: string) =>
  process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value)

/** Resolve a small edit against the same fingerprinted snapshot that will be committed. */
export const createUsbSongEditResolver =
  (
    request: PioneerUsbSongEditRequest,
    result: PioneerUsbSongEditResult,
    onAnalyzePath: (file: string) => void
  ): UsbWriteOperationResolver =>
  async (root, snapshots, remember, stage) => {
    const track = snapshots[request.source.libraryType]?.tracks.find(
      (item) => item.id === request.source.trackId
    )
    if (!track || pathKey(resolveUsbFile(root, track.filePath)) !== pathKey(request.filePath))
      throw new Error('U 盘曲目已变化，请重新加载曲目')
    if (request.edit.kind === 'set-key')
      return { kind: 'set-key', trackId: track.id, key: request.edit.key }
    if (request.edit.kind === 'set-energy-comment')
      return {
        kind: 'set-energy-comment',
        trackId: track.id,
        commentTag: request.edit.commentTag
      }
    if (request.edit.kind === 'set-track-attributes') {
      if (request.edit.rating !== undefined) result.rating = request.edit.rating
      if (request.edit.colorId !== undefined) result.colorId = request.edit.colorId
      return {
        kind: 'set-track-attributes',
        updates: [
          {
            trackId: track.id,
            ...(request.edit.rating !== undefined ? { rating: request.edit.rating } : {}),
            ...(request.edit.colorId !== undefined ? { colorId: request.edit.colorId } : {})
          }
        ]
      }
    }
    const analyze = resolveUsbFile(root, track.analyzePath)
    onAnalyzePath(analyze)
    if (request.edit.kind === 'replace-grid')
      throw new Error('整份替换拍网请通过 rekordbox 网格计划提交')
    if (request.edit.kind === 'shift-grid')
      return {
        kind: 'shift-grid',
        trackId: track.id,
        offsetMs: request.edit.offsetMs,
        plan: request.edit.plan
      }

    const cueDirectory = path.join(stage, 'cue-source')
    await fs.mkdir(cueDirectory)
    const stem = analyze.replace(/\.(DAT|EXT|2EX|3EX)$/i, '')
    for (const extension of ['DAT', 'EXT', '2EX', '3EX', 'CUE']) {
      const file = `${stem}.${extension}`
      const hash = await remember(file)
      if (hash === null) continue
      const copy = path.join(cueDirectory, path.basename(file))
      await fs.copyFile(file, copy)
      if ((await usbFileHash(copy)) !== hash) throw new Error('读取期间 U 盘标点发生变化')
    }
    let cues: ReturnType<typeof normalizeRequiredPioneerCueDump> | undefined
    let readError: unknown
    await readPioneerCuesInWorker([path.join(cueDirectory, path.basename(analyze))], (progress) => {
      const item = progress as { dump?: Parameters<typeof normalizeRequiredPioneerCueDump>[0] }
      try {
        cues = normalizeRequiredPioneerCueDump(item?.dump)
      } catch (error) {
        readError = error
      }
    })
    if (readError) throw readError
    if (!cues?.hotCues || !cues.memoryCues) throw new Error('未能完整读取 U 盘标点')
    let hotCues = cues.hotCues
    let memoryCues = cues.memoryCues
    const edit = request.edit
    if (
      (edit.kind === 'set-hot-cue' || edit.kind === 'add-memory-cue') &&
      Boolean(edit.cue?.isLoop) !== (edit.cue?.loopEndSec !== undefined)
    )
      throw new Error('Loop 状态与终点不一致')
    if (edit.kind === 'set-hot-cue') {
      const previous = hotCues.find((cue) => cue.slot === edit.cue.slot)
      const updated = upsertSongHotCueDefinition(previous ? [previous] : [], {
        ...edit.cue,
        colorIndex: pioneerUsbCueColorIndex(edit.cue, true),
        source: 'rekordbox'
      })[0]
      if (edit.cue.comment === undefined) updated.comment = previous?.comment
      hotCues = [...hotCues.filter((cue) => cue.slot !== edit.cue.slot), updated].sort(
        (a, b) => a.slot - b.slot
      )
    }
    if (edit.kind === 'delete-hot-cue') hotCues = hotCues.filter((cue) => cue.slot !== edit.slot)
    if (edit.kind === 'add-memory-cue') {
      const previous = memoryCues.find(
        (cue) =>
          Math.round(cue.sec * 1000) === Math.round(edit.cue.sec * 1000) &&
          Boolean(cue.isLoop) === Boolean(edit.cue.isLoop) &&
          Math.round((cue.loopEndSec || 0) * 1000) === Math.round((edit.cue.loopEndSec || 0) * 1000)
      )
      const updated = upsertSongMemoryCueDefinition(previous ? [previous] : [], {
        ...edit.cue,
        source: 'rekordbox'
      })[0]
      const colorIndex = pioneerUsbCueColorIndex(edit.cue, false)
      if (colorIndex !== undefined) {
        updated.colorIndex = colorIndex
        Object.assign(updated, pioneerUsbMemoryCueDisplayColor(colorIndex))
      }
      if (previous) updated.comment = previous.comment
      memoryCues = [...memoryCues.filter((cue) => cue !== previous), updated].sort(
        (a, b) => a.sec - b.sec
      )
    }
    if (edit.kind === 'set-active-loop') {
      memoryCues = setSongActiveLoop(memoryCues, edit.sec, edit.loopEndSec, edit.activeLoop)
    }
    if (edit.kind === 'delete-memory-cue') {
      const hasIdentity = edit.isLoop !== undefined || edit.loopEndSec !== undefined
      const targetSecMs = Math.round(edit.sec * 1000)
      const targetIsLoop = Boolean(edit.isLoop)
      const targetLoopEndMs = targetIsLoop ? Math.round((edit.loopEndSec || 0) * 1000) : 0
      memoryCues = memoryCues.filter((cue) => {
        if (Math.round(cue.sec * 1000) !== targetSecMs) return true
        if (!hasIdentity) return false
        const cueIsLoop = Boolean(cue.isLoop)
        const cueLoopEndMs = cueIsLoop ? Math.round((cue.loopEndSec || 0) * 1000) : 0
        return cueIsLoop !== targetIsLoop || cueLoopEndMs !== targetLoopEndMs
      })
    }
    result.hotCues = hotCues
    result.memoryCues = memoryCues
    return { kind: 'set-cues', trackId: track.id, hotCues, memoryCues }
  }

const runEdit = async (
  request: PioneerUsbSongEditRequest,
  owner: number
): Promise<PioneerUsbSongEditResponse> => {
  try {
    const source = request?.source
    if (
      !source ||
      typeof source.rootPath !== 'string' ||
      !['deviceLibrary', 'oneLibrary', 'engineLibrary'].includes(source.libraryType) ||
      !Number.isSafeInteger(source.trackId) ||
      source.trackId <= 0 ||
      typeof request.filePath !== 'string' ||
      !path.isAbsolute(request.filePath) ||
      !request.edit ||
      ![
        'set-hot-cue',
        'delete-hot-cue',
        'add-memory-cue',
        'set-active-loop',
        'delete-memory-cue',
        'shift-grid',
        'replace-grid',
        'set-key',
        'set-energy-comment',
        'set-track-attributes'
      ].includes(request.edit.kind)
    )
      throw new Error('无效 U 盘曲目编辑请求')
    const edit = request.edit
    if (edit.kind === 'set-hot-cue') validateUsbCues([edit.cue], [])
    if (edit.kind === 'add-memory-cue') validateUsbCues([], [edit.cue])
    if (edit.kind === 'set-active-loop') {
      if (source.libraryType === 'engineLibrary') throw new Error('此操作只支持 rekordbox')
      validateUsbCues([], [edit], source.libraryType)
    }
    if (
      edit.kind === 'delete-hot-cue' &&
      (!Number.isSafeInteger(edit.slot) || edit.slot < 0 || edit.slot > 7)
    )
      throw new Error('无效 Hot Cue 槽位')
    if (
      edit.kind === 'delete-memory-cue' &&
      (typeof edit.sec !== 'number' ||
        !Number.isFinite(edit.sec) ||
        edit.sec < 0 ||
        (edit.loopEndSec !== undefined &&
          (typeof edit.loopEndSec !== 'number' ||
            !Number.isFinite(edit.loopEndSec) ||
            edit.loopEndSec < 0)))
    )
      throw new Error('无效 Memory Cue 时间')
    if (
      edit.kind === 'shift-grid' &&
      (!Number.isSafeInteger(edit.offsetMs) || Math.abs(edit.offsetMs) > 60000)
    )
      throw new Error('网格平移必须使用整数毫秒')
    if (edit.kind === 'shift-grid' && edit.plan && source.libraryType === 'engineLibrary')
      throw new Error('此网格操作只支持 rekordbox')
    if (edit.kind === 'replace-grid' && source.libraryType !== 'engineLibrary')
      throw new Error('此网格替换操作仅用于 Engine DJ')
    if (
      edit.kind === 'replace-grid' &&
      !normalizeSongBeatGridMapV2(edit.beatGridMap, { allowSingleClip: true })
    )
      throw new Error('无效的拍网数据')
    if (
      edit.kind === 'set-key' &&
      (typeof edit.key !== 'string' || !resolveCanonicalClassicKey(edit.key))
    )
      throw new Error('不支持写入该调性')
    if (edit.kind === 'set-energy-comment' && !isValidFrkbEnergyCommentTag(edit.commentTag))
      throw new Error('无效的能量备注标签')
    if (edit.kind === 'set-track-attributes') {
      if (source.libraryType === 'engineLibrary') {
        throw new Error('当前曲库不支持直接修改评分或颜色标签')
      }
      if (edit.rating === undefined && edit.colorId === undefined) {
        throw new Error('必须提供评分或颜色标签变更')
      }
      if (edit.rating !== undefined && !isValidTrackRating(edit.rating)) {
        throw new Error('评分超出有效范围（0-5）')
      }
      if (edit.colorId !== undefined && !isValidTrackColorId(edit.colorId)) {
        throw new Error('颜色标签编号超出有效范围（0-8）')
      }
    }
    const result: PioneerUsbSongEditResult = { filePath: request.filePath }
    let analyze = ''
    const committed = await executePioneerUsbWrite(
      {
        rootPath: source.rootPath,
        sharedAnalysisRevision: request.sharedAnalysisRevision,
        usbUuid: source.usbUuid,
        libraryType: source.libraryType,
        operation: { kind: 'shift-grid', trackId: source.trackId, offsetMs: 0 }
      },
      owner,
      source.libraryType === 'engineLibrary'
        ? undefined
        : createUsbSongEditResolver(request, result, (file) => {
            analyze = file
          }),
      async (replacements) => {
        if (source.libraryType === 'engineLibrary' || request.edit.kind !== 'shift-grid') return
        const file =
          replacements.find((item) => pathKey(item.target) === pathKey(analyze))?.staged || analyze
        const grid = parseUsbAnlz(await fs.readFile(file)).sections.find(
          (s) => s.kind === 'PQTZ'
        )?.bytes
        if (!grid || grid.length < 24 || grid.length !== 24 + grid.readUInt32BE(20) * 8)
          throw new Error('未能读取待保存的 U 盘网格')
        result.rekordboxGridEntries = Array.from({ length: grid.readUInt32BE(20) }, (_, index) => ({
          beatNumber: grid.readUInt16BE(24 + index * 8),
          bpm: grid.readUInt16BE(26 + index * 8) / 100,
          timeMs: grid.readUInt32BE(28 + index * 8)
        }))
      },
      source.libraryType === 'engineLibrary' ? { request, result } : undefined
    )
    if (!committed.ok) return committed
    if (source.libraryType !== 'engineLibrary')
      result.usbScope = { source, libraries: committed.result.libraries }
    if (result.rekordboxGridEntries) {
      const beatGridMap = createSongBeatGridMapV2FromRekordboxEntries(result.rekordboxGridEntries)
      emitSongGridUpdated({
        filePath: result.filePath,
        beatGridMap,
        ...(result.usbScope
          ? { usbScope: result.usbScope, bpm: result.rekordboxGridEntries[0]?.bpm }
          : { bpm: result.rekordboxGridEntries[0]?.bpm }),
        rekordboxGridEntries: result.rekordboxGridEntries
      })
    } else if (result.hotCues || result.memoryCues) {
      emitSongHotCuesUpdated(result)
      emitSongMemoryCuesUpdated(result)
    } else if (result.rating !== undefined || result.colorId !== undefined) {
      emitSongTrackAttributesUpdated([
        {
          filePath: result.filePath,
          ...(result.rating !== undefined ? { rating: result.rating } : {}),
          ...(result.colorId !== undefined ? { colorId: result.colorId } : {}),
          ...(result.usbScope ? { usbScope: result.usbScope } : {})
        }
      ])
    }
    return { ok: true, result }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

const enqueueEdit = <T>(rootPath: string, task: () => Promise<T>): Promise<T> => {
  const key = pathKey(rootPath)
  const previous = queue.get(key) || Promise.resolve()
  const pending = previous.catch(() => undefined).then(task)
  queue.set(key, pending)
  void pending
    .finally(() => {
      if (queue.get(key) === pending) queue.delete(key)
    })
    .catch(() => undefined)
  return pending
}

export const editPioneerUsbSong = (request: PioneerUsbSongEditRequest, owner: number) =>
  enqueueEdit(String(request?.source?.rootPath || ''), () => runEdit(request, owner))

export const waitForPioneerUsbEdits = async (rootPath: string) => {
  const key = pathKey(rootPath)
  while (queue.has(key)) await queue.get(key)?.catch(() => undefined)
}

export const writePioneerUsbOperation = (
  request: PioneerUsbWriteRequest,
  owner: number
): Promise<PioneerUsbWriteResponse> =>
  enqueueEdit(String(request?.rootPath || ''), async () => {
    if (!request?.operation || requiresPioneerUsbDeleteConfirmation(request.operation.kind))
      return { ok: false, error: '删除操作必须经过删除确认' }
    return executePioneerUsbWrite(request, owner)
  })
