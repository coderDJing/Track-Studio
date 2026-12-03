import path = require('path')
import { randomUUID } from 'node:crypto'
import {
  batchRenamePathKey as normalizeComparablePath,
  isBatchRenameCaseAlias,
  validateBatchRenameBaseName,
  isBatchRenamePathTooLong,
  createBatchRenameSourceLookup
} from './playlistBatchRenamePaths'
import fs = require('fs-extra')
import { getKeyDisplayText } from '../../shared/keyDisplay'
import { log } from '../log'
import mainWindow from '../window/mainWindow'
import store from '../store'
import { findSongListRoot } from './cacheMaintenance'
import { renameTrackCaches } from '../libraryCacheDb/renameTrackCaches'
import { updateRenamedPlaylistReferences } from './playlistBatchRenameReferences'
import { remapKeyAnalysisTrackedPath } from './keyAnalysisQueue'
import { readTrackMetadata, readTrackSongInfo } from './metadataEditor'
import { renameCuratedSyncFiles } from '../curatedLibrarySync/identityDb'
import { remapTrackVersionFile } from './trackVersions'
import { moveFileWithoutOverwrite } from './moveFileWithoutOverwrite'
import { fileRevision, sameFileRevision } from './trackFileRevision'
import type { TrackMetadataRevision } from '../../shared/trackMetadataEdit'
import type {
  IBatchRenameExecutionRequestItem,
  IBatchRenameExecutionResult,
  IBatchRenameExecutionResultItem,
  IBatchRenameExecutionStatus,
  IBatchRenamePreviewItem,
  IBatchRenamePreviewResult,
  IBatchRenameTemplateSegment,
  IBatchRenameTemplateToken,
  IBatchRenameTrackInput,
  ITrackMetadataDetail
} from '../../types/globals'

type PreviewContext = {
  locale: 'zh-CN' | 'en-US'
  keyDisplayStyle: 'Classic' | 'Camelot'
}

type ResolvedTrackRender = {
  input: IBatchRenameTrackInput
  metadataUnreadable: boolean
  originalFileName: string
  desiredBaseName: string
  ext: string
  dirPath: string
  sourceRevision?: TrackMetadataRevision
  sourceChanged: boolean
}

type CancelState = {
  cancelled: boolean
}

const cancelStates = new Map<string, CancelState>()

export function isPlaylistBatchRenameBusy(): boolean {
  return cancelStates.size > 0
}

const EXTRA_DETAIL_TOKENS = new Set<IBatchRenameTemplateToken>([
  'albumArtist',
  'year',
  'trackNo',
  'discNo',
  'comment'
])

const getPreviewContext = (): PreviewContext => ({
  locale: store.settingConfig?.language === 'enUS' ? 'en-US' : 'zh-CN',
  keyDisplayStyle: store.settingConfig?.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic'
})

const getPlaceholder = (context: PreviewContext) =>
  context.locale === 'en-US' ? 'unknown' : '未知'

