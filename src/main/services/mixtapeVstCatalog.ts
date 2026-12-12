import { app, dialog } from 'electron'
import { homedir } from 'node:os'
import { readFile, writeFile, rename, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { validVstUid, type VstEffect, type VstCatalog } from '../../shared/mixtapeVst'
import { launchVst } from './mixtapeVstProcess'

type Installed = VstEffect & { file: string }
type Registry = { effects: Installed[]; folders: string[]; failed: string[] }

export function vstBinary() {
  const name = 'frkb-vst-host' + (process.platform === 'win32' ? '.exe' : '')
  return app.isPackaged
    ? path.join(process.resourcesPath, 'vst-host', name)
    : path.join(app.getAppPath(), 'rust_package/vst-host/target/bundle', name)
}
function registryFile() {
  return path.join(app.getPath('userData'), 'mixtape-vst3.json')
}
function roots() {
  if (process.platform === 'darwin')
    return ['/Library/Audio/Plug-Ins/VST3', path.join(homedir(), 'Library/Audio/Plug-Ins/VST3')]
  const { CommonProgramFiles, LOCALAPPDATA } = process.env
  return [
    ...(CommonProgramFiles ? [path.join(CommonProgramFiles, 'VST3')] : []),
    ...(LOCALAPPDATA ? [path.join(LOCALAPPDATA, 'Programs', 'Common', 'VST3')] : [])
  ]
}
async function read(): Promise<Registry> {
  try {
    const data: Registry = JSON.parse(await readFile(registryFile(), 'utf8'))
    if (Array.isArray(data.effects) && Array.isArray(data.folders) && Array.isArray(data.failed))
      return data
    throw Error('Invalid VST3 registry')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return { effects: [], folders: [], failed: [] }
  }
}
// Sessions receive only a class UID. Never resolve a module path from a playlist or renderer message.
export async function installedVst(uid: string) {
  const found = (await read()).effects.find((p) => p.uid === uid)
  if (
    !validVstUid(uid) ||
    !found ||
    !path.isAbsolute(found.file) ||
    path.extname(found.file).toLowerCase() !== '.vst3'
  )
    throw Error('VST3 plugin is missing. Rescan required.')
  return found
}
async function candidates(root: string, out: Set<string>, failed: string[], depth = 0) {
  if (depth > 12) return
  try {
    for (const file of await readdir(root, { withFileTypes: true })) {
      if (file.isSymbolicLink() || file.name.startsWith('.')) continue
      const child = path.join(root, file.name)
      if (file.name.toLowerCase().endsWith('.vst3')) out.add(child)
      else if (file.isDirectory()) await candidates(child, out, failed, depth + 1)
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') failed.push(root)
  }
}
function visible({ effects, folders, failed }: Registry): VstCatalog {
  return {
    effects: effects.map(({ uid, name, vendor, version }) => ({ uid, name, vendor, version })),
    folders,
    failed
  }
}
let scanning: Promise<VstCatalog> | undefined
export async function catalog(action: 'list' | 'scan' | 'folder' | 'forget', folder?: string) {
  if (action === 'list') return visible(await read())
  while (scanning) {
    if (action === 'scan') return scanning
    await scanning
  }
  scanning = scan(action, folder).finally(() => {
    scanning = undefined
  })
  return scanning
}
async function scan(action: 'scan' | 'folder' | 'forget', folder?: string) {
  const previous = await read()
  const folders = new Set(previous.folders)
  if (action === 'forget' && (!folder || !folders.delete(folder))) return visible(previous)
  if (action === 'folder') {
    const chosen = await dialog.showOpenDialog({ properties: ['openDirectory'] })
    if (chosen.canceled || !chosen.filePaths[0]) return visible(previous)
    folders.add(chosen.filePaths[0])
  }
  const files = new Set<string>()
  const failed: string[] = []
  for (const root of new Set([...roots(), ...folders])) {
    if (
      root.toLowerCase().endsWith('.vst3') &&
      (await stat(root).catch(() => undefined))?.isDirectory()
    )
      files.add(root)
    else await candidates(root, files, failed)
  }
  const known = new Map<string, Installed>()
  for (const file of files) {
    const run = launchVst(vstBinary(), 'scan', file)
    try {
      const items = (await run.ready) as VstEffect[]
      for (const item of items) {
        if (
          !validVstUid(item.uid) ||
          typeof item.name !== 'string' ||
          !item.name ||
          item.name.length > 256
        )
          continue
        if (!known.has(item.uid)) known.set(item.uid, { ...item, file })
      }
    } catch {
      failed.push(file)
    } finally {
      run.close()
    }
  }
  const result = {
    effects: [...known.values()].sort((a, b) => a.name.localeCompare(b.name)),
    folders: [...folders],
    failed
  }
  const dest = registryFile()
  await writeFile(dest + '.tmp', JSON.stringify(result), 'utf8')
  await rename(dest + '.tmp', dest)
  return visible(result)
}
