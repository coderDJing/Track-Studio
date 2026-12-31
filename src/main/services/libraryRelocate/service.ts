import fs from 'fs-extra'
import path from 'node:path'
import store from '../../store'
import { persistSettingConfig, queueSettingUpdate } from '../../settingsPersistence'
import { closeLibraryDb } from '../../libraryDb'
import { stopCloudSyncScheduler } from '../../cloudSyncScheduler'
import { stopCuratedLibraryLiveSync } from '../../curatedLibrarySync/liveSync'
import { cancelCuratedLibrarySync } from '../../curatedLibrarySync/engine'
import { waitForCloudWorkIdle } from '../../curatedLibrarySync/queue'
import { cancelSetLibrarySync } from '../../setLibrarySync/engine'
import { waitForSetScanCleanup } from '../../setLibrarySync/scanCleanup'
import {
  discardPendingLibraryTreeReconcile,
  stopLibraryTreeWatcher,
  waitForLibraryTreeWatcherIdle
} from '../../libraryTreeWatcher'
import { interruptBackgroundTaskExecution } from '../backgroundOrchestrator'
import { drainPlaylistViewVerifications } from '../playlistViewSnapshotService'
import { waitForAllRecycleBinCacheTransfers } from '../recycleBinCacheTransferQueue'
import {
  cancelAllKeyAnalysisForLibraryMerge,
  getKeyAnalysisLibraryMergeActivity
} from '../keyAnalysisQueue'
import { isLibraryMergeActive } from '../libraryMerge'
import { getLibraryMergeBusySnapshot } from '../libraryMerge/runtime'
import { isLibraryRelocateActive, setLibraryRelocateActive } from './activity'
import {
  clearLibraryRelocateJournal,
  patchLibraryRelocateJournal,
  readLibraryRelocateJournal
} from './journal'
import {
  collectLibraryInventory,
  assertNotNestedRelocate,
  hasIncompleteLibraryMergeWork,
  isFrkbLibraryRoot
} from './inventory'
import { previewLibraryRelocate } from './preflight'
import { rebaseRelocatedPaths } from './rebasePaths'
import {
  copyLibraryTree,
  isOwnedRelocateDestination,
  removeRelocateDestMarker,
  removeRelocateDirectory,
  renameLibraryRoot,
  verifyLibraryTree
} from './copyTree'
import { pathsEqual } from './paths'
import {
  LibraryRelocateError,
  type LibraryRelocateErrorCode,
  type LibraryRelocateJournal,
  type LibraryRelocatePreview,
  type LibraryRelocateProgress,
  type PendingRelocateInspection,
  type VerifiedLibraryFiles
} from './types'

let abortController: AbortController | null = null
let latestProgress: LibraryRelocateProgress | null = null
let enterResolver: (() => void) | null = null
let resumeBackgroundTasks: (() => void) | null = null
let lastJournalWriteAt = 0

const JOURNAL_WRITE_INTERVAL_MS = 1500
const committedPhases = new Set<LibraryRelocateJournal['phase']>([
  'switching',
  'deleting-source',
  'source-cleanup-failed',
  'completed'
])

const nowIso = () => new Date().toISOString()

const getSourceRoot = (): string =>
  String(store.databaseDir || store.settingConfig?.databaseUrl || '').trim()

const ensureDistinctRoots = async (sourcePath: string, destPath: string) => {
  const [source, dest] = await Promise.all([fs.realpath(sourcePath), fs.realpath(destPath)])
  const conflict = assertNotNestedRelocate(source, dest, path.dirname(dest))
  if (conflict) throw new LibraryRelocateError(conflict, '源目录和目标目录重叠')
}

const buildProgress = (
  patch: Partial<LibraryRelocateProgress> &
    Pick<LibraryRelocateProgress, 'phase' | 'sourcePath' | 'destPath'>
): LibraryRelocateProgress => ({
  copiedBytes: 0,
  totalBytes: 0,
  copiedFiles: 0,
  totalFiles: 0,
  currentPath: '',
  sameVolume: false,
  canCancel: patch.phase === 'copying' || patch.phase === 'renaming',
  ...latestProgress,
  ...patch
})

const emitProgress = (
  patch: Partial<LibraryRelocateProgress> &
    Pick<LibraryRelocateProgress, 'phase' | 'sourcePath' | 'destPath'>,
  onProgress?: (progress: LibraryRelocateProgress) => void
) => {
  latestProgress = buildProgress(patch)
  onProgress?.(latestProgress)
}

const throwIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) {
    throw new LibraryRelocateError('CANCELED', '已取消移动曲库')
  }
}

export { isLibraryRelocateActive }

export const getLibraryRelocateProgress = (): LibraryRelocateProgress | null => latestProgress

export const hasPendingLibraryRelocateJournal = async (): Promise<boolean> => {
  const journal = await readLibraryRelocateJournal()
  return !!journal
}

const isCommittedRelocate = async (
  journal: LibraryRelocateJournal,
  sourceExists: boolean,
  destExists: boolean
) =>
  committedPhases.has(journal.phase) ||
  (journal.phase === 'renaming' &&
    destExists &&
    !sourceExists &&
    (await isFrkbLibraryRoot(journal.destPath)))

export const inspectPendingLibraryRelocate = async (): Promise<PendingRelocateInspection> => {
  const journal = await readLibraryRelocateJournal()
  if (!journal) return { kind: 'none' }
  const sourceExists = await fs.pathExists(journal.sourcePath)
  const destExists = await fs.pathExists(journal.destPath)
  if (!sourceExists && !destExists) return { kind: 'orphan', journal }
  if (await isCommittedRelocate(journal, sourceExists, destExists)) {
    return { kind: 'auto-finish', journal }
  }
  if (!sourceExists) {
    return { kind: 'abort-only', journal, sourceExists: false, destExists }
  }
  return { kind: 'prompt', journal, sourceExists: true, destExists }
}

export const waitForRelocateUserEnter = (): Promise<void> =>
  new Promise((resolve) => {
    enterResolver = resolve
  })

export const notifyRelocateUserEnter = (): void => {
  enterResolver?.()
  enterResolver = null
}

const switchDatabaseUrl = async (destPath: string): Promise<void> => {
  await queueSettingUpdate(async () => {
    const nextSetting = { ...store.settingConfig, databaseUrl: destPath }
    await persistSettingConfig(nextSetting)
    store.settingConfig = nextSetting
    store.databaseDir = destPath
    if (String(process.env.FRKB_DEV_DATABASE_URL || '').trim()) {
      process.env.FRKB_DEV_DATABASE_URL = destPath
    }
  })
}

const flushJournal = async (
  preview: LibraryRelocatePreview,
  patch: Partial<LibraryRelocateJournal>,
  force = false
) => {
  const now = Date.now()
  if (!force && now - lastJournalWriteAt < JOURNAL_WRITE_INTERVAL_MS) return
  lastJournalWriteAt = now
  await patchLibraryRelocateJournal({
    sourcePath: preview.sourcePath,
    destPath: preview.destPath,
    parentPath: preview.parentPath,
    folderName: preview.folderName,
    totalBytes: preview.totalBytes,
    totalFiles: preview.totalFiles,
    sameVolume: preview.sameVolume,
    createdAt: (await readLibraryRelocateJournal())?.createdAt || nowIso(),
    ...patch
  })
}

const quiesceLibraryRuntime = async (): Promise<void> => {
  // 主窗口已关闭。成功和放弃都会重新打开曲库，由启动流程恢复定时和实时同步。
  stopCloudSyncScheduler()
  stopCuratedLibraryLiveSync()
  cancelSetLibrarySync()
  await cancelCuratedLibrarySync()
  await waitForCloudWorkIdle()
  await waitForSetScanCleanup()
  discardPendingLibraryTreeReconcile()
  const treeIdle = await waitForLibraryTreeWatcherIdle(30000)
  if (!treeIdle) {
    throw new LibraryRelocateError('LIBRARY_BUSY', '库树后台更新尚未完成，请稍后再试')
  }
  stopLibraryTreeWatcher()
  discardPendingLibraryTreeReconcile()
  resumeBackgroundTasks ??= await interruptBackgroundTaskExecution()
  await waitForAllRecycleBinCacheTransfers()
  const keyActivity = getKeyAnalysisLibraryMergeActivity()
  if (keyActivity.any && !keyActivity.inFlight) {
    await cancelAllKeyAnalysisForLibraryMerge()
  }
  await drainPlaylistViewVerifications()
  closeLibraryDb()
}

const releaseLibraryRuntime = () => {
  setLibraryRelocateActive(false)
  abortController = null
  resumeBackgroundTasks?.()
  resumeBackgroundTasks = null
}

