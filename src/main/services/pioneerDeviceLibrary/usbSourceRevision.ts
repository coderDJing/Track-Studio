import path from 'node:path'
import { catalogFileRevisions } from './usbCatalogFiles'
import { probePioneerDeviceLibraryRoot } from './deviceDetection'
import type { PioneerLibraryKind } from './types'
import { readPioneerUsbUuid } from './usbIdentity'

export async function readPioneerUsbSourceRevision(
  rootPath: string,
  libraryType: PioneerLibraryKind,
  usbUuid: string,
  options?: { allowUnidentified?: boolean }
): Promise<string> {
  if (libraryType !== 'deviceLibrary' && libraryType !== 'oneLibrary') return ''
  const root = typeof rootPath === 'string' ? rootPath.trim() : ''
  if (!root || (!usbUuid && !options?.allowUnidentified)) return ''
  const matchesIdentity = async () => !usbUuid || (await readPioneerUsbUuid(root)) === usbUuid
  if (!(await matchesIdentity())) return ''
  const probe = await probePioneerDeviceLibraryRoot(root)
  const primary = libraryType === 'oneLibrary' ? probe.oneLibraryDbPath : probe.exportPdbPath
  if (!primary) return ''
  const directory = path.dirname(primary)
  const revisions = await catalogFileRevisions(directory, primary).catch(async (error: unknown) => {
    if (!(await matchesIdentity())) return null
    throw error
  })
  return revisions && (await matchesIdentity()) ? JSON.stringify(revisions) : ''
}
