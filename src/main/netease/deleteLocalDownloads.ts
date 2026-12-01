import type { NeteaseDeleteLocalResult } from '../../shared/netease'
import {
  normalizeSetFilePathKey,
  protectSetReferencedFilesForDeletion
} from '../ipc/setListHandlers'
import { log } from '../log'
import { clearTrackCache } from '../services/cacheMaintenance'
import { deleteLocalFile, getLocalFilePath } from './library'

export async function deleteLocalDownloads(songIds: string[]): Promise<NeteaseDeleteLocalResult> {
  const targets = [...new Set(songIds)].map((songId) => ({
    songId,
    filePath: getLocalFilePath(songId)
  }))
  const paths = targets.flatMap(({ filePath }) => (filePath ? [filePath] : []))
  const blockedPaths = new Set<string>()
  if (paths.length > 0) {
    try {
      const { protectedFiles } = await protectSetReferencedFilesForDeletion(paths)
      for (const file of protectedFiles) {
        if (!file.success) blockedPaths.add(normalizeSetFilePathKey(file.filePath))
      }
    } catch (error) {
      log.error('[netease] SET 引用保护失败，已跳过相关下载', error)
      for (const filePath of paths) blockedPaths.add(normalizeSetFilePathKey(filePath))
    }
  }

  let removed = 0
  let setProtectionFailed = 0
  const removedPaths = new Set<string>()
  for (const { songId, filePath } of targets) {
    if (filePath && blockedPaths.has(normalizeSetFilePathKey(filePath))) {
      setProtectionFailed++
      continue
    }
    const result = await deleteLocalFile(songId, filePath)
    if (result.removed) {
      removed++
      if (filePath) removedPaths.add(filePath)
    }
  }
  for (const filePath of removedPaths) await clearTrackCache(filePath)
  return { removed, requested: targets.length, setProtectionFailed }
}
