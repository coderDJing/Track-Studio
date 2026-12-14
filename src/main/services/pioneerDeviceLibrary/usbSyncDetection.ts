import { readPioneerUsbUuid } from './usbIdentity'
import path from 'node:path'
import { catalogFileRevisions } from './usbCatalogFiles'
import type { UsbSyncReport, UsbSyncState } from '../../../shared/pioneerUsbSync'
import type { UsbRecoveryStore } from './usbLocalRecovery'
import { getPioneerDeviceWorkerPool } from './workerPool'

type SyncStatus = { state: UsbSyncState; detail?: string }
const cache = new Map<string, { uuid: string; stamp: string; status: SyncStatus }>()
const stamp = async (root: string) => {
  const dir = path.join(root, 'PIONEER', 'rekordbox')
  return JSON.stringify(await catalogFileRevisions(dir))
}
export type UsbInspection = { cancelFlag: Int32Array; onProgress: (progress: unknown) => void }
async function inspectVerified(
  root: string,
  recovery?: UsbRecoveryStore,
  includeDetails = false,
  inspection?: UsbInspection
) {
  const uuid = await readPioneerUsbUuid(root)
  const { verifiedBase, ...report } = await getPioneerDeviceWorkerPool().inspectUsbSync(
    root,
    await recovery?.checkpoint(root),
    includeDetails,
    inspection
  )
  if (uuid && verifiedBase && !(await recovery?.hasPending(root)))
    await recovery?.rememberSync(root, verifiedBase, uuid)
  return report
}
export async function inspectUsbLibrary(
  root: string,
  recovery?: UsbRecoveryStore,
  inspection?: UsbInspection
): Promise<UsbSyncReport> {
  if (recovery?.isWriting(root)) throw new Error('此 U 盘正在保存')
  const pending = await recovery?.status(root, false)
  if (pending?.state === 'interrupted') return pending
  const report = await inspectVerified(root, recovery, true, inspection)
  if (report.state === 'unified') {
    const local = await recovery?.status(root)
    if (local?.state === 'interrupted') return local
    if (local?.actions.includes('undo'))
      return { ...report, revision: local.revision, actions: ['undo'] }
  }
  return report
}
export async function cachedUsbSyncState(
  root: string,
  uuid: string,
  force: boolean,
  recovery?: UsbRecoveryStore
): Promise<SyncStatus> {
  try {
    const previous = cache.get(root)
    const pending = await recovery?.hasPending(root)
    if (recovery?.isWriting(root))
      return previous?.uuid === uuid
        ? previous.status
        : { state: 'protected', detail: '正在保存曲库' }
    if (pending) return { state: 'interrupted' }
    const current = await stamp(root)
    if (!force && previous?.uuid === uuid && previous.stamp === current) return previous.status
    const { state, detail } = await inspectVerified(root, recovery)
    const status = { state, detail }
    if (cache.size > 64) cache.clear()
    cache.set(root, { uuid, stamp: current, status })
    return status
  } catch (error) {
    cache.delete(root)
    return { state: 'protected', detail: error instanceof Error ? error.message : String(error) }
  }
}
export async function canUseSynchronizedCompanion(root: string) {
  const prior = cache.get(root)
  return prior?.status.state === 'unified' && prior.stamp === (await stamp(root))
}