const normalizeText = (value: unknown): string => {
  if (typeof value !== 'string') return ''
  return value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const formatBpmDisplay = (value: unknown, fallback: string) => {
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback
  return numeric.toFixed(2)
}

const formatDurationDisplay = (value: unknown, fallback: string) => {
  const raw = normalizeText(value)
  if (!raw) return fallback
  const parts = raw.split(':')
  if (parts.length === 2) {
    const minutes = String(Number(parts[0]) || 0).padStart(2, '0')
    const seconds = String(Number(parts[1]) || 0).padStart(2, '0')
    return `${minutes}m${seconds}s`
  }
  if (parts.length === 3) {
    const hours = String(Number(parts[0]) || 0).padStart(2, '0')
    const minutes = String(Number(parts[1]) || 0).padStart(2, '0')
    const seconds = String(Number(parts[2]) || 0).padStart(2, '0')
    return `${hours}h${minutes}m${seconds}s`
  }
  return fallback
}

const formatNumericOrder = (value: number | null | undefined, fallback: string) => {
  if (!Number.isFinite(value) || !value || value <= 0) return fallback
  return String(Math.floor(value)).padStart(2, '0')
}

const normalizeYearText = (value: unknown, fallback: string) => {
  const raw = normalizeText(value)
  if (!raw) return fallback
  const match = raw.match(/\b(\d{4})\b/)
  return match?.[1] || raw
}

const resolveSegmentValue = (
  token: IBatchRenameTemplateToken,
  track: IBatchRenameTrackInput,
  detail: ITrackMetadataDetail | null,
  context: PreviewContext
) => {
  const fallback = getPlaceholder(context)
  const ext = path.extname(track.filePath || '')
  const baseName = path.basename(track.filePath || '', ext)
  switch (token) {
    case 'title':
      return normalizeText(track.title) || fallback
    case 'artist':
      return normalizeText(track.artist) || fallback
    case 'bpm':
      return formatBpmDisplay(track.bpm, fallback)
    case 'key': {
      const text = normalizeText(track.key)
      return text ? getKeyDisplayText(text, context.keyDisplayStyle) : fallback
    }
    case 'album':
      return normalizeText(track.album) || fallback
    case 'genre':
      return normalizeText(track.genre) || fallback
    case 'label':
      return normalizeText(track.label) || fallback
    case 'year':
      return normalizeYearText(detail?.year, fallback)
    case 'trackNo':
      return formatNumericOrder(detail?.trackNo ?? undefined, fallback)
    case 'fileName':
      return normalizeText(baseName) || fallback
    case 'albumArtist':
      return normalizeText(detail?.albumArtist) || fallback
    case 'discNo':
      return formatNumericOrder(detail?.discNo ?? undefined, fallback)
    case 'comment':
      return normalizeText(detail?.comment) || fallback
    case 'duration':
      return formatDurationDisplay(track.duration, fallback)
    default:
      return fallback
  }
}

const buildRenderedBaseName = (
  segments: IBatchRenameTemplateSegment[],
  track: IBatchRenameTrackInput,
  detail: ITrackMetadataDetail | null,
  context: PreviewContext
) =>
  segments
    .map((segment) => {
      if (segment.type === 'text') {
        return segment.value || ''
      }
      return resolveSegmentValue(segment.token, track, detail, context)
    })
    .join('')

const resolveSuffixFileName = (baseName: string, ext: string, suffix: number) =>
  suffix <= 0 ? `${baseName}${ext}` : `${baseName} (${suffix})${ext}`

const needsExtraMetadata = (segments: IBatchRenameTemplateSegment[]) =>
  segments.some((segment) => segment.type === 'token' && EXTRA_DETAIL_TOKENS.has(segment.token))

const resolveTrackRenderData = async (
  tracks: IBatchRenameTrackInput[],
  segments: IBatchRenameTemplateSegment[],
  context: PreviewContext
): Promise<ResolvedTrackRender[]> => {
  const shouldLoadDetail = needsExtraMetadata(segments)
  const result: ResolvedTrackRender[] = []
  for (const track of tracks) {
    const source = await fs.lstat(track.filePath).catch(() => null)
    const sourceRevision = source?.isFile() ? fileRevision(source) : undefined
    let detail: ITrackMetadataDetail | null = null
    let sourceChanged = false
    if (shouldLoadDetail && sourceRevision) {
      try {
        detail = await readTrackMetadata(track.filePath)
      } catch {
        detail = null
      }
      const current = await fs.lstat(track.filePath).catch(() => null)
      sourceChanged = !current?.isFile() || !sameFileRevision(current, sourceRevision)
    }
    result.push({
      input: track,
      metadataUnreadable: shouldLoadDetail && !detail,
      originalFileName: path.basename(track.filePath || ''),
      desiredBaseName:
        shouldLoadDetail && !detail ? '' : buildRenderedBaseName(segments, track, detail, context),
      ext: path.extname(track.filePath || ''),
      dirPath: path.dirname(track.filePath || ''),
      sourceRevision,
      sourceChanged
    })
  }
  return result
}

const buildPreviewItems = async (
  tracks: IBatchRenameTrackInput[],
  segments: IBatchRenameTemplateSegment[]
): Promise<IBatchRenamePreviewResult> => {
  const context = getPreviewContext()
  const renderData = await resolveTrackRenderData(tracks, segments, context)
  const items = renderData.map((entry) => ({
    id: `${entry.input.order}:${entry.input.filePath}`,
    order: entry.input.order,
    songListUUID: entry.input.songListUUID,
    filePath: entry.input.filePath,
    sourceRevision: entry.sourceRevision,
    originalFileName: entry.originalFileName,
    targetBaseName: entry.desiredBaseName,
    targetFileName: entry.metadataUnreadable
      ? ''
      : resolveSuffixFileName(entry.desiredBaseName, entry.ext, 0),
    status: (() => {
      if (!entry.sourceRevision) return 'source_missing' as const
      if (entry.sourceChanged) return 'source_changed' as const
      if (entry.metadataUnreadable) return 'metadata_unreadable' as const
      const desiredStatus = validateBatchRenameBaseName(entry.desiredBaseName)
      if (desiredStatus) return desiredStatus
      const directTarget = path.join(entry.dirPath, `${entry.desiredBaseName}${entry.ext}`)
      if (isBatchRenamePathTooLong(directTarget)) return 'too_long' as const
      if (`${entry.desiredBaseName}${entry.ext}` === entry.originalFileName)
        return 'unchanged' as const
      return 'executable' as const
    })(),
    track: entry.input
  }))

  const entriesByDir = new Map<string, Array<{ item: IBatchRenamePreviewItem; ext: string }>>()
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    if (item.status !== 'executable') continue
    const ext = renderData[index].ext
    const dirPath = renderData[index].dirPath
    const list = entriesByDir.get(dirPath)
    if (list) {
      list.push({ item, ext })
    } else {
      entriesByDir.set(dirPath, [{ item, ext }])
    }
  }

  for (const [dirPath, dirItems] of entriesByDir.entries()) {
    let existingFileNames: string[] = []
    try {
      existingFileNames = await fs.readdir(dirPath)
    } catch {
      existingFileNames = []
    }
    const existingNames = new Set(
      existingFileNames.map((name) => normalizeComparablePath(path.join(dirPath, name)))
    )
    const existingFoldedNames = new Set(
      existingFileNames.map((name) => normalizeComparablePath(path.join(dirPath, name), 'win32'))
    )
    const sourceIds = new Map(dirItems.map(({ item }) => [item.filePath, item.id]))
    const findMovingSource = createBatchRenameSourceLookup(
      dirItems.map(({ item }) => item.filePath)
    )
    const assignedTargetNames = new Set<string>()

    for (const { item, ext } of dirItems) {
      let suffix = 0
      let assigned = false
      while (!assigned) {
        const candidate = resolveSuffixFileName(item.targetBaseName, ext, suffix)
        const candidatePath = path.join(dirPath, candidate)
        if (isBatchRenamePathTooLong(candidatePath)) {
          item.status = 'too_long'
          item.targetFileName = candidate
          break
        }
        const normalizedCandidatePath = normalizeComparablePath(candidatePath)
        const normalizedSourcePath = normalizeComparablePath(item.filePath)
        const foldedCandidatePath = normalizeComparablePath(candidatePath, 'win32')
        const existsOnDisk =
          existingNames.has(normalizedCandidatePath) ||
          (existingFoldedNames.has(foldedCandidatePath) && (await fs.pathExists(candidatePath)))
        const occupiedByAssigned = assignedTargetNames.has(foldedCandidatePath)
        const candidateIsOwnSource =
          normalizedCandidatePath === normalizedSourcePath ||
          (existsOnDisk && (await isBatchRenameCaseAlias(item.filePath, candidatePath)))
        const movingSource =
          existsOnDisk && !candidateIsOwnSource ? await findMovingSource(candidatePath) : undefined
        const occupied =
          occupiedByAssigned || (existsOnDisk && !candidateIsOwnSource && !movingSource)
        if (!occupied) {
          item.targetFileName = candidate
          if (movingSource) item.requiresRenameId = sourceIds.get(movingSource)
          if (candidate === item.originalFileName) {
            item.status = 'unchanged'
          }
          assignedTargetNames.add(foldedCandidatePath)
          assigned = true
          continue
        }
        suffix += 1
        if (suffix > 9999) {
          item.status = 'invalid_name'
          break
        }
      }
    }
  }

  return { items }
}

