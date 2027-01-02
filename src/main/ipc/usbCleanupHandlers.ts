import { BrowserWindow, dialog, ipcMain, type WebContents } from 'electron'
import path from 'node:path'
import fs from 'node:fs/promises'
import type {
  UsbArtworkApplyRequest,
  UsbArtworkPreviewRequest,
  UsbCleanupItem,
  UsbCleanupRequest,
  UsbCleanupPlaylist,
  UsbCleanupProgress,
  UsbCleanupResponse,
  UsbCleanupSelection
} from '../../shared/pioneerUsbCleanup'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import { readPioneerUsbUuid } from '../services/pioneerDeviceLibrary/usbIdentity'
import { waitForPioneerUsbEdits } from '../services/pioneerDeviceLibrary/usbSongEditing'
import {
  readUsbRootIdentity,
  assertUsbRoot,
  assertEditorClosed,
  withPioneerUsbExclusive,
  withPioneerUsbRead
} from '../services/pioneerDeviceLibrary/usbWrite'
import { usbRecovery } from '../services/pioneerDeviceLibrary/usbLocalRecovery'
import {
  assertUsbFileContainment,
  resolveUsbFile
} from '../services/pioneerDeviceLibrary/usbWriteFiles'
import {
  applyCleanup,
  cleanupPreview,
  inspectCleanup,
  verifyCleanupSelection,
  selectedCleanupItems,
  type CleanupState
} from '../services/pioneerDeviceLibrary/usbCleanup'
import {
  addCleanupTracks,
  resolveCleanupSongs
} from '../services/pioneerDeviceLibrary/usbCleanupPlaylist'
import { readCleanupWaveform } from '../services/pioneerDeviceLibrary/usbCleanupWaveform'
import { UsbArtworkRepair } from '../services/pioneerDeviceLibrary/usbCleanupArtwork'
import { UsbMediaRepair } from '../services/pioneerDeviceLibrary/usbMediaRepair'

