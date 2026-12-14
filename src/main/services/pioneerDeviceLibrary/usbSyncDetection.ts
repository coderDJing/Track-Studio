import { readPioneerUsbUuid } from './usbIdentity'
import path from 'node:path'
import { catalogFileRevisions } from './usbCatalogFiles'
import type { UsbSyncReport, UsbSyncState } from '../../../shared/pioneerUsbSync'
import type { UsbRecoveryStore } from './usbLocalRecovery'
import { getPioneerDeviceWorkerPool } from './workerPool'

const cache = new Map<string, { uuid: string; stamp: string; state: UsbSyncState }>()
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
  const local = await recovery?.status(root)
  if (local?.state === 'interrupted') return local
  const report = await inspectVerified(root, recovery, true, inspection)
  if (local?.actions.includes('undo') && report.state === 'unified')
    return { ...report, revision: local.revision, actions: ['undo'] }
  return report
}
export async function cachedUsbSyncState(
  root: string,
  uuid: string,
  force: boolean,
  recovery?: UsbRecoveryStore
): Promise<UsbSyncState> {
  try {
    const previous = cache.get(root)
    const pending = await recovery?.hasPending(root)
    if (recovery?.isWriting(root)) return previous?.uuid === uuid ? previous.state : 'protected'
    if (pending) return 'interrupted'
    const current = await stamp(root)
    if (!force && previous?.uuid === uuid && previous.stamp === current) return previous.state
    const { state } = await inspectVerified(root, recovery)
    if (cache.size > 64) cache.clear()
    cache.set(root, { uuid, stamp: current, state })
    return state
  } catch {
    return 'protected'
  }
}
export async function canUseSynchronizedCompanion(root: string) {
  const prior = cache.get(root)
  return prior?.state === 'unified' && prior.stamp === (await stamp(root))
}
