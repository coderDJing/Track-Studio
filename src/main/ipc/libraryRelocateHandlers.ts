import { dialog, ipcMain, type OpenDialogOptions } from 'electron'
import path from 'node:path'
import { log } from '../log'
import store from '../store'
import mainWindow from '../window/mainWindow'
import { openLibrarySetupWindow } from '../librarySetup'
import libraryRelocateWindow from '../window/libraryRelocateWindow'
import startupWindow from '../window/startupWindow'
import { mergeLayoutConfig, persistLayoutConfig } from '../layoutConfig'
import { prepareAndOpenMainWindow } from '../bootstrap/prepareDatabase'
import { openLibraryRelocateDialog } from '../services/libraryRelocate/openDialog'
import {
  LibraryRelocateError,
  abortLibraryRelocate,
  autoFinishPendingRelocate,
  beginRelocateAbortSignal,
  checkLibraryRelocateReady,
  getRelocateBusyDetails,
  inspectPendingLibraryRelocate,
  isLibraryRelocateActive,
  notifyRelocateUserEnter,
  prepareLibraryRuntimeForRelocate,
  previewLibraryRelocate,
  requestRelocateCancel,
  runLibraryRelocate,
  toRelocateErrorCode,
  toRelocateErrorMessage,
  waitForRelocateUserEnter,
  type LibraryRelocatePreview,
  type LibraryRelocateProgress
} from '../services/libraryRelocate'

let runningRelocate: Promise<void> | null = null
let actionInFlight = false

const getErrorPayload = (error: unknown) => {
  if (error instanceof LibraryRelocateError) {
    return {
      success: false as const,
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
      ...(getRelocateBusyDetails(error) || {})
    }
  }
  return {
    success: false as const,
    code: toRelocateErrorCode(error),
    message: toRelocateErrorMessage(error)
  }
}

const persistMainLayout = async () => {
  const win = mainWindow.instance
  if (!win || win.isDestroyed()) return
  const size = win.getSize()
  const next = mergeLayoutConfig(store.layoutConfig, {
    isMaxMainWin: !!win.isMaximized(),
    ...(size ? { mainWindowWidth: size[0], mainWindowHeight: size[1] } : {})
  })
  store.layoutConfig = next
  await persistLayoutConfig(next)
}

const closeMainWindowAndWait = async () => {
  const win = mainWindow.instance
  if (!win || win.isDestroyed()) return
  await persistMainLayout()
  if (win.isDestroyed()) return
  const contents = win.webContents
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      if (!win.isDestroyed()) {
        win.removeListener('closed', onClosed)
        win.removeListener('close', onClose)
      }
      if (!contents.isDestroyed()) contents.removeListener('will-prevent-unload', onBlocked)
    }
    const onClosed = () => {
      cleanup()
      resolve()
    }
    const onBlocked = () => {
      cleanup()
      reject(new LibraryRelocateError('LIBRARY_BUSY', '主窗口尚未关闭'))
    }
    const onClose = (event: Electron.Event) => {
      if (event.defaultPrevented) onBlocked()
    }
    const timer = setTimeout(onBlocked, 10000)
    win.once('closed', onClosed)
    win.once('close', onClose)
    contents.once('will-prevent-unload', onBlocked)
    try {
      win.close()
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
}

const pushProgress = (progress: LibraryRelocateProgress) => {
  libraryRelocateWindow.setProgress(progress)
}

const finishToMainWindow = async () => {
  // 先建立接替窗口，再关闭移动窗；否则会短暂触发 window-all-closed 并退出应用。
  await startupWindow.createWindow()
  libraryRelocateWindow.closeWindow()
  await prepareAndOpenMainWindow()
}

const finishToInitWindow = async () => {
  openLibrarySetupWindow({
    mode: 'required',
    errorHint: {
      kind: 'cannot-read',
      databaseUrl: String(store.settingConfig.databaseUrl || '')
    }
  })
  libraryRelocateWindow.closeWindow()
}

const abortAndRestore = async () => {
  const aborted = await abortLibraryRelocate({ onProgress: pushProgress })
  const main = mainWindow.instance
  if (aborted.sourceExists && main && !main.isDestroyed()) {
    libraryRelocateWindow.closeWindow()
    main.focus()
    return
  }
  if (aborted.sourceExists) await finishToMainWindow()
  else await finishToInitWindow()
}

