import { stat } from 'node:fs/promises'
import { probePioneerDeviceLibraryRoot } from './deviceDetection'
import type { PioneerLibraryKind } from './types'
import { readPioneerUsbUuid } from './usbIdentity'

const readFileRevision = async (filePath: string, optional = false) => {
  try {
    const { size, mtimeMs, ctimeMs, dev, ino } = await stat(filePath)
    return [size, mtimeMs, ctimeMs, dev, ino]
  } catch (error) {
    if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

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
  const paths = [primary]
  if (libraryType === 'deviceLibrary' && probe.oneLibraryDbPath) paths.push(probe.oneLibraryDbPath)
  const revisions = await Promise.all(
    paths.map(async (filePath) => [
      filePath,
      await readFileRevision(filePath),
      ...(filePath === probe.oneLibraryDbPath
        ? [await readFileRevision(`${filePath}-wal`, true)]
        : [])
    ])
  ).catch(async (error: unknown) => {
    if (!(await matchesIdentity())) return null
    throw error
  })
  return revisions && (await matchesIdentity()) ? JSON.stringify(revisions) : ''
}
