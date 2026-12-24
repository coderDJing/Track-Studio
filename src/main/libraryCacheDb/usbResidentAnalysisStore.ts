import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { log } from '../log'
import { reportCaughtError, reportFileError } from '../caughtError'
import {
  decodeMixxxWaveformData,
  encodeMixxxWaveformData,
  MIXXX_WAVEFORM_CACHE_VERSION,
  type MixxxWaveformData
} from '../waveformCodec'
import { buildLiteSongInfo } from '../services/songInfoLite'
import type { ISongInfo } from '../../types/globals'
import { stripBeatThisDebugInfo } from './pathResolvers'
import { stripSongCoreAnalysisFields, type SongCoreAnalysisClearFields } from './songCache'
import type {
  ExternalAnalysisCacheEntry,
  ExternalAnalysisContext,
  ExternalAnalysisWriteOptions
} from './externalAnalysisCache'

export const USB_RESIDENT_SOURCE_KIND = 'dj-usb' as const

const FRKB_DIR_NAME = '.frkb'
const ANALYSIS_DIR_NAME = 'analysis'
const MANIFEST_FILE_NAME = 'manifest.json'
const WAVEFORMS_DIR_NAME = 'waveforms'
const MANIFEST_VERSION = 1
const FLUSH_DEBOUNCE_MS = 180
/** FAT32 修改时间精度为 2 秒，预留 2 秒容差避免跨系统挂载误判失效。 */
const FAT_MTIME_TOLERANCE_MS = 2000

type StoredWaveformMeta = {
  fileName: string
  version: number
  sampleRate: number
  step: number
  duration: number
  frames: number
  bytes: number
}

export type UsbResidentManifestEntry = {
  relativePath: string
  size: number
  mtimeMs: number
  updatedAtMs: number
  info: ISongInfo
  waveform?: StoredWaveformMeta
}

type UsbResidentManifestFile = {
  version: number
  updatedAtMs: number
  entries: Record<string, UsbResidentManifestEntry>
}

type RootMemoryState = {
  rootPath: string
  entries: Map<string, UsbResidentManifestEntry>
  diskStamp: string | null
  loaded: boolean
  dirty: boolean
  flushTimer: ReturnType<typeof setTimeout> | null
  writeChain: Promise<void>
}

const rootsByKey = new Map<string, RootMemoryState>()