const assertRelocateReady = async (sourcePath: string): Promise<void> => {
  if (isLibraryRelocateActive()) {
    throw new LibraryRelocateError('RELOCATE_ACTIVE', '正在移动曲库')
  }
  if (isLibraryMergeActive()) {
    throw new LibraryRelocateError('MERGE_PENDING', '请先完成或恢复当前的合并库任务')
  }
  if (await hasIncompleteLibraryMergeWork(sourcePath)) {
    throw new LibraryRelocateError('MERGE_PENDING', '检测到未完成的合并库作业，请先完成或恢复')
  }
  const busy = getLibraryMergeBusySnapshot({ includeBackgroundTask: false, scope: 'full' })
  if (busy.blocking.length > 0 || busy.cancellable.length > 0) {
    throw new LibraryRelocateError('LIBRARY_BUSY', '当前仍有进行中的任务，请等待结束后再移动', {
      blocking: busy.blocking,
      cancellable: busy.cancellable
    })
  }
}

export const checkLibraryRelocateReady = async (): Promise<{ sourcePath: string }> => {
  const sourcePath = getSourceRoot()
  if (!sourcePath || !(await fs.pathExists(sourcePath))) {
    throw new LibraryRelocateError('SOURCE_NOT_READY', '当前曲库尚未打开或不存在')
  }
  if (await readLibraryRelocateJournal()) {
    throw new LibraryRelocateError('RELOCATE_ACTIVE', '有未完成的曲库移动，请先继续或放弃')
  }
  await assertRelocateReady(sourcePath)
  return { sourcePath }
}

const deleteSourceAfterSwitch = async (
  preview: LibraryRelocatePreview,
  onProgress?: (progress: LibraryRelocateProgress) => void,
  verifiedSource?: { dev: number; ino: number; files: VerifiedLibraryFiles }
): Promise<string | null> => {
  emitProgress(
    {
      phase: 'deleting-source',
      sourcePath: preview.sourcePath,
      destPath: preview.destPath,
      sameVolume: preview.sameVolume,
      canCancel: false,
      totalBytes: preview.totalBytes,
      totalFiles: preview.totalFiles,
      copiedBytes: preview.totalBytes,
      copiedFiles: preview.totalFiles
    },
    onProgress
  )
  await flushJournal(preview, { phase: 'deleting-source' }, true)
  if (!(await fs.pathExists(preview.sourcePath))) {
    rebaseRelocatedPaths(preview.sourcePath, preview.destPath)
    return null
  }
  if (pathsEqual(preview.sourcePath, preview.destPath)) {
    throw new LibraryRelocateError('SAME_PATH', '源路径与目标路径相同，拒绝删除')
  }
  if (!(await isFrkbLibraryRoot(preview.destPath))) {
    throw new LibraryRelocateError('VERIFY_FAILED', '目标目录不是完整曲库，拒绝删除旧目录')
  }
  let files: VerifiedLibraryFiles
  try {
    await ensureDistinctRoots(preview.sourcePath, preview.destPath)
    if (!(await isOwnedRelocateDestination(preview))) {
      throw new LibraryRelocateError('VERIFY_FAILED', '目标目录缺少本次移动的标记，保留旧目录')
    }
    if (verifiedSource) {
      files = verifiedSource.files
      const source = await fs.lstat(preview.sourcePath)
      if (
        !source.isDirectory() ||
        source.dev !== verifiedSource.dev ||
        source.ino !== verifiedSource.ino
      ) {
        throw new LibraryRelocateError('VERIFY_FAILED', '源目录在校验后已改变，保留旧目录')
      }
    } else {
      files = await verifyLibraryTree(preview)
    }
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  // 更新失败时保留源目录和移动日志，下一次可继续处理。
  rebaseRelocatedPaths(preview.sourcePath, preview.destPath, files)
  try {
    await removeRelocateDirectory(preview.sourcePath)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error || 'delete failed')
  }
}

