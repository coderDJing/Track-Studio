import { mainFilePathKey } from '../../filePathComparison'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { PioneerUsbRecording } from '../../../shared/pioneerUsbRecordings'

async function recordingDirectory(root: string) {
  const entries = await fs.readdir(root, { withFileTypes: true })
  const folder = entries.find(
    (entry) => entry.isDirectory() && /^PIONEER[ _-]REC$/i.test(entry.name)
  )
  return folder && path.join(root, folder.name)
}

async function inspect(filePath: string): Promise<PioneerUsbRecording> {
  const stat = await fs.lstat(filePath)
  if (!stat.isFile()) throw new Error('Invalid USB recording')
  return { filePath, name: path.basename(filePath), size: stat.size, mtimeMs: stat.mtimeMs }
}

export async function listUsbRecordings(root: string) {
  const dir = await recordingDirectory(root)
  if (!dir) return []
  const rows: PioneerUsbRecording[] = []
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.isFile() && !entry.name.startsWith('.') && /\.wav$/i.test(entry.name)) {
      rows.push(await inspect(path.join(dir, entry.name)))
    }
  }
  return rows.sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }))
}

export async function copyUsbRecording(
  root: string,
  row: PioneerUsbRecording,
  destination: string,
  verify: () => Promise<void>
) {
  const dir = await recordingDirectory(root)
  if (
    !dir ||
    path.basename(row.name) !== row.name ||
    row.name.startsWith('.') ||
    !/\.wav$/i.test(row.name) ||
    row.name.includes(':')
  ) {
    throw new Error('Invalid USB recording')
  }
  const source = path.join(dir, row.name)
  const check = async () => {
    const current = await inspect(source)
    if (
      mainFilePathKey(current.filePath) !== mainFilePathKey(row.filePath) ||
      current.size !== row.size ||
      current.mtimeMs !== row.mtimeMs
    )
      throw new Error('USB recording changed')
  }
  await check()
  await fs.mkdir(destination, { recursive: true })
  const base = path.parse(row.name).name
  for (let n = 1; ; n++) {
    const name = base + (n === 1 ? '' : ' (' + n + ')') + '.wav'
    const target = path.join(destination, name)
    try {
      await fs.copyFile(source, target, fs.constants.COPYFILE_EXCL)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw error
    }
    try {
      await check()
      await verify()
      if ((await fs.stat(target)).size !== row.size) throw new Error('Incomplete recording')
      return name
    } catch (error) {
      await fs.unlink(target)
      throw error
    }
  }
}