const normalizeRootKey = (rootPath: string) => {
  const resolved = path.resolve(String(rootPath || '').trim())
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export const normalizeUsbRelativeLookupKey = (relativePath: string) =>
  String(relativePath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .toLowerCase()

export const isSameUsbTrackStat = (
  entry: { size: number; mtimeMs: number },
  stat: { size: number; mtimeMs: number }
) =>
  Math.abs(entry.size - stat.size) < 1 &&
  Math.abs(entry.mtimeMs - stat.mtimeMs) <= FAT_MTIME_TOLERANCE_MS

const getFrkbDir = (rootPath: string) => path.join(rootPath, FRKB_DIR_NAME)
const getAnalysisDir = (rootPath: string) => path.join(getFrkbDir(rootPath), ANALYSIS_DIR_NAME)
const getManifestPath = (rootPath: string) =>
  path.join(getAnalysisDir(rootPath), MANIFEST_FILE_NAME)
const getWaveformsDir = (rootPath: string) =>
  path.join(getAnalysisDir(rootPath), WAVEFORMS_DIR_NAME)

const buildWaveformFileName = (lookupKey: string) =>
  `${createHash('sha256').update(lookupKey).digest('hex').slice(0, 32)}.wf`

const hideDirOnWindows = async (dirPath: string) => {
  if (process.platform !== 'win32') return
  await new Promise<void>((resolve) => {
    execFile('attrib', ['+h', dirPath], { windowsHide: true }, () => resolve())
  })
}

const ensureAnalysisDirs = async (rootPath: string, withWaveforms = false) => {
  const frkbDir = getFrkbDir(rootPath)
  await fs.mkdir(frkbDir, { recursive: true })
  await hideDirOnWindows(frkbDir).catch(() => {})
  const targetDir = withWaveforms ? getWaveformsDir(rootPath) : getAnalysisDir(rootPath)
  await fs.mkdir(targetDir, { recursive: true })
}

const writeAtomicFile = async (targetPath: string, payload: Buffer | string) => {
  const tmpPath = `${targetPath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  try {
    await fs.writeFile(tmpPath, payload)
    try {
      await fs.rename(tmpPath, targetPath)
    } catch (renameError) {
      const code = (renameError as NodeJS.ErrnoException)?.code
      if (code === 'EEXIST' || code === 'EPERM') {
        await fs.rm(targetPath, { force: true })
        await fs.rename(tmpPath, targetPath)
      } else {
        throw renameError
      }
    }
  } catch (error) {
    await fs.rm(tmpPath, { force: true }).catch(() => {})
    throw error
  }
}

const getOrCreateRootState = (rootPath: string): RootMemoryState => {
  const resolvedRoot = path.resolve(rootPath)
  const key = normalizeRootKey(resolvedRoot)
  let state = rootsByKey.get(key)
  if (!state) {
    state = {
      rootPath: resolvedRoot,
      entries: new Map(),
      diskStamp: null,
      loaded: false,
      dirty: false,
      flushTimer: null,
      writeChain: Promise.resolve()
    }
    rootsByKey.set(key, state)
  }
  return state
}

export function registerUsbResidentRoot(rootPath: string) {
  const trimmed = String(rootPath || '').trim()
  if (!trimmed || !path.isAbsolute(trimmed)) return
  getOrCreateRootState(trimmed)
}

export function buildUsbResidentContext(
  rootPath: string,
  filePath: string
): ExternalAnalysisContext | null {
  const rawRoot = String(rootPath || '').trim()
  const rawFile = String(filePath || '').trim()
  if (!rawRoot || !rawFile || !path.isAbsolute(rawRoot) || !path.isAbsolute(rawFile)) return null
  const resolvedRoot = path.resolve(rawRoot)
  const resolvedFile = path.resolve(rawFile)
  const relative = path.relative(resolvedRoot, resolvedFile)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null
  registerUsbResidentRoot(resolvedRoot)
  return {
    sourceKind: USB_RESIDENT_SOURCE_KIND,
    sourceId: normalizeRootKey(resolvedRoot),
    rootPath: resolvedRoot,
    relativePath: relative.replace(/\\/g, '/'),
    filePath: resolvedFile
  }
}

export function resolveUsbResidentContextByFilePath(
  filePath: string
): ExternalAnalysisContext | null {
  const rawFile = String(filePath || '').trim()
  if (!rawFile || !path.isAbsolute(rawFile)) return null
  const resolvedFile = path.resolve(rawFile)
  let bestRoot = ''
  for (const state of rootsByKey.values()) {
    const rel = path.relative(state.rootPath, resolvedFile)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue
    if (state.rootPath.length > bestRoot.length) bestRoot = state.rootPath
  }
  return bestRoot ? buildUsbResidentContext(bestRoot, resolvedFile) : null
}

const parseManifestEntries = (raw: string): Map<string, UsbResidentManifestEntry> => {
  const map = new Map<string, UsbResidentManifestEntry>()
  const parsed = JSON.parse(raw) as Partial<UsbResidentManifestFile>
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !parsed.entries ||
    typeof parsed.entries !== 'object' ||
    Array.isArray(parsed.entries) ||
    parsed.version !== MANIFEST_VERSION
  )
    throw new Error('Invalid USB analysis manifest')
  for (const [rawKey, item] of Object.entries(parsed.entries)) {
    if (!item || typeof item !== 'object') throw new Error('Invalid USB analysis entry')
    const relativePath = String(item.relativePath || rawKey || '')
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
    const lookupKey = normalizeUsbRelativeLookupKey(relativePath)
    const size = Number(item.size)
    const mtimeMs = Number(item.mtimeMs)
    if (
      !lookupKey ||
      !Number.isFinite(size) ||
      !Number.isFinite(mtimeMs) ||
      !item.info ||
      typeof item.info !== 'object' ||
      Array.isArray(item.info)
    ) {
      throw new Error('Invalid USB analysis entry')
    }
    map.set(lookupKey, {
      relativePath,
      size,
      mtimeMs,
      updatedAtMs: Number(item.updatedAtMs) || 0,
      info: item.info,
      ...(item.waveform &&
      typeof item.waveform.fileName === 'string' &&
      item.waveform.version === MIXXX_WAVEFORM_CACHE_VERSION
        ? { waveform: item.waveform }
        : {})
    })
  }
  return map
}

// 无法核对清单时保留已有文件，禁止以空表或上次挂载的内容覆盖、清理当前设备。
const ensureLoaded = async (state: RootMemoryState): Promise<boolean> => {
  if (state.dirty) return true
  const manifestPath = getManifestPath(state.rootPath)
  let stamp: string | null = null
  try {
    const stat = await fs.stat(manifestPath)
    stamp = `${stat.size}:${Math.round(stat.mtimeMs)}`
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      reportCaughtError('usb-analysis:stat-manifest', error)
      return false
    }
  }
  if (state.loaded && stamp === state.diskStamp) return true
  if (!stamp) {
    state.entries.clear()
    state.diskStamp = null
    state.loaded = true
    return true
  }
  try {
    const raw = await fs.readFile(manifestPath, 'utf8')
    const entries = parseManifestEntries(raw)
    if (state.dirty) return true
    state.entries = entries
    state.diskStamp = stamp
    state.loaded = true
  } catch (error) {
    reportFileError(
      'usb-analysis:read-manifest',
      error instanceof SyntaxError ? new Error('Invalid USB analysis JSON') : error
    )
    return false
  }
  return true
}

const persistManifestNow = async (state: RootMemoryState): Promise<boolean> => {
  if (!state.dirty) return true
  state.dirty = false
  const manifestPath = getManifestPath(state.rootPath)
  try {
    if (state.entries.size === 0) {
      await fs.rm(manifestPath, { force: true })
      await fs.rmdir(getWaveformsDir(state.rootPath)).catch(() => {})
      await fs.rmdir(getAnalysisDir(state.rootPath)).catch(() => {})
      state.diskStamp = null
      return true
    }
    await ensureAnalysisDirs(state.rootPath, false)
    const entriesObj: Record<string, UsbResidentManifestEntry> = {}
    for (const [key, value] of state.entries) entriesObj[key] = value
    const payload: UsbResidentManifestFile = {
      version: MANIFEST_VERSION,
      updatedAtMs: Date.now(),
      entries: entriesObj
    }
    await writeAtomicFile(manifestPath, JSON.stringify(payload))
    const stat = await fs.stat(manifestPath).catch(() => null)
    state.diskStamp = stat ? `${stat.size}:${Math.round(stat.mtimeMs)}` : null
    return true
  } catch (error) {
    state.dirty = true
    log.error('[usb-analysis] persist manifest failed', { rootPath: state.rootPath, error })
    return false
  }
}

const enqueueRootWrite = <T>(state: RootMemoryState, task: () => Promise<T>): Promise<T> => {
  const next = state.writeChain.catch(() => {}).then(task)
  state.writeChain = next.then(
    () => undefined,
    () => undefined
  )
  return next
}

const scheduleManifestFlush = (state: RootMemoryState) => {
  state.dirty = true
  if (state.flushTimer) return
  state.flushTimer = setTimeout(() => {
    state.flushTimer = null
    void enqueueRootWrite(state, () => persistManifestNow(state))
  }, FLUSH_DEBOUNCE_MS)
}

export async function flushUsbResidentRoot(rootPath: string): Promise<boolean> {
  const key = normalizeRootKey(rootPath)
  const state = rootsByKey.get(key)
  if (!state) return true
  if (state.flushTimer) {
    clearTimeout(state.flushTimer)
    state.flushTimer = null
  }
  return enqueueRootWrite(state, () => persistManifestNow(state))
}

export async function flushAndEvictUsbResidentRoot(rootPath: string) {
  const key = normalizeRootKey(rootPath)
  await flushUsbResidentRoot(rootPath)
  rootsByKey.delete(key)
}

const deleteWaveformFile = async (rootPath: string, fileName: string | undefined) => {
  if (!fileName) return
  await fs
    .rm(path.join(getWaveformsDir(rootPath), path.basename(fileName)), { force: true })
    .catch((error) => reportFileError('usb-analysis:delete-waveform', error))
}

const toCacheEntry = (
  context: ExternalAnalysisContext,
  item: UsbResidentManifestEntry
): ExternalAnalysisCacheEntry => ({
  sourceKind: USB_RESIDENT_SOURCE_KIND,
  sourceId: context.sourceId,
  relativePath: item.relativePath,
  filePath: context.filePath,
  size: item.size,
  mtimeMs: item.mtimeMs,
  info: {
    ...item.info,
    filePath: context.filePath
  },
  hasWaveform: Boolean(
    item.waveform &&
    item.waveform.version === MIXXX_WAVEFORM_CACHE_VERSION &&
    item.waveform.frames > 0
  ),
  lastSeenAtMs: item.updatedAtMs,
  updatedAtMs: item.updatedAtMs
})

const sanitizeStoredInfo = (info: ISongInfo): ISongInfo => {
  const copy: ISongInfo = { ...info, filePath: '' }
  delete copy.externalSourceKind
  stripBeatThisDebugInfo(copy)
  return copy
}

export async function loadUsbResidentEntry(
  context: ExternalAnalysisContext,
  stat?: { size: number; mtimeMs: number } | null
): Promise<ExternalAnalysisCacheEntry | null> {
  if (!context.rootPath) return null
  const state = getOrCreateRootState(context.rootPath)
  if (!(await ensureLoaded(state))) return null
  const lookupKey = normalizeUsbRelativeLookupKey(context.relativePath)
  const item = state.entries.get(lookupKey)
  if (!item) return null
  if (stat && !isSameUsbTrackStat(item, stat)) {
    state.entries.delete(lookupKey)
    void deleteWaveformFile(state.rootPath, item.waveform?.fileName)
    scheduleManifestFlush(state)
    return null
  }
  return toCacheEntry(context, item)
}

export async function loadUsbResidentWaveform(
  context: ExternalAnalysisContext,
  stat?: { size: number; mtimeMs: number } | null
): Promise<MixxxWaveformData | null> {
  if (!context.rootPath) return null
  const state = getOrCreateRootState(context.rootPath)
  if (!(await ensureLoaded(state))) return null
  const lookupKey = normalizeUsbRelativeLookupKey(context.relativePath)
  const item = state.entries.get(lookupKey)
  if (!item?.waveform) return null
  if (stat && Math.abs(item.size - stat.size) >= 1) return null
  const meta = item.waveform
  if (
    meta.version !== MIXXX_WAVEFORM_CACHE_VERSION ||
    meta.sampleRate <= 0 ||
    meta.step <= 0 ||
    meta.duration <= 0 ||
    meta.frames <= 0
  )
    return null
  try {
    const bytes = await fs.readFile(
      path.join(getWaveformsDir(state.rootPath), path.basename(meta.fileName))
    )
    return decodeMixxxWaveformData(
      {
        sampleRate: meta.sampleRate,
        step: meta.step,
        duration: meta.duration,
        frames: meta.frames
      },
      bytes
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      item.waveform = undefined
      scheduleManifestFlush(state)
    } else {
      reportCaughtError('usb-analysis:read-waveform', error)
    }
    return null
  }
}

export async function upsertUsbResidentEntry(
  context: ExternalAnalysisContext,
  stat: { size: number; mtimeMs: number },
  info: ISongInfo,
  options?: ExternalAnalysisWriteOptions
): Promise<boolean> {
  if (!context.rootPath || !Number.isFinite(stat?.size) || !Number.isFinite(stat?.mtimeMs))
    return false
  const state = getOrCreateRootState(context.rootPath)
  if (!(await ensureLoaded(state))) return false
  if (options?.shouldPersist && !options.shouldPersist()) {
    if (options.result) options.result.reason = 'generation'
    return false
  }
  const lookupKey = normalizeUsbRelativeLookupKey(context.relativePath)
  const existing = state.entries.get(lookupKey)
  let nextInfo = info
  if (options?.decide) {
    const decision = options.decide({
      info: existing ? { ...existing.info, filePath: context.filePath } : null,
      size: existing ? existing.size : null,
      mtimeMs: existing ? existing.mtimeMs : null
    })
    if (!decision.info) {
      if (options.result) options.result.reason = decision.reason || 'skipped'
      return false
    }
    if (options.shouldPersist && !options.shouldPersist()) {
      if (options.result) options.result.reason = 'generation'
      return false
    }
    nextInfo = decision.info
  }
  const statChanged = Boolean(existing && !isSameUsbTrackStat(existing, stat))
  if (statChanged && existing?.waveform) {
    void deleteWaveformFile(state.rootPath, existing.waveform.fileName)
  }
  state.entries.set(lookupKey, {
    relativePath: context.relativePath.replace(/\\/g, '/').replace(/^\/+/, ''),
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    updatedAtMs: Date.now(),
    info: sanitizeStoredInfo(nextInfo),
    waveform: statChanged ? undefined : existing?.waveform
  })
  scheduleManifestFlush(state)
  return true
}

export async function upsertUsbResidentWaveform(
  context: ExternalAnalysisContext,
  stat: { size: number; mtimeMs: number },
  data: MixxxWaveformData
): Promise<boolean> {
  if (!context.rootPath || !Number.isFinite(stat?.size) || !Number.isFinite(stat?.mtimeMs))
    return false
  if (
    !Number.isFinite(data?.sampleRate) ||
    data.sampleRate <= 0 ||
    !Number.isFinite(data?.step) ||
    data.step <= 0 ||
    !Number.isFinite(data?.duration) ||
    data.duration <= 0
  )
    return false
  const encoded = encodeMixxxWaveformData(data)
  if (!encoded) return false
  const state = getOrCreateRootState(context.rootPath)
  if (!(await ensureLoaded(state))) return false
  const lookupKey = normalizeUsbRelativeLookupKey(context.relativePath)
  const fileName = buildWaveformFileName(lookupKey)
  try {
    await enqueueRootWrite(state, async () => {
      await ensureAnalysisDirs(state.rootPath, true)
      await writeAtomicFile(path.join(getWaveformsDir(state.rootPath), fileName), encoded.payload)
    })
  } catch (error) {
    log.error('[usb-analysis] write waveform file failed', {
      rootPath: state.rootPath,
      relativePath: context.relativePath,
      error
    })
    return false
  }
  const existing = state.entries.get(lookupKey)
  const baseInfo =
    existing && isSameUsbTrackStat(existing, stat)
      ? existing.info
      : sanitizeStoredInfo({ ...buildLiteSongInfo(context.filePath), analysisOnly: true })
  state.entries.set(lookupKey, {
    relativePath: context.relativePath.replace(/\\/g, '/').replace(/^\/+/, ''),
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    updatedAtMs: Date.now(),
    info: baseInfo,
    waveform: {
      fileName,
      version: MIXXX_WAVEFORM_CACHE_VERSION,
      sampleRate: data.sampleRate,
      step: data.step,
      duration: data.duration,
      frames: encoded.frames,
      bytes: encoded.payload.byteLength
    }
  })
  scheduleManifestFlush(state)
  return true
}

export async function clearUsbResidentEntryForReanalysis(
  context: ExternalAnalysisContext,
  stat: { size: number; mtimeMs: number },
  fields: SongCoreAnalysisClearFields,
  clearWaveform: boolean
): Promise<boolean> {
  if (!context.rootPath) return false
  const state = getOrCreateRootState(context.rootPath)
  if (!(await ensureLoaded(state))) return false
  const lookupKey = normalizeUsbRelativeLookupKey(context.relativePath)
  const existing = state.entries.get(lookupKey)
  const validExisting = existing && isSameUsbTrackStat(existing, stat) ? existing : null
  const stripped = stripSongCoreAnalysisFields(
    validExisting
      ? { ...validExisting.info, filePath: context.filePath }
      : buildLiteSongInfo(context.filePath),
    fields
  )
  if (fields.beatGrid) stripped.externalBeatGridPreference = 'frkb-manual'
  if (clearWaveform) stripped.externalWaveformPreference = 'frkb-manual'
  if (clearWaveform || !validExisting) {
    await deleteWaveformFile(state.rootPath, existing?.waveform?.fileName)
  }
  state.entries.set(lookupKey, {
    relativePath: context.relativePath.replace(/\\/g, '/').replace(/^\/+/, ''),
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    updatedAtMs: Date.now(),
    info: sanitizeStoredInfo(stripped),
    waveform: clearWaveform || !validExisting ? undefined : validExisting.waveform
  })
  scheduleManifestFlush(state)
  return true
}

export async function removeUsbResidentEntry(context: ExternalAnalysisContext): Promise<boolean> {
  if (!context.rootPath) return false
  const state = getOrCreateRootState(context.rootPath)
  if (!(await ensureLoaded(state))) return false
  const lookupKey = normalizeUsbRelativeLookupKey(context.relativePath)
  const existing = state.entries.get(lookupKey)
  if (!existing) return true
  state.entries.delete(lookupKey)
  await deleteWaveformFile(state.rootPath, existing.waveform?.fileName)
  scheduleManifestFlush(state)
  return true
}

export async function listUsbResidentEntries(
  rootPath: string
): Promise<Map<string, UsbResidentManifestEntry>> {
  const state = getOrCreateRootState(rootPath)
  if (!(await ensureLoaded(state))) return new Map<string, UsbResidentManifestEntry>()
  return new Map(state.entries)
}

export async function removeUsbResidentEntriesByKeys(rootPath: string, lookupKeys: string[]) {
  if (!lookupKeys.length) return 0
  const state = getOrCreateRootState(rootPath)
  if (!(await ensureLoaded(state))) return 0
  let removed = 0
  for (const key of lookupKeys) {
    const item = state.entries.get(key)
    if (!item) continue
    state.entries.delete(key)
    removed += 1
    await deleteWaveformFile(state.rootPath, item.waveform?.fileName)
  }
  if (removed > 0) scheduleManifestFlush(state)
  return removed
}

export async function verifyUsbResidentRoot(rootPath: string): Promise<{
  removed: number
  removedFilePaths: string[]
}> {
  const state = getOrCreateRootState(rootPath)
  if (!(await ensureLoaded(state))) return { removed: 0, removedFilePaths: [] }
  const removedKeys: string[] = []
  const removedFilePaths: string[] = []
  const validWaveformFiles = new Set<string>()
  for (const [key, entry] of state.entries) {
    const absPath = path.join(state.rootPath, ...entry.relativePath.split('/'))
    try {
      const stat = await fs.stat(absPath)
      if (!isSameUsbTrackStat(entry, stat)) {
        removedKeys.push(key)
        removedFilePaths.push(absPath)
      } else if (entry.waveform?.fileName) {
        validWaveformFiles.add(path.basename(entry.waveform.fileName).toLowerCase())
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        removedKeys.push(key)
        removedFilePaths.push(absPath)
      } else {
        reportCaughtError('usb-analysis:verify-track', error)
        return { removed: 0, removedFilePaths: [] }
      }
    }
  }
  if (
    removedKeys.length &&
    (await removeUsbResidentEntriesByKeys(state.rootPath, removedKeys)) !== removedKeys.length
  ) {
    return { removed: 0, removedFilePaths: [] }
  }
  // 顺手清理孤立 .wf 与中断残留 .tmp 文件
  const waveformsDir = getWaveformsDir(state.rootPath)
  const wfFiles = await fs.readdir(waveformsDir).catch((error) => {
    reportFileError('usb-analysis:list-waveforms', error)
    return []
  })
  for (const name of wfFiles) {
    if (name.endsWith('.tmp') || !validWaveformFiles.has(name.toLowerCase())) {
      await fs
        .rm(path.join(waveformsDir, name), { force: true })
        .catch((error) => reportFileError('usb-analysis:prune-waveform', error))
    }
  }
  const analysisDir = getAnalysisDir(state.rootPath)
  const rootFiles = await fs.readdir(analysisDir).catch((error) => {
    reportFileError('usb-analysis:list-analysis', error)
    return []
  })
  for (const name of rootFiles) {
    if (name.endsWith('.tmp')) {
      await fs
        .rm(path.join(analysisDir, name), { force: true })
        .catch((error) => reportFileError('usb-analysis:prune-temp', error))
    }
  }
  await flushUsbResidentRoot(state.rootPath)
  return { removed: removedKeys.length, removedFilePaths }
}

export async function summarizeUsbResidentRoot(rootPath: string): Promise<{
  count: number
  bytes: number
}> {
  const state = getOrCreateRootState(rootPath)
  await flushUsbResidentRoot(state.rootPath)
  if (!(await ensureLoaded(state))) return { count: 0, bytes: 0 }
  const count = state.entries.size
  if (!count) return { count: 0, bytes: 0 }
  const manifestStat = await fs.stat(getManifestPath(state.rootPath)).catch(() => null)
  let bytes = manifestStat?.size || 0
  for (const item of state.entries.values()) {
    bytes += Number(item.waveform?.bytes) || 0
  }
  return { count, bytes }
}

export async function clearUsbResidentRoot(rootPath: string): Promise<{
  ok: boolean
  removed: number
  removedFilePaths: string[]
  error?: string
}> {
  const state = getOrCreateRootState(rootPath)
  if (state.flushTimer) {
    clearTimeout(state.flushTimer)
    state.flushTimer = null
  }
  state.dirty = false
  if (!(await ensureLoaded(state))) {
    return { ok: false, removed: 0, removedFilePaths: [], error: 'usb-manifest-unavailable' }
  }
  const removed = state.entries.size
  const removedFilePaths = [...state.entries.values()].map((entry) =>
    path.join(state.rootPath, ...entry.relativePath.split('/'))
  )
  try {
    await enqueueRootWrite(state, async () => {
      await fs.rm(getAnalysisDir(state.rootPath), { recursive: true, force: true })
    })
  } catch (error) {
    state.loaded = false
    state.diskStamp = null
    log.error('[usb-analysis] clear root failed', { rootPath: state.rootPath, error })
    return {
      ok: false,
      removed: 0,
      removedFilePaths: [],
      error: error instanceof Error ? error.message : String(error)
    }
  }
  state.entries.clear()
  state.diskStamp = null
  return { ok: true, removed, removedFilePaths }
}
