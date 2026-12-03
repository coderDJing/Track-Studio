import { constants } from 'node:fs'
import { copyFile, mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout } from 'node:timers/promises'

const errno = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code

export async function readFolderExportDestination(destination: unknown): Promise<string> {
  if (typeof destination !== 'string' || !path.isAbsolute(destination)) {
    throw new Error('Invalid export destination')
  }
  if (!(await stat(destination)).isDirectory()) {
    throw new Error('Export destination is not a directory')
  }
  return destination
}

export async function createFolderForPlaylistExport(parent: string, name: string): Promise<string> {
  for (let index = 0; ; index++) {
    const folder = path.join(parent, index === 0 ? name : `${name}(${index})`)
    try {
      await mkdir(folder)
      return folder
    } catch (error) {
      if (errno(error) !== 'EEXIST') throw error
    }
  }
}

export async function copyTrackForFolderExport(source: string, target: string): Promise<string> {
  const { dir, name, ext } = path.parse(target)
  for (let index = 0; ; index++) {
    const destination = index === 0 ? target : path.join(dir, `${name}(${index})${ext}`)
    for (let attempt = 0; ; attempt++) {
      try {
        await copyFile(source, destination, constants.COPYFILE_EXCL)
        return destination
      } catch (error) {
        const code = errno(error)
        if (code === 'EEXIST') break
        if (attempt === 5 || !['EBUSY', 'EPERM', 'EACCES', 'EAGAIN'].includes(code || '')) {
          throw error
        }
        await setTimeout(40 * (attempt + 1))
      }
    }
  }
}
