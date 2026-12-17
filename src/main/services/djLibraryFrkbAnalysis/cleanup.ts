import path from 'node:path'
import * as LibraryCacheDb from '../../libraryCacheDb'
import { log } from '../../log'
import type { DjFrkbAnalysisSource } from '../../../shared/djFrkbAnalysis'
import { resolveDjFrkbSource } from './source'

const VERIFY_INTERVAL_MS = 10 * 60 * 1000
const lastVerifiedAt = new Map<string, number>()
const verifying = new Map<string, Promise<number>>()

const rootKey = (rootPath: string) => {
  const resolved = path.resolve(rootPath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** U 盘曲库树加载成功或 FRKB 从 U 盘删歌/删歌单后调用；每盘 10 分钟内至多巡检一次（force 除外）。 */
export function scheduleDjFrkbSourceVerify(source: DjFrkbAnalysisSource, force = false) {
  void (async () => {
    const resolved = await resolveDjFrkbSource(source)
    if (!resolved) return
    const key = rootKey(resolved.rootPath)
    const last = lastVerifiedAt.get(key) || 0
    if (!force && Date.now() - last < VERIFY_INTERVAL_MS) return
    if (verifying.has(key)) return
    lastVerifiedAt.set(key, Date.now())
    const task = (async () => {
      const { removed, removedFilePaths } = await LibraryCacheDb.verifyUsbResidentRoot(
        resolved.rootPath
      )
      if (removedFilePaths.length) {
        LibraryCacheDb.unregisterExternalAnalysisContexts(removedFilePaths)
      }
      return removed
    })()
    verifying.set(key, task)
    try {
      await task
    } finally {
      verifying.delete(key)
    }
  })().catch((error) => log.error('[dj-frkb-analysis] usb verify failed', error))
}

export async function summarizeDjFrkbSource(source: DjFrkbAnalysisSource) {
  const resolved = await resolveDjFrkbSource(source)
  if (!resolved) return { count: 0, bytes: 0 }
  return LibraryCacheDb.summarizeUsbResidentRoot(resolved.rootPath)
}

export async function clearDjFrkbSource(source: DjFrkbAnalysisSource) {
  const resolved = await resolveDjFrkbSource(source, { requireWritableDir: true })
  if (!resolved) {
    return { ok: false, removed: 0, removedFilePaths: [] as string[], error: 'usb-unavailable' }
  }
  const cleared = await LibraryCacheDb.clearUsbResidentRoot(resolved.rootPath)
  if (cleared.ok && cleared.removedFilePaths.length) {
    LibraryCacheDb.unregisterExternalAnalysisContexts(cleared.removedFilePaths)
  }
  return cleared
}
