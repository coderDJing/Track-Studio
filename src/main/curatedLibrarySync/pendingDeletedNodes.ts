import fs from 'node:fs/promises'
import { libraryAudioFileExtensions } from '../../shared/audioFormats'
import path from 'node:path'
import store from '../store'
import { NODE_UUID_MARKER_FILE, readUuidMarker } from '../libraryTreeDbHelpers'
import { loadLibraryNodes, removeLibraryNode } from '../libraryTreeDb'
import {
  readCuratedLibrarySyncPendingDeletedNodeIds,
  writeCuratedLibrarySyncPendingDeletedNodeIds
} from '../librarySettingsDb'
import { getCuratedLibraryAbsRoot, getNodeAbsPath, isPathInside, sameAbsPath } from './paths'

const collectDescendantUuids = (rootUuid: string): string[] => {
  if (!rootUuid) return []
  const nodes = loadLibraryNodes() || []
  const childrenByParent = new Map<string, string[]>()
  for (const node of nodes) {
    if (!node.parentUuid) continue
    const list = childrenByParent.get(node.parentUuid) || []
    list.push(node.uuid)
    childrenByParent.set(node.parentUuid, list)
  }
  const result: string[] = []
  const queue = [...(childrenByParent.get(rootUuid) || [])]
  for (let i = 0; i < queue.length; i += 1) {
    const uuid = queue[i]
    if (!uuid) continue
    result.push(uuid)
    queue.push(...(childrenByParent.get(uuid) || []))
  }
  return result
}

export const listPendingDeletedCuratedNodeIds = (): Set<string> =>
  new Set(readCuratedLibrarySyncPendingDeletedNodeIds())

/** 用户在精选库删了歌单/文件夹：记下 UUID，避免对账或落地又把空壳建回来。 */
export const rememberCuratedLibraryNodeDeletion = (uuid: string, absPath: string): void => {
  const root = getCuratedLibraryAbsRoot()
  const id = String(uuid || '').trim()
  const abs = String(absPath || '').trim()
  if (!root || !id || !abs) return
  if (!isPathInside(abs, root) || sameAbsPath(abs, root)) return
  const next = listPendingDeletedCuratedNodeIds()
  next.add(id)
  for (const child of collectDescendantUuids(id)) next.add(child)
  writeCuratedLibrarySyncPendingDeletedNodeIds([...next])
}

/**
 * 云上或本机还留着这个 UUID 时都要继续记着：
 * 云上还有 → 继续推墓碑；本机还在 → 禁止当成新建 upsert 回去。
 * 只有两边都没了才忘掉。
 */
export const prunePendingDeletedCuratedNodes = (
  cloudNodeIds: Set<string>,
  localNodeIds?: Set<string> | null
): void => {
  const pending = readCuratedLibrarySyncPendingDeletedNodeIds()
  const next = pending.filter((id) => cloudNodeIds.has(id) || Boolean(localNodeIds?.has(id)))
  writeCuratedLibrarySyncPendingDeletedNodeIds(next)
}

// 先完整检查，再逐项清理。rmdir 遇到扫描后新加入的文件会停止。
const collectShellEntries = async (
  dir: string,
  audioExts: Set<string>,
  pendingIds: Set<string>,
  files: string[],
  directories: string[]
): Promise<boolean> => {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!(await collectShellEntries(fullPath, audioExts, pendingIds, files, directories)))
        return false
    } else if (entry.isFile() && !audioExts.has(path.extname(entry.name).toLowerCase())) {
      if (entry.name === NODE_UUID_MARKER_FILE) {
        const marker = await readUuidMarker(dir)
        if (!marker || !pendingIds.has(marker)) return false
        const registeredPath = getNodeAbsPath(marker)
        if (registeredPath && !sameAbsPath(registeredPath, dir)) return false
      }
      files.push(fullPath)
    } else {
      return false
    }
  }
  directories.push(dir)
  return true
}

export const removeLocalPendingCuratedNodeShell = async (
  uuid: string,
  curatedRoot: string
): Promise<void> => {
  const abs = getNodeAbsPath(uuid)
  if (!abs || sameAbsPath(abs, curatedRoot) || !isPathInside(abs, curatedRoot)) return
  if (!(await fs.stat(curatedRoot)).isDirectory()) return
  let current = curatedRoot
  for (const segment of path.relative(curatedRoot, abs).split(path.sep)) {
    current = path.join(current, segment)
    const info = await fs.lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (!info) {
      removeLibraryNode(uuid)
      return
    }
    if (!info.isDirectory()) return
  }

  const pendingIds = listPendingDeletedCuratedNodeIds()
  pendingIds.add(uuid)
  const files: string[] = []
  const directories: string[] = []
  const audioExts = new Set(libraryAudioFileExtensions(store.settingConfig.audioExt))
  if (!(await collectShellEntries(abs, audioExts, pendingIds, files, directories))) return
  for (const file of files) await fs.unlink(file)
  for (const dir of directories) await fs.rmdir(dir)
  removeLibraryNode(uuid)
}

export const purgePendingDeletedCuratedNodeShells = async (): Promise<void> => {
  const root = getCuratedLibraryAbsRoot()
  if (!root) return
  const pending = [...listPendingDeletedCuratedNodeIds()]
  if (pending.length === 0) return
  for (const uuid of pending) {
    await removeLocalPendingCuratedNodeShell(uuid, root)
  }
}
