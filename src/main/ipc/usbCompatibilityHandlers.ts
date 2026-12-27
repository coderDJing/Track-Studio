import { app, ipcMain, type WebContents } from 'electron'
import { stat, realpath } from 'node:fs/promises'
import store from '../store'
import path from 'node:path'
import type { CompatibilityRequest, CompatibilityResult } from '../../shared/usbCompatibility'
import type { Catalog } from '../../shared/usbCompatibilityCatalog'
import { readUsbRootIdentity, withPioneerUsbRead } from '../services/pioneerDeviceLibrary/usbWrite'
import { readPioneerVolumeFormat } from '../services/pioneerDeviceLibrary/deviceDetection'
import { readPioneerUsbUuid } from '../services/pioneerDeviceLibrary/usbIdentity'
import {
  assertUsbFileContainment,
  resolveUsbFile
} from '../services/pioneerDeviceLibrary/usbWriteFiles'
import {
  inspectCatalog,
  resolveCatalogTracks
} from '../services/pioneerDeviceLibrary/compatibility'
import { scanAudioAndCues } from '../services/usbCompatibility/scan'
import { openAudioCache } from '../services/usbCompatibility/cache'
import { fileRevision } from '../services/usbCompatibility/audio'

type Session = {
  request: CompatibilityRequest
  controller: AbortController
  device?: number
  identity?: string
  catalog?: Catalog
  revisions: Map<string, string>
  dispose: () => void
}
const sessions = new Map<number, Session>()
const stale = 'USB_DEVICE_CHANGED'
const cancelled = 'USB_CANCELLED'

async function wrap<T>(task: () => Promise<T>): Promise<CompatibilityResult<T>> {
  try {
    return { ok: true, result: await task() }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

function begin(sender: WebContents, request: CompatibilityRequest) {
  if (
    !request ||
    typeof request.runId !== 'string' ||
    !request.runId ||
    request.runId.length > 128 ||
    typeof request.rootPath !== 'string' ||
    !path.isAbsolute(request.rootPath) ||
    typeof request.usbUuid !== 'string' ||
    typeof request.force !== 'boolean' ||
    !['deviceLibrary', 'oneLibrary'].includes(request.libraryType) ||
    (request.playlistId !== undefined &&
      (!Number.isSafeInteger(request.playlistId) || request.playlistId <= 0))
  )
    throw new Error(stale)
  const owner = sender.id
  sessions.get(owner)?.dispose()
  const session: Session = {
    request: { ...request, rootPath: path.resolve(request.rootPath) },
    controller: new AbortController(),
    revisions: new Map(),
    dispose() {
      session.controller.abort(new Error(cancelled))
      if (sessions.get(owner) === session) sessions.delete(owner)
      sender.removeListener('destroyed', session.dispose)
    }
  }
  sessions.set(owner, session)
  sender.once('destroyed', session.dispose)
  return session
}
async function checkVolume(session: Session, probe = false) {
  const {
    request,
    controller: { signal }
  } = session
  signal.throwIfAborted()
  const root = request.rootPath
  try {
    if (
      (await stat(root)).dev !== session.device ||
      (await readPioneerUsbUuid(root)) !== request.usbUuid
    )
      throw new Error(stale)
    if (probe && (await readUsbRootIdentity(root)).deviceIdentity !== session.identity)
      throw new Error(stale)
  } catch {
    throw new Error(stale)
  }
  signal.throwIfAborted()
}

async function scan(sender: WebContents, input: CompatibilityRequest) {
  const session = begin(sender, input)
  const { request, controller } = session
  const { rootPath, runId } = request
  const { signal } = controller
  let timer: ReturnType<typeof setInterval> | undefined
  try {
    const drive = await readUsbRootIdentity(rootPath)
    if (path.relative(rootPath, drive.root)) throw new Error(stale)
    session.identity = drive.deviceIdentity
    session.device = (await stat(rootPath)).dev
    await checkVolume(session)
    let checking = false
    timer = setInterval(() => {
      if (checking || signal.aborted) return
      checking = true
      void checkVolume(session)
        .catch(() => controller.abort(new Error(stale)))
        .finally(() => {
          checking = false
        })
    }, 1200)
    return await withPioneerUsbRead(rootPath, async () => {
      const onProgress = (data: import('../../shared/usbCompatibility').CompatibilityProgress) => {
        if (!signal.aborted && !sender.isDestroyed())
          sender.send('pioneer-device-library:compatibility-progress', data)
      }
      onProgress({ runId, phase: 'catalog', checked: 0, total: 0, cached: 0 })
      const fileSystem = await readPioneerVolumeFormat(rootPath)
      const catalog = await inspectCatalog(request, signal)
      await checkVolume(session)
      const cache = await openAudioCache(
        app.getPath('userData'),
        rootPath,
        JSON.stringify([session.identity, request.usbUuid])
      ).catch(() => undefined)
      try {
        const { report, revisions } = await scanAudioAndCues({
          catalog,
          root: rootPath,
          fileSystem,
          cache,
          force: request.force,
          runId,
          signal,
          onProgress
        })
        await checkVolume(session, true)
        session.catalog = catalog
        session.revisions = revisions
        return report
      } finally {
        cache?.close()
      }
    })
  } catch (err) {
    const reason = signal.aborted ? signal.reason : err
    session.dispose()
    throw reason
  } finally {
    clearInterval(timer)
  }
}

export function registerUsbCompatibilityHandlers() {
  ipcMain.handle(
    'pioneer-device-library:compatibility-scan',
    ({ sender }, request: CompatibilityRequest) => wrap(() => scan(sender, request))
  )
  ipcMain.handle('pioneer-device-library:compatibility-cancel', ({ sender }, id: string) => {
    const session = sessions.get(sender.id)
    if (session?.request.runId === id) session?.dispose()
  })
  ipcMain.handle(
    'pioneer-device-library:compatibility-resolve',
    ({ sender }, query: { runId: string; ids: string[] }) =>
      wrap(async () => {
        const session = sessions.get(sender.id)
        if (
          !session?.catalog ||
          session.request.runId !== query?.runId ||
          !Array.isArray(query.ids) ||
          !query.ids.length ||
          query.ids.length > session.catalog.tracks.length ||
          new Set(query.ids).size !== query.ids.length ||
          !query.ids.every((id) => session.revisions.has(id))
        )
          throw new Error(stale)
        const { catalog, request } = session
        await checkVolume(session, true)
        if (store.databaseDir) {
          const dest = path.relative(request.rootPath, await realpath(store.databaseDir))
          if (!path.isAbsolute(dest) && dest !== '..' && !dest.startsWith('..' + path.sep))
            throw Error('本地 SET 库位于被检查的 U 盘上，无法导入')
        }
        return withPioneerUsbRead(request.rootPath, async () => {
          const selected = new Set(query.ids)
          for (const track of catalog.tracks) {
            if (!selected.has(track.id)) continue
            session.controller.signal.throwIfAborted()
            const file = resolveUsbFile(request.rootPath, track.path)
            await assertUsbFileContainment(request.rootPath, file)
            if ((await fileRevision(file)) !== session.revisions.get(track.id))
              throw new Error(stale)
          }
          const result = await resolveCatalogTracks(
            request,
            catalog,
            query.ids,
            session.controller.signal
          )
          await checkVolume(session, true)
          return result
        })
      })
  )
}