const completeRelocate = async (
  preview: LibraryRelocatePreview,
  leftoverSourcePath: string | null,
  leftoverMessage: string | null,
  onProgress?: (progress: LibraryRelocateProgress) => void
) => {
  await removeRelocateDestMarker(preview)
  await clearLibraryRelocateJournal()
  releaseLibraryRuntime()
  if (leftoverSourcePath) {
    emitProgress(
      {
        phase: 'source-cleanup-failed',
        sourcePath: preview.sourcePath,
        destPath: preview.destPath,
        leftoverSourcePath,
        errorCode: 'DELETE_SOURCE_FAILED',
        errorMessage: leftoverMessage || '旧目录删除失败，请手动删除',
        canCancel: false,
        copiedBytes: preview.totalBytes,
        totalBytes: preview.totalBytes,
        copiedFiles: preview.totalFiles,
        totalFiles: preview.totalFiles,
        sameVolume: preview.sameVolume
      },
      onProgress
    )
    return
  }
  emitProgress(
    {
      phase: 'completed',
      sourcePath: preview.sourcePath,
      destPath: preview.destPath,
      canCancel: false,
      copiedBytes: preview.totalBytes,
      totalBytes: preview.totalBytes,
      copiedFiles: preview.totalFiles,
      totalFiles: preview.totalFiles,
      sameVolume: preview.sameVolume
    },
    onProgress
  )
}

const runCopyRelocate = async (
  preview: LibraryRelocatePreview,
  signal: AbortSignal,
  onProgress?: (progress: LibraryRelocateProgress) => void
) => {
  preview.sameVolume = false
  emitProgress(
    {
      phase: 'copying',
      sourcePath: preview.sourcePath,
      destPath: preview.destPath,
      sameVolume: preview.sameVolume,
      totalBytes: preview.totalBytes,
      totalFiles: preview.totalFiles,
      canCancel: true
    },
    onProgress
  )
  await flushJournal(preview, { phase: 'copying', copiedBytes: 0, copiedFiles: 0 }, true)
  const inventory = await collectLibraryInventory(preview.sourcePath)
  preview.totalBytes = inventory.totalBytes
  preview.totalFiles = inventory.files.length
  await copyLibraryTree({
    sourcePath: preview.sourcePath,
    destPath: preview.destPath,
    inventory,
    signal,
    onProgress: async (copiedBytes, copiedFiles, currentPath) => {
      emitProgress(
        {
          phase: 'copying',
          sourcePath: preview.sourcePath,
          destPath: preview.destPath,
          sameVolume: preview.sameVolume,
          copiedBytes,
          copiedFiles,
          currentPath,
          totalBytes: preview.totalBytes,
          totalFiles: preview.totalFiles,
          canCancel: true
        },
        onProgress
      )
      await flushJournal(preview, {
        phase: 'copying',
        copiedBytes,
        copiedFiles,
        totalBytes: preview.totalBytes,
        totalFiles: preview.totalFiles
      })
    }
  })
  throwIfAborted(signal)
  emitProgress(
    {
      phase: 'verifying',
      sourcePath: preview.sourcePath,
      destPath: preview.destPath,
      sameVolume: preview.sameVolume,
      copiedBytes: preview.totalBytes,
      copiedFiles: preview.totalFiles,
      totalBytes: preview.totalBytes,
      totalFiles: preview.totalFiles,
      canCancel: true
    },
    onProgress
  )
  await flushJournal(preview, { phase: 'verifying' }, true)
  const { dev, ino } = await fs.lstat(preview.sourcePath)
  const files = await verifyLibraryTree({ ...preview, signal })
  throwIfAborted(signal)
  emitProgress(
    {
      phase: 'switching',
      sourcePath: preview.sourcePath,
      destPath: preview.destPath,
      canCancel: false,
      copiedBytes: preview.totalBytes,
      totalBytes: preview.totalBytes,
      copiedFiles: preview.totalFiles,
      totalFiles: preview.totalFiles,
      sameVolume: preview.sameVolume
    },
    onProgress
  )
  await flushJournal(preview, { phase: 'switching' }, true)
  await switchDatabaseUrl(preview.destPath)
  const leftoverMessage = await deleteSourceAfterSwitch(preview, onProgress, { dev, ino, files })
  await completeRelocate(
    preview,
    leftoverMessage ? preview.sourcePath : null,
    leftoverMessage,
    onProgress
  )
}