type Session = {
  request: UsbCleanupRequest
  root: string
  device?: number
  identity?: string
  cancel: AbortController
  visible: Map<string, UsbCleanupItem>
  state?: CleanupState
  artwork?: UsbArtworkRepair
  media?: UsbMediaRepair
  checkingMedia?: boolean
  plan?: { ids: string[]; token: string; expires: number }
  busy: boolean
  progress: (p: Omit<UsbCleanupProgress, 'runId'>) => void
  dispose: () => void
}
const runs = new Map<number, Session>()
async function result<T>(task: () => Promise<T>): Promise<UsbCleanupResponse<T>> {
  try {
    return { ok: true, result: await task() }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
const unavailable = '设备或清理清单已变化，请重新扫描'
function session(sender: WebContents, request: { runId: string }, ready = true) {
  const run = runs.get(sender.id)
  if (
    !run ||
    run.busy ||
    run.checkingMedia ||
    run.request.runId !== request?.runId ||
    (ready && !run.state?.report.complete)
  )
    throw new Error(unavailable)
  return run
}
async function checkVolume(run: Session) {
  run.cancel.signal.throwIfAborted()
  const { root, request } = run
  if (
    !request.usbUuid ||
    (await fs.stat(root)).dev !== run.device ||
    (await readPioneerUsbUuid(root)) !== request.usbUuid
  )
    throw new Error(unavailable)
  run.cancel.signal.throwIfAborted()
}

function begin(sender: WebContents, request: UsbCleanupRequest) {
  const owner = sender.id
  const old = runs.get(owner)
  if (
    old?.busy ||
    typeof request?.runId !== 'string' ||
    !request.runId ||
    request.runId.length > 128 ||
    typeof request.rootPath !== 'string' ||
    !path.isAbsolute(request.rootPath)
  )
    throw new Error(unavailable)
  old?.dispose()
  const run: Session = {
    request,
    root: path.resolve(request.rootPath),
    cancel: new AbortController(),
    visible: new Map(),
    busy: false,
    progress(p) {
      if (run.cancel.signal.aborted || sender.isDestroyed()) return
      if (!run.state) for (const item of p.items ?? []) run.visible.set(item.id, item)
      sender.send('pioneer-device-library:cleanup-progress', { ...p, runId: request.runId })
    },
    dispose() {
      run.cancel.abort()
      if (runs.get(owner) === run) runs.delete(owner)
      sender.removeListener('destroyed', run.dispose)
    }
  }
  runs.set(owner, run)
  sender.once('destroyed', run.dispose)
  return run
}

async function modify<T>(
  run: Session,
  write: (state: CleanupState, guard: () => Promise<void>) => Promise<T>
) {
  const state = run.state
  if (!state || !state.report.complete || run.busy) throw new Error(unavailable)
  run.busy = true
  try {
    assertLibraryMergeMutationAllowed()
    await waitForPioneerUsbEdits(run.root)
    const drive = await assertUsbRoot(run.root, false)
    if (path.relative(run.root, drive.root) || drive.deviceIdentity !== run.identity)
      throw new Error(unavailable)
    const guard = () => checkVolume(run)
    return await withPioneerUsbExclusive(run.root, async () => {
      await guard()
      if (
        state.hashes.size &&
        [...state.hashes].some(([file, hash]) => hash && /^Engine Library[\\/]/i.test(file))
      )
        await assertEditorClosed(true)
      await usbRecovery()?.guard(run.root)
      run.cancel.signal.throwIfAborted()
      return write(state, guard)
    })
  } finally {
    run.busy = false
    run.dispose()
  }
}

export function registerUsbCleanupHandlers() {
  ipcMain.handle('pioneer-device-library:cleanup-scan', ({ sender }, request: UsbCleanupRequest) =>
    result(async () => {
      const run = begin(sender, request)
      try {
        const drive = await readUsbRootIdentity(run.root)
        if (path.relative(run.root, drive.root)) throw new Error(unavailable)
        run.identity = drive.deviceIdentity
        run.device = (await fs.stat(run.root)).dev
        await checkVolume(run)
        return await withPioneerUsbRead(run.root, async () => {
          const state = await inspectCleanup(
            run.root,
            request.usbUuid,
            run.cancel.signal,
            run.progress
          )
          await checkVolume(run)
          run.cancel.signal.throwIfAborted()
          run.state = state
          run.visible = state.index
          return state.report
        })
      } catch (error) {
        run.dispose()
        throw error
      }
    })
  )
  ipcMain.handle('pioneer-device-library:cleanup-cancel', ({ sender }, id: string) => {
    const run = runs.get(sender.id)
    if (run && run.request.runId === id && !run.busy) run.dispose()
  })
  ipcMain.handle(
    'pioneer-device-library:cleanup-waveform',
    ({ sender }, req: UsbCleanupRequest & { id: string }) =>
      result(async () => {
        const run = session(sender, req, false)
        const item = run.visible.get(req.id)
        if (!item || (item.kind !== 'unassigned' && item.kind !== 'orphan'))
          throw new Error(unavailable)
        await checkVolume(run)
        return withPioneerUsbRead(run.root, async () => {
          for (const file of [item.path, item.analyzePath]) {
            if (file) await assertUsbFileContainment(run.root, resolveUsbFile(run.root, file))
          }
          const data = await readCleanupWaveform(run.root, item)
          await checkVolume(run)
          return data
        })
      })
  )
  ipcMain.handle(
    'pioneer-device-library:cleanup-media-preview',
    ({ sender }, req: { runId: string }) =>
      result(async () => {
        const run = session(sender, req)
        run.checkingMedia = true
        run.media = undefined
        try {
          await checkVolume(run)
          const repair = new UsbMediaRepair(run.state!)
          const preview = await withPioneerUsbRead(run.root, () =>
            repair.preview(run.cancel.signal, run.progress)
          )
          await checkVolume(run)
          if (preview.token) run.media = repair
          return preview
        } finally {
          run.checkingMedia = false
        }
      })
  )
  ipcMain.handle(
    'pioneer-device-library:cleanup-media-apply',
    ({ sender }, req: { runId: string; token: string }) =>
      result(async () => {
        const run = session(sender, req)
        const repair = run.media
        if (!repair || typeof req.token !== 'string' || !req.token) throw new Error(unavailable)
        run.media = undefined
        return modify(run, (state, guard) =>
          repair.apply(
            req.token,
            run.cancel.signal,
            async () => {
              await guard()
              const drive = await assertUsbRoot(run.root, false)
              if (drive.deviceIdentity !== run.identity || path.relative(drive.root, run.root))
                throw new Error(unavailable)
              if ([...state.hashes].some(([p, hash]) => hash && /^Engine Library[\\/]/i.test(p)))
                await assertEditorClosed(true)
            },
            run.progress
          )
        )
      })
  )
  ipcMain.handle(
    'pioneer-device-library:cleanup-artwork-preview',
    ({ sender }, req: UsbArtworkPreviewRequest) =>
      result(async () => {
        const run = session(sender, req)
        const artwork = (run.artwork ??= new UsbArtworkRepair(run.state!))
        if (!artwork.canPreview(req.id)) throw new Error(unavailable)
        await checkVolume(run)
        let file: string | undefined
        if (req.chooseFile === true) {
          const owner = BrowserWindow.fromWebContents(sender)
          if (!owner) throw new Error(unavailable)
          const picked = await dialog.showOpenDialog(owner, {
            properties: ['openFile'],
            filters: [{ name: 'JPEG / PNG', extensions: ['jpg', 'jpeg', 'png'] }]
          })
          if (picked.canceled || !picked.filePaths.length) return null
          file = picked.filePaths[0]
          await checkVolume(run)
        }
        if (run.busy) throw new Error(unavailable)
        return withPioneerUsbRead(run.root, async () => {
          const preview = await artwork.preview(req.id, run.cancel.signal, file)
          await checkVolume(run)
          return preview
        })
      })
  )
  ipcMain.handle(
    'pioneer-device-library:cleanup-artwork-apply',
    ({ sender }, req: UsbArtworkApplyRequest) =>
      result(async () => {
        const run = session(sender, req)
        const artwork = run.artwork
        if (!artwork) throw new Error(unavailable)
        return modify(run, (_state, guard) =>
          artwork.apply(req.selections, run.cancel.signal, guard, run.progress)
        )
      })
  )
  ipcMain.handle('pioneer-device-library:cleanup-resolve', ({ sender }, req: UsbCleanupSelection) =>
    result(async () => {
      const run = session(sender, req)
      const state = run.state!
      const items = selectedCleanupItems(state, req.ids)
      await checkVolume(run)
      return withPioneerUsbRead(run.root, async () => {
        const songs = await resolveCleanupSongs(state, items)
        await checkVolume(run)
        return songs
      })
    })
  )
  ipcMain.handle('pioneer-device-library:cleanup-add', ({ sender }, req: UsbCleanupPlaylist) =>
    result(async () => {
      const run = session(sender, req)
      return modify(run, async (state, guard) => {
        const { fresh, items } = await verifyCleanupSelection(
          state,
          req.ids,
          run.cancel.signal,
          run.progress
        )
        await addCleanupTracks(fresh, items, req, guard)
      })
    })
  )
  ipcMain.handle('pioneer-device-library:cleanup-prepare', ({ sender }, req: UsbCleanupSelection) =>
    result(async () => {
      const run = session(sender, req)
      await checkVolume(run)
      if (run.busy) throw new Error(unavailable)
      const plan = cleanupPreview(run.state!, req.ids)
      run.plan = { ids: req.ids, token: plan.token, expires: Date.now() + 10 * 60 * 1000 }
      return plan
    })
  )
  ipcMain.handle(
    'pioneer-device-library:cleanup-apply',
    ({ sender }, req: { runId: string; token: string }) =>
      result(async () => {
        const run = session(sender, req)
        const plan = run.plan
        if (!plan || plan.token !== req.token || plan.expires < Date.now())
          throw new Error(unavailable)
        run.plan = undefined
        return modify(run, (state, guard) =>
          applyCleanup(state, plan.ids, run.cancel.signal, guard, run.progress)
        )
      })
  )
}