const pushProgress = (
  taskId: string,
  titleKey: string,
  now: number,
  total: number,
  options?: {
    noProgress?: boolean
    dismiss?: boolean
    cancelable?: boolean
  }
) => {
  const target = mainWindow.instance?.webContents
  if (!target || target.isDestroyed()) return
  target.send('progressSet', {
    id: taskId,
    titleKey,
    now,
    total,
    isInitial: now === 0,
    noProgress: options?.noProgress,
    dismiss: options?.dismiss,
    cancelable: options?.cancelable,
    cancelChannel: options?.cancelable ? 'playlist:batchRename:cancel' : undefined,
    cancelPayload: options?.cancelable ? { taskId } : undefined
  })
}

const mapRenameError = (error: unknown): IBatchRenameExecutionStatus => {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code)
      : ''
  if (code === 'EBUSY') return 'file_in_use'
  if (code === 'EEXIST') return 'target_exists'
  if (code === 'ENOENT') return 'source_missing'
  if (code === 'BATCH_RENAME_SOURCE_CHANGED') return 'source_changed'
  if (code === 'EPERM' || code === 'EACCES') return 'permission_denied'
  return 'failed'
}

const partitionComponentOrder = async (items: IBatchRenameExecutionRequestItem[]) => {
  const validItems = [...items].sort((a, b) => a.order - b.order)
  const bySource = new Map<string, IBatchRenameExecutionRequestItem>()
  for (const item of validItems) {
    bySource.set(normalizeComparablePath(item.filePath), item)
  }
  const adjacency = new Map<string, Set<string>>()
  const findSource = createBatchRenameSourceLookup(validItems.map((item) => item.filePath))
  for (const item of validItems) {
    const key = normalizeComparablePath(item.filePath)
    adjacency.set(key, adjacency.get(key) || new Set())
    const targetPath = path.join(path.dirname(item.filePath), item.targetFileName)
    const source = await findSource(targetPath)
    const dependency =
      source === undefined ? undefined : bySource.get(normalizeComparablePath(source))
    if (!dependency || dependency.id === item.id) continue
    adjacency.get(key)?.add(normalizeComparablePath(dependency.filePath))
    const dependencyKey = normalizeComparablePath(dependency.filePath)
    adjacency.set(dependencyKey, adjacency.get(dependencyKey) || new Set())
    adjacency.get(dependencyKey)?.add(key)
  }
  const visited = new Set<string>()
  const components: IBatchRenameExecutionRequestItem[][] = []
  for (const item of validItems) {
    const key = normalizeComparablePath(item.filePath)
    if (visited.has(key)) continue
    const queue = [key]
    const members: IBatchRenameExecutionRequestItem[] = []
    visited.add(key)
    while (queue.length > 0) {
      const current = queue.shift() as string
      const currentItem = bySource.get(current)
      if (currentItem) members.push(currentItem)
      const nextList = adjacency.get(current) || new Set()
      for (const nextKey of nextList) {
        if (visited.has(nextKey)) continue
        visited.add(nextKey)
        queue.push(nextKey)
      }
    }
    members.sort((left, right) => left.order - right.order)
    components.push(members)
  }
  components.sort((left, right) => left[0].order - right[0].order)
  return components
}