const runRenameRelocate = async (
  preview: LibraryRelocatePreview,
  signal: AbortSignal,
  onProgress?: (progress: LibraryRelocateProgress) => void
) => {
  emitProgress(
    {
      phase: 'renaming',
      sourcePath: preview.sourcePath,
      destPath: preview.destPath,
      sameVolume: true,
      totalBytes: preview.totalBytes,
      totalFiles: preview.totalFiles,
      canCancel: true
    },
    onProgress
  )
  await flushJournal(preview, { phase: 'renaming' }, true)
  throwIfAborted(signal)
  await renameLibraryRoot({
    sourcePath: preview.sourcePath,
    destPath: preview.destPath,
    signal
  })
  emitProgress(
    {
      phase: 'switching',
      sourcePath: preview.sourcePath,
      destPath: preview.destPath,
      canCancel: false,
      copiedBytes: preview.totalBytes,
      totalBytes: preview.totalBytes,
      copiedFiles: preview.totalFiles,
      totalFiles: preview.totalFiles,
      sameVolume: true
    },
    onProgress
  )
  await flushJournal(preview, { phase: 'switching' }, true)
  await switchDatabaseUrl(preview.destPath)
  rebaseRelocatedPaths(preview.sourcePath, preview.destPath)
  await completeRelocate(preview, null, null, onProgress)
}

export const prepareLibraryRuntimeForRelocate = async (): Promise<void> => {
  await quiesceLibraryRuntime()
}

export const runLibraryRelocate = async (params: {
  preview: LibraryRelocatePreview
  signal?: AbortSignal
  onProgress?: (progress: LibraryRelocateProgress) => void
}): Promise<LibraryRelocateProgress> => {
  const preview = { ...params.preview }
  const signal = params.signal || abortController?.signal
  setLibraryRelocateActive(true)
  try {
    if (preview.sameVolume && !(await isOwnedRelocateDestination(preview))) {
      try {
        await runRenameRelocate(preview, signal || new AbortController().signal, params.onProgress)
        return latestProgress as LibraryRelocateProgress
      } catch (error) {
        const code =
          error && typeof error === 'object' && 'code' in error
            ? String((error as { code?: unknown }).code || '')
            : ''
        if (code !== 'EXDEV') throw error
      }
    }
    await runCopyRelocate(preview, signal || new AbortController().signal, params.onProgress)
    return latestProgress as LibraryRelocateProgress
  } catch (error) {
    if (error instanceof LibraryRelocateError && error.code === 'CANCELED') {
      throw error
    }
    const code: LibraryRelocateErrorCode =
      error instanceof LibraryRelocateError ? error.code : 'COPY_FAILED'
    emitProgress(
      {
        phase: 'failed',
        sourcePath: preview.sourcePath,
        destPath: preview.destPath,
        errorCode: code,
        errorMessage: error instanceof Error ? error.message : String(error || 'unknown error'),
        canCancel: false,
        sameVolume: preview.sameVolume,
        totalBytes: preview.totalBytes,
        totalFiles: preview.totalFiles
      },
      params.onProgress
    )
    throw error
  } finally {
    setLibraryRelocateActive(latestProgress?.phase === 'failed')
  }
}

export const abortLibraryRelocate = async (params?: {
  onProgress?: (progress: LibraryRelocateProgress) => void
}): Promise<{ sourceExists: boolean; destPath: string; sourcePath: string }> => {
  const journal = await readLibraryRelocateJournal()
  const [journalSourceExists, journalDestExists] = journal
    ? await Promise.all([fs.pathExists(journal.sourcePath), fs.pathExists(journal.destPath)])
    : [false, false]
  if (
    journal &&
    (journalSourceExists || journalDestExists) &&
    (pathsEqual(getSourceRoot(), journal.destPath) ||
      (await isCommittedRelocate(journal, journalSourceExists, journalDestExists)))
  ) {
    throw new LibraryRelocateError('RELOCATE_ACTIVE', '曲库已开始切换，不能放弃移动')
  }
  abortController?.abort()
  const progress = latestProgress
  const sourcePath = journal?.sourcePath || progress?.sourcePath || getSourceRoot()
  const destPath = journal?.destPath || progress?.destPath || ''
  emitProgress(
    {
      phase: 'cleanup',
      sourcePath,
      destPath,
      canCancel: false,
      sameVolume: journal?.sameVolume === true
    },
    params?.onProgress
  )
  if (
    journal &&
    journalDestExists &&
    path.isAbsolute(sourcePath) &&
    path.isAbsolute(destPath) &&
    pathsEqual(path.join(journal.parentPath, journal.folderName), destPath) &&
    !pathsEqual(sourcePath, destPath) &&
    (await isOwnedRelocateDestination(journal))
  ) {
    try {
      if (await fs.pathExists(sourcePath)) await ensureDistinctRoots(sourcePath, destPath)
      await removeRelocateDirectory(destPath)
    } catch (error) {
      throw new LibraryRelocateError(
        'COPY_FAILED',
        error instanceof Error ? error.message : '清理不完整的新目录失败'
      )
    }
  }
  await clearLibraryRelocateJournal()
  releaseLibraryRuntime()
  const sourceExists = !!sourcePath && (await fs.pathExists(sourcePath))
  latestProgress = null
  return { sourceExists, destPath, sourcePath }
}

