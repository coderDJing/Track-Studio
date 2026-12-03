import { log } from '../../log'
import libraryRelocateWindow from '../../window/libraryRelocateWindow'
import {
  autoFinishPendingRelocate,
  clearLibraryRelocateJournal,
  inspectPendingLibraryRelocate,
  toRelocateErrorCode,
  toRelocateErrorMessage,
  waitForRelocateUserEnter,
  type LibraryRelocateJournal,
  type LibraryRelocateProgress
} from './index'

export type LibraryRelocateStartupResult = 'continue' | 'wait-ui'

const pushProgress = (progress: LibraryRelocateProgress) => {
  libraryRelocateWindow.setProgress(progress)
}

const showRecovery = (
  journal: LibraryRelocateJournal,
  phase: LibraryRelocateProgress['phase'],
  details?: Pick<LibraryRelocateProgress, 'errorCode' | 'errorMessage' | 'canAbort'>
) => {
  pushProgress({
    phase,
    sourcePath: journal.sourcePath,
    destPath: journal.destPath,
    copiedBytes: journal.copiedBytes,
    totalBytes: journal.totalBytes,
    copiedFiles: journal.copiedFiles,
    totalFiles: journal.totalFiles,
    currentPath: '',
    sameVolume: journal.sameVolume,
    canCancel: false,
    ...details
  })
}

export const handleLibraryRelocateStartup = async (): Promise<LibraryRelocateStartupResult> => {
  const pending = await inspectPendingLibraryRelocate()
  if (pending.kind === 'none') return 'continue'
  await libraryRelocateWindow.createWindow()
  if (pending.kind === 'orphan') {
    try {
      await clearLibraryRelocateJournal()
    } catch (error) {
      log.error('[library-relocate] 清理孤立移动记录失败', error)
      showRecovery(pending.journal, 'abort-only', {
        errorCode: toRelocateErrorCode(error),
        errorMessage: toRelocateErrorMessage(error)
      })
      return 'wait-ui'
    }
    libraryRelocateWindow.closeWindow()
    return 'continue'
  }
  if (pending.kind === 'auto-finish') {
    try {
      const result = await autoFinishPendingRelocate(pushProgress)
      if (result.phase === 'source-cleanup-failed') {
        await waitForRelocateUserEnter()
      }
      return 'continue'
    } catch (error) {
      log.error('[library-relocate] 收尾未完成的移动任务失败', {
        code: toRelocateErrorCode(error),
        message: toRelocateErrorMessage(error)
      })
      showRecovery(pending.journal, 'failed', {
        canAbort: false,
        errorCode: toRelocateErrorCode(error),
        errorMessage: toRelocateErrorMessage(error)
      })
      return 'wait-ui'
    }
  }
  showRecovery(pending.journal, pending.kind === 'abort-only' ? 'abort-only' : 'prompt')
  return 'wait-ui'
}