const createTempRenameTarget = async (sourcePath: string, targets: ReadonlySet<string>) => {
  const dirPath = path.dirname(sourcePath)
  // A temporary sibling must also fit when the original name or its directory is at the limit.
  const fullLengthNameFits = !isBatchRenamePathTooLong(path.join(dirPath, '.' + '0'.repeat(32)))
  const nameBudget = fullLengthNameFits ? 33 : path.basename(sourcePath).length
  for (let index = 0; index < 1000; index += 1) {
    const name = randomUUID().replaceAll('-', '')
    const candidate = path.join(dirPath, (nameBudget > 1 ? '.' + name : name).slice(0, nameBudget))
    if (
      !targets.has(normalizeComparablePath(candidate, 'win32')) &&
      !(await fs.pathExists(candidate))
    ) {
      return candidate
    }
  }
  throw new Error('BATCH_RENAME_TEMP_TARGET_FAILED')
}

async function renameTrackedFile(from: string, to: string, revision?: TrackMetadataRevision) {
  const source = await fs.lstat(from)
  if (!source.isFile() || (revision && !sameFileRevision(source, revision))) {
    throw Object.assign(new Error('The source file changed after preview'), {
      code: 'BATCH_RENAME_SOURCE_CHANGED'
    })
  }
  await moveFileWithoutOverwrite(from, to, source)
  remapTrackVersionFile(from, to)
}