export const autoFinishPendingRelocate = async (
  onProgress?: (progress: LibraryRelocateProgress) => void
): Promise<LibraryRelocateProgress> => {
  const journal = await readLibraryRelocateJournal()
  if (!journal) {
    throw new LibraryRelocateError('JOURNAL_INVALID', '没有可恢复的曲库移动任务')
  }
  setLibraryRelocateActive(true)
  abortController = new AbortController()
  const preview: LibraryRelocatePreview = {
    sourcePath: journal.sourcePath,
    destPath: journal.destPath,
    parentPath: journal.parentPath,
    folderName: journal.folderName,
    totalBytes: journal.totalBytes,
    totalFiles: journal.totalFiles,
    sameVolume: journal.sameVolume
  }
  try {
    if (!(await fs.pathExists(preview.destPath)) || !(await isFrkbLibraryRoot(preview.destPath))) {
      throw new LibraryRelocateError('VERIFY_FAILED', '目标曲库不完整，无法完成收尾')
    }
    let verifiedSource: { dev: number; ino: number; files: VerifiedLibraryFiles } | undefined
    if (!pathsEqual(String(store.settingConfig.databaseUrl || ''), preview.destPath)) {
      if (await fs.pathExists(preview.sourcePath)) {
        await ensureDistinctRoots(preview.sourcePath, preview.destPath)
        if (!(await isOwnedRelocateDestination(preview))) {
          throw new LibraryRelocateError('VERIFY_FAILED', '目标目录缺少本次移动的标记')
        }
        const { dev, ino } = await fs.lstat(preview.sourcePath)
        verifiedSource = { dev, ino, files: await verifyLibraryTree(preview) }
      }
      await switchDatabaseUrl(preview.destPath)
    }
    const leftoverMessage = await deleteSourceAfterSwitch(preview, onProgress, verifiedSource)
    await completeRelocate(
      preview,
      leftoverMessage ? preview.sourcePath : null,
      leftoverMessage,
      onProgress
    )
    return latestProgress as LibraryRelocateProgress
  } finally {
    if (latestProgress?.phase !== 'source-cleanup-failed') {
      setLibraryRelocateActive(false)
    }
  }
}

export const beginRelocateAbortSignal = (): AbortSignal => {
  abortController?.abort()
  abortController = new AbortController()
  latestProgress = null
  setLibraryRelocateActive(true)
  return abortController.signal
}

export const requestRelocateCancel = (): void => {
  abortController?.abort()
}

export const previewFromJournal = async (
  journal: LibraryRelocateJournal
): Promise<LibraryRelocatePreview> =>
  previewLibraryRelocate({
    sourcePath: journal.sourcePath,
    parentPath: journal.parentPath,
    resumeDestPath: journal.destPath
  })

export { previewLibraryRelocate }
export type { LibraryRelocatePreview }

export const toRelocateErrorCode = (error: unknown): LibraryRelocateErrorCode =>
  error instanceof LibraryRelocateError ? error.code : 'COPY_FAILED'

export const toRelocateErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error || 'unknown error')

export const getRelocateBusyDetails = (
  error: unknown
): { blocking: string[]; cancellable: string[] } | null => {
  if (!(error instanceof LibraryRelocateError) || error.code !== 'LIBRARY_BUSY') return null
  const blocking = Array.isArray(error.details?.blocking)
    ? error.details.blocking.map((item) => String(item))
    : []
  const cancellable = Array.isArray(error.details?.cancellable)
    ? error.details.cancellable.map((item) => String(item))
    : []
  return { blocking, cancellable }
}

export const journalToPreview = (journal: LibraryRelocateJournal): LibraryRelocatePreview => ({
  sourcePath: journal.sourcePath,
  destPath: journal.destPath,
  parentPath: journal.parentPath,
  folderName: journal.folderName,
  totalBytes: journal.totalBytes,
  totalFiles: journal.totalFiles,
  sameVolume: journal.sameVolume
})
