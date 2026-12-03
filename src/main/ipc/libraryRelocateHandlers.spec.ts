import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { LibraryRelocateProgress } from '../services/libraryRelocate/types'
import { registerLibraryRelocateHandlers } from './libraryRelocateHandlers'

const fixture = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, payload?: unknown) => Promise<unknown>>(),
  progress: null as LibraryRelocateProgress | null,
  main: null as unknown,
  inspect: vi.fn(async () => ({ kind: 'none' })),
  checkReady: vi.fn(async () => ({ sourcePath: '/music/Library' })),
  prepare: vi.fn(async () => {}),
  run: vi.fn(async () => ({ phase: 'completed' }))
}))

vi.mock('electron', () => ({
  dialog: {},
  ipcMain: {
    handle: (name: string, handler: (event: unknown, payload?: unknown) => Promise<unknown>) =>
      fixture.handlers.set(name, handler)
  }
}))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../store', () => ({ default: { layoutConfig: {}, settingConfig: {} } }))
vi.mock('../window/mainWindow', () => ({
  default: {
    get instance() {
      return fixture.main
    }
  }
}))
vi.mock('../window/libraryRelocateWindow', () => ({
  default: {
    createWindow: vi.fn(async () => {}),
    closeWindow: vi.fn(),
    get progress() {
      return fixture.progress
    },
    setProgress: (progress: LibraryRelocateProgress) => {
      fixture.progress = progress
    }
  }
}))
vi.mock('../window/startupWindow', () => ({ default: { createWindow: vi.fn(async () => {}) } }))
vi.mock('../librarySetup', () => ({ openLibrarySetupWindow: vi.fn() }))
vi.mock('../layoutConfig', () => ({ mergeLayoutConfig: vi.fn(), persistLayoutConfig: vi.fn() }))
vi.mock('../services/libraryRelocate/openDialog', () => ({ openLibraryRelocateDialog: vi.fn() }))
vi.mock('../bootstrap/prepareDatabase', () => ({ prepareAndOpenMainWindow: vi.fn() }))
vi.mock('../services/libraryRelocate', async () => {
  const { LibraryRelocateError } = await import('../services/libraryRelocate/types')
  return {
    LibraryRelocateError,
    inspectPendingLibraryRelocate: fixture.inspect,
    checkLibraryRelocateReady: fixture.checkReady,
    getRelocateBusyDetails: () => undefined,
    toRelocateErrorCode: (error: unknown) =>
      error instanceof LibraryRelocateError ? error.code : 'COPY_FAILED',
    toRelocateErrorMessage: (error: unknown) =>
      error instanceof Error ? error.message : String(error),
    previewLibraryRelocate: vi.fn(async () => ({
      sourcePath: '/music/Library',
      destPath: '/dest/Library',
      parentPath: '/dest',
      folderName: 'Library',
      sameVolume: true,
      totalBytes: 100,
      totalFiles: 1
    })),
    beginRelocateAbortSignal: () => new AbortController().signal,
    prepareLibraryRuntimeForRelocate: fixture.prepare,
    runLibraryRelocate: fixture.run
  }
})

it('串行处理移动请求，主窗口拒绝关闭时允许重试准备', async () => {
  registerLibraryRelocateHandlers()
  let allowClose = false
  let destroyed = false
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => destroyed,
    isMaximized: () => false,
    getSize: () => [960, 600],
    webContents: Object.assign(new EventEmitter(), { isDestroyed: () => destroyed }),
    close: vi.fn(() => {
      window.emit('close', { defaultPrevented: !allowClose })
      if (allowClose) {
        destroyed = true
        window.emit('closed')
      }
    })
  })
  fixture.main = window
  const start = fixture.handlers.get('library-relocate:start')!
  const opening = start({}, { parentPath: '/dest' })
  await expect(start({}, { parentPath: '/dest' })).resolves.toMatchObject({
    success: false,
    code: 'RELOCATE_ACTIVE'
  })
  await expect(opening).resolves.toMatchObject({ success: true })
  await vi.waitFor(() =>
    expect(fixture.progress).toMatchObject({ phase: 'failed', errorCode: 'LIBRARY_BUSY' })
  )
  expect(fixture.checkReady).toHaveBeenCalledTimes(1)
  expect(fixture.prepare).not.toHaveBeenCalled()
  expect(fixture.run).not.toHaveBeenCalled()

  allowClose = true
  fixture.prepare.mockRejectedValueOnce(new Error('cannot close database'))
  const retry = fixture.handlers.get('library-relocate:retry')!
  await expect(retry({})).resolves.toMatchObject({ success: true })
  await vi.waitFor(() =>
    expect(fixture.progress).toMatchObject({ phase: 'failed', errorCode: 'COPY_FAILED' })
  )
  expect(window.close).toHaveBeenCalledTimes(2)
  expect(fixture.run).not.toHaveBeenCalled()
  await expect(retry({})).resolves.toMatchObject({ success: true })
  await vi.waitFor(() => expect(fixture.run).toHaveBeenCalledTimes(1))
})