type StagedRename = {
  item: IBatchRenameExecutionRequestItem
  tempPath: string
  targetPath: string
  currentPath: string
}

async function restoreStagedRenames(entries: StagedRename[]) {
  async function restore(entry: StagedRename, destination: string) {
    try {
      // A failed rollback can leave another member at this destination.
      const occupied = await fs.lstat(destination).then(
        () => true,
        (error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return false
          throw error
        }
      )
      if (occupied) throw new Error('Rollback destination occupied')
      await renameTrackedFile(entry.currentPath, destination)
      entry.currentPath = destination
    } catch (error) {
      log.error('[batchRename] rollback failed', { from: entry.currentPath, destination, error })
    }
  }
  // Vacate every committed target before restoring original names (including swaps and cycles).
  for (const entry of entries) {
    if (normalizeComparablePath(entry.currentPath) === normalizeComparablePath(entry.targetPath))
      await restore(entry, entry.tempPath)
  }
  for (const entry of entries) {
    if (normalizeComparablePath(entry.currentPath) === normalizeComparablePath(entry.tempPath))
      await restore(entry, entry.item.filePath)
  }
}

export async function previewPlaylistBatchRename(
  tracks: IBatchRenameTrackInput[],
  segments: IBatchRenameTemplateSegment[]
): Promise<IBatchRenamePreviewResult> {
  return await buildPreviewItems(tracks, segments)
}

export function cancelPlaylistBatchRename(taskId: string): boolean {
  const state = cancelStates.get(taskId)
  if (!state) return false
  state.cancelled = true
  return true
}