const runRelocateSession = async (
  preview: LibraryRelocatePreview,
  options: { finishCommit?: boolean }
) => {
  const signal = beginRelocateAbortSignal()
  pushProgress({
    phase: 'preparing',
    sourcePath: preview.sourcePath,
    destPath: preview.destPath,
    copiedBytes: 0,
    totalBytes: preview.totalBytes,
    copiedFiles: 0,
    totalFiles: preview.totalFiles,
    currentPath: '',
    sameVolume: preview.sameVolume,
    canCancel: false
  })
  try {
    await closeMainWindowAndWait()
    await prepareLibraryRuntimeForRelocate()
    const result = options.finishCommit
      ? await autoFinishPendingRelocate(pushProgress)
      : await runLibraryRelocate({ preview, signal, onProgress: pushProgress })
    if (result.phase === 'source-cleanup-failed') {
      await waitForRelocateUserEnter()
    }
    await finishToMainWindow()
  } catch (error) {
    if (error instanceof LibraryRelocateError && error.code === 'CANCELED') {
      try {
        await abortAndRestore()
        return
      } catch (cleanupError) {
        error = cleanupError
      }
    }
    const snapshot = libraryRelocateWindow.progress
    if (snapshot) {
      const pending = await inspectPendingLibraryRelocate()
      pushProgress({
        ...snapshot,
        phase: 'failed',
        canCancel: false,
        canAbort: pending.kind !== 'auto-finish',
        errorCode: toRelocateErrorCode(error),
        errorMessage: toRelocateErrorMessage(error)
      })
    }
    log.error('[library-relocate] 移动音乐库失败', {
      code: toRelocateErrorCode(error),
      message: toRelocateErrorMessage(error),
      sourcePath: preview.sourcePath,
      destPath: preview.destPath
    })
  }
}

const enqueueRelocateSession = (
  preview: LibraryRelocatePreview,
  options: { finishCommit?: boolean } = {}
) => {
  runningRelocate = runRelocateSession(preview, options).finally(() => {
    runningRelocate = null
  })
}

const registerRelocateAction = <Args extends unknown[]>(
  channel: string,
  action: (...args: Args) => Promise<unknown>
) => {
  ipcMain.handle(channel, async (_event, ...args: Args) => {
    if (actionInFlight) {
      return getErrorPayload(new LibraryRelocateError('RELOCATE_ACTIVE', '有移动操作正在处理'))
    }
    actionInFlight = true
    try {
      return await action(...args)
    } catch (error) {
      return getErrorPayload(error)
    } finally {
      actionInFlight = false
    }
  })
}

const requireIdleSession = () => {
  if (runningRelocate) throw new LibraryRelocateError('RELOCATE_ACTIVE', '有移动任务正在执行')
}

export function registerLibraryRelocateHandlers(): void {
  ipcMain.handle('library-relocate:run-from-menu', async () => {
    openLibraryRelocateDialog()
    return { success: true as const }
  })

  ipcMain.handle('library-relocate:check-ready', async () => {
    try {
      const ready = await checkLibraryRelocateReady()
      return { success: true as const, sourcePath: ready.sourcePath }
    } catch (error) {
      return getErrorPayload(error)
    }
  })

  ipcMain.handle('library-relocate:select-parent', async () => {
    try {
      const ready = await checkLibraryRelocateReady()
      const win = mainWindow.instance
      const dialogOptions: OpenDialogOptions = {
        properties: ['openDirectory'],
        defaultPath: path.dirname(ready.sourcePath)
      }
      const result =
        win && !win.isDestroyed()
          ? await dialog.showOpenDialog(win, dialogOptions)
          : await dialog.showOpenDialog(dialogOptions)
      if (result.canceled || !result.filePaths[0]) {
        return { success: true as const, canceled: true as const, parentPath: null }
      }
      return { success: true as const, canceled: false as const, parentPath: result.filePaths[0] }
    } catch (error) {
      return getErrorPayload(error)
    }
  })

  ipcMain.handle('library-relocate:preview', async (_event, payload?: { parentPath?: unknown }) => {
    try {
      const ready = await checkLibraryRelocateReady()
      const parentPath = String(payload?.parentPath || '').trim()
      if (!parentPath) {
        throw new LibraryRelocateError('PARENT_MISSING', '未选择目标父目录')
      }
      const preview = await previewLibraryRelocate({
        sourcePath: ready.sourcePath,
        parentPath
      })
      return { success: true as const, preview }
    } catch (error) {
      return getErrorPayload(error)
    }
  })

  registerRelocateAction('library-relocate:start', async (payload?: { parentPath?: unknown }) => {
    try {
      requireIdleSession()
      const ready = await checkLibraryRelocateReady()
      const parentPath = String(payload?.parentPath || '').trim()
      if (!parentPath) {
        throw new LibraryRelocateError('PARENT_MISSING', '未选择目标父目录')
      }
      const preview = await previewLibraryRelocate({
        sourcePath: ready.sourcePath,
        parentPath
      })
      await libraryRelocateWindow.createWindow()
      enqueueRelocateSession(preview)
      return { success: true as const }
    } catch (error) {
      log.error('[library-relocate] 无法开始移动音乐库', {
        code: toRelocateErrorCode(error),
        message: toRelocateErrorMessage(error)
      })
      return getErrorPayload(error)
    }
  })

  ipcMain.handle('library-relocate:get-state', () => ({ progress: libraryRelocateWindow.progress }))

  registerRelocateAction('library-relocate:continue', async () => {
    try {
      requireIdleSession()
      const pending = await inspectPendingLibraryRelocate()
      if (pending.kind !== 'prompt') {
        throw new LibraryRelocateError('JOURNAL_INVALID', '没有可继续的音乐库移动任务')
      }
      const { journal } = pending
      const preview = await previewLibraryRelocate({
        sourcePath: journal.sourcePath,
        parentPath: journal.parentPath,
        resumeDestPath: journal.destPath
      })
      enqueueRelocateSession(preview)
      return { success: true as const }
    } catch (error) {
      log.error('[library-relocate] 无法继续移动音乐库', {
        code: toRelocateErrorCode(error),
        message: toRelocateErrorMessage(error)
      })
      return getErrorPayload(error)
    }
  })

  registerRelocateAction('library-relocate:cancel', async () => {
    const current = libraryRelocateWindow.progress
    if (!runningRelocate || current?.canCancel !== true) {
      throw new LibraryRelocateError('RELOCATE_ACTIVE', '当前阶段无法取消')
    }
    requestRelocateCancel()
    pushProgress({ ...current, canCancel: false })
    return { success: true as const }
  })

  registerRelocateAction('library-relocate:abort', async () => {
    requireIdleSession()
    const previous = libraryRelocateWindow.progress
    if (!previous || !['prompt', 'abort-only', 'failed'].includes(previous.phase)) {
      throw new LibraryRelocateError('RELOCATE_ACTIVE', '当前阶段无法放弃移动')
    }
    try {
      await abortAndRestore()
      return { success: true as const }
    } catch (error) {
      if (libraryRelocateWindow.progress?.phase === 'cleanup') pushProgress(previous)
      log.error('[library-relocate] 放弃移动音乐库失败', {
        code: toRelocateErrorCode(error),
        message: toRelocateErrorMessage(error)
      })
      return getErrorPayload(error)
    }
  })

  registerRelocateAction('library-relocate:retry', async () => {
    try {
      requireIdleSession()
      const progress = libraryRelocateWindow.progress
      if (progress?.phase !== 'failed') {
        throw new LibraryRelocateError('JOURNAL_INVALID', '没有可重试的音乐库移动任务')
      }
      const pending = await inspectPendingLibraryRelocate()
      if (pending.kind === 'auto-finish') {
        enqueueRelocateSession(pending.journal, { finishCommit: true })
        return { success: true as const }
      }
      const preview = await previewLibraryRelocate({
        sourcePath: progress.sourcePath,
        parentPath: path.dirname(progress.destPath),
        resumeDestPath: progress.destPath
      })
      enqueueRelocateSession(preview)
      return { success: true as const }
    } catch (error) {
      return getErrorPayload(error)
    }
  })

  ipcMain.handle('library-relocate:enter-library', () => {
    if (libraryRelocateWindow.progress?.phase !== 'source-cleanup-failed') {
      return getErrorPayload(new LibraryRelocateError('RELOCATE_ACTIVE', '音乐库尚未切换完成'))
    }
    notifyRelocateUserEnter()
    return { success: true as const }
  })
}

export const isLibraryRelocateBlocking = (): boolean => isLibraryRelocateActive()