export async function executePlaylistBatchRename(params: {
  taskId: string
  items: IBatchRenameExecutionRequestItem[]
}): Promise<IBatchRenameExecutionResult> {
  if (isPlaylistBatchRenameBusy()) throw new Error('BATCH_RENAME_ALREADY_RUNNING')
  const taskId = String(params.taskId || '').trim() || `playlist_batch_rename_${randomUUID()}`
  const allItems = Array.isArray(params.items)
    ? [...params.items].sort((a, b) => a.order - b.order)
    : []
  const cancelState: CancelState = { cancelled: false }
  cancelStates.set(taskId, cancelState)

  const results = new Map<string, IBatchRenameExecutionResultItem>()
  const updates: IBatchRenameExecutionResult['updates'] = []
  const total = allItems.length
  let successCount = 0
  let failedCount = 0
  let skippedCount = 0
  let cancelledCount = 0
  let completedCount = 0

  const recordResult = (
    item: IBatchRenameExecutionRequestItem,
    status: IBatchRenameExecutionStatus,
    recoveryFilePath?: string
  ) => {
    if (results.has(item.id)) return
    results.set(item.id, {
      id: item.id,
      order: item.order,
      filePath: item.filePath,
      originalFileName: item.originalFileName,
      targetFileName: item.targetFileName,
      status,
      ...(recoveryFilePath ? { recoveryFilePath } : {})
    })
    if (status === 'success' || status === 'library_update_incomplete') {
      successCount += 1
    } else if (status === 'cancelled') {
      cancelledCount += 1
    } else if (
      status === 'hand_skipped' ||
      status === 'unchanged' ||
      status === 'invalid_chars' ||
      status === 'too_long' ||
      status === 'invalid_name'
    ) {
      skippedCount += 1
    } else {
      failedCount += 1
    }
    completedCount += 1
    pushProgress(taskId, 'batchRename.progressExecuting', completedCount, total, {
      cancelable: true
    })
  }

  try {
    pushProgress(taskId, 'batchRename.progressExecuting', 0, Math.max(total, 1), {
      cancelable: true
    })
    const executableItems: IBatchRenameExecutionRequestItem[] = []
    const sourcePaths = new Set<string>()
    for (const item of allItems) {
      if (!item.selected) {
        recordResult(item, item.status === 'unchanged' ? 'unchanged' : 'hand_skipped')
        continue
      }
      if (item.status !== 'executable') {
        recordResult(item, item.status as unknown as IBatchRenameExecutionStatus)
        continue
      }
      if (cancelState.cancelled) {
        recordResult(item, 'cancelled')
        continue
      }
      if (typeof item.filePath !== 'string' || !path.isAbsolute(item.filePath)) {
        recordResult(item, 'source_missing')
        continue
      }
      if (typeof item.targetFileName !== 'string') {
        recordResult(item, 'invalid_name')
        continue
      }
      const ext = path.extname(item.filePath)
      const base = ext ? item.targetFileName.slice(0, -ext.length) : item.targetFileName
      const invalidName = validateBatchRenameBaseName(base)
      if (
        invalidName ||
        `${base}${ext}` !== item.targetFileName ||
        path.basename(item.targetFileName) !== item.targetFileName
      ) {
        recordResult(item, invalidName || 'invalid_name')
        continue
      }
      if (isBatchRenamePathTooLong(path.join(path.dirname(item.filePath), item.targetFileName))) {
        recordResult(item, 'too_long')
        continue
      }
      const sourceKey = normalizeComparablePath(item.filePath)
      if (sourcePaths.has(sourceKey)) {
        recordResult(item, 'hand_skipped')
        continue
      }
      try {
        const source = await fs.lstat(item.filePath)
        if (
          !source.isFile() ||
          !item.sourceRevision ||
          !sameFileRevision(source, item.sourceRevision)
        ) {
          recordResult(item, 'source_changed')
          continue
        }
      } catch (error) {
        recordResult(item, mapRenameError(error))
        continue
      }
      sourcePaths.add(sourceKey)
      executableItems.push(item)
    }

    const assignedTargetNames = new Set<string>()
    let revalidatedItems: IBatchRenameExecutionRequestItem[] = []
    for (const item of executableItems) {
      const targetPath = path.join(path.dirname(item.filePath), item.targetFileName)
      const targetKey = normalizeComparablePath(targetPath, 'win32')
      if (assignedTargetNames.has(targetKey)) {
        recordResult(item, 'target_exists')
        continue
      }
      assignedTargetNames.add(targetKey)
      revalidatedItems.push(item)
    }
    // 被拒绝的项不会腾出源文件；连续剔除依赖这些源文件的项，防止覆盖。
    let removedOccupiedTarget = true
    while (removedOccupiedTarget) {
      removedOccupiedTarget = false
      const findSource = createBatchRenameSourceLookup(
        revalidatedItems.map((item) => item.filePath)
      )
      const nextItems: IBatchRenameExecutionRequestItem[] = []
      for (const item of revalidatedItems) {
        const targetPath = path.join(path.dirname(item.filePath), item.targetFileName)
        const exists = await fs.pathExists(targetPath)
        if (exists && !(await findSource(targetPath))) {
          recordResult(item, 'target_exists')
          removedOccupiedTarget = true
        } else {
          nextItems.push(item)
        }
      }
      revalidatedItems = nextItems
    }

    const components = await partitionComponentOrder(revalidatedItems)
    for (let componentIndex = 0; componentIndex < components.length; componentIndex += 1) {
      const component = components[componentIndex]
      if (cancelState.cancelled) {
        for (const item of component) {
          recordResult(item, 'cancelled')
        }
        continue
      }

      const entries: StagedRename[] = []
      let activeItem = component[0]
      try {
        for (const item of component) {
          activeItem = item
          if (cancelState.cancelled) break
          const tempPath = await createTempRenameTarget(item.filePath, assignedTargetNames)
          const targetPath = path.join(path.dirname(item.filePath), item.targetFileName)
          await renameTrackedFile(item.filePath, tempPath, item.sourceRevision)
          entries.push({ item, tempPath, targetPath, currentPath: tempPath })
        }
        if (cancelState.cancelled) {
          await restoreStagedRenames(entries)
          const recoveryPaths = new Map(entries.map((entry) => [entry.item.id, entry.currentPath]))
          for (const item of component) {
            const current = recoveryPaths.get(item.id)
            if (
              current &&
              normalizeComparablePath(current) !== normalizeComparablePath(item.filePath)
            )
              recordResult(item, 'failed', current)
            else recordResult(item, 'cancelled')
          }
          continue
        }
        for (const entry of entries) {
          activeItem = entry.item
          await renameTrackedFile(entry.tempPath, entry.targetPath)
          entry.currentPath = entry.targetPath
        }
      } catch (error) {
        log.error('[batchRename] component rename failed', { filePath: activeItem.filePath, error })
        await restoreStagedRenames(entries)
        const recoveryPaths = new Map(entries.map((entry) => [entry.item.id, entry.currentPath]))
        for (const item of component) {
          const currentPath = recoveryPaths.get(item.id)
          recordResult(
            item,
            item.id === activeItem.id ? mapRenameError(error) : 'failed',
            currentPath &&
              normalizeComparablePath(currentPath) !== normalizeComparablePath(item.filePath)
              ? currentPath
              : undefined
          )
        }
        continue
      }

      let referencesUpdated = true
      try {
        // Finish all in-memory remaps synchronously so a queued job cannot start on a staging path.
        if (entries.length > 1) {
          for (const { item, tempPath } of entries)
            remapKeyAnalysisTrackedPath(item.filePath, tempPath)
        }
        for (const { item, tempPath, targetPath } of entries) {
          remapKeyAnalysisTrackedPath(entries.length > 1 ? tempPath : item.filePath, targetPath)
        }
      } catch (error) {
        referencesUpdated = false
        log.error('[batchRename] analysis queue remap failed', error)
      }
      try {
        updateRenamedPlaylistReferences(entries)
      } catch (error) {
        referencesUpdated = false
        log.error('[batchRename] playlist reference update failed', error)
      }
      const changes = entries.map(({ item, targetPath }) => ({
        fromPath: item.filePath,
        toPath: targetPath
      }))
      try {
        renameCuratedSyncFiles(changes)
      } catch (error) {
        referencesUpdated = false
        log.error('[batchRename] curated sync identity update failed', error)
      }
      try {
        const root = await findSongListRoot(path.dirname(component[0].filePath))
        await renameTrackCaches(root, changes)
      } catch (error) {
        referencesUpdated = false
        log.error('[batchRename] cache transfer failed', error)
      }
      for (const { item, targetPath } of entries) {
        const song = await readTrackSongInfo(targetPath)
        updates.push({
          song: song ?? { filePath: targetPath, fileName: path.basename(targetPath) },
          oldFilePath: item.filePath
        })
        recordResult(item, referencesUpdated && song ? 'success' : 'library_update_incomplete')
      }
    }

    for (const item of allItems) {
      if (!results.has(item.id)) {
        recordResult(item, cancelState.cancelled ? 'cancelled' : 'failed')
      }
    }

    return {
      summary: {
        total,
        success: successCount,
        failed: failedCount,
        skipped: skippedCount,
        cancelled: cancelledCount
      },
      items: [...results.values()].sort((left, right) => left.order - right.order),
      updates
    }
  } finally {
    cancelStates.delete(taskId)
    pushProgress(taskId, 'batchRename.progressExecuting', 1, 1, {
      dismiss: true
    })
  }
}
