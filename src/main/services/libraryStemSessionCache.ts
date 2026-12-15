import fs from 'node:fs'
import path from 'node:path'
import { log } from '../log'
import { resetMixtapeStemSessionState } from '../mixtapeStemDb'
import { getLibraryStemCacheRootAbs } from './libraryStemAssetStorage'

const STALE_STEM_CACHE_SUFFIX = '.stale-'

const cleanupStaleCacheDirInBackground = (targetDir: string) => {
  void fs.promises.rm(targetDir, { recursive: true, force: true }).catch((error) => {
    log.error('[library-stem] clear session cache on startup failed', {
      cacheRoot: targetDir,
      error
    })
  })
}

export async function clearLibraryStemSessionCacheOnStartup(): Promise<void> {
  resetMixtapeStemSessionState()

  const cacheRoot = getLibraryStemCacheRootAbs()
  if (!cacheRoot) return

  // 清理上一次未删完的临时旧目录（后台异步，不阻塞冷启动建窗）
  const parentDir = path.dirname(cacheRoot)
  const baseName = path.basename(cacheRoot)
  void fs.promises
    .readdir(parentDir)
    .then((entries) => {
      const stalePrefix = `${baseName}${STALE_STEM_CACHE_SUFFIX}`
      for (const entry of entries) {
        if (entry.startsWith(stalePrefix)) {
          cleanupStaleCacheDirInBackground(path.join(parentDir, entry))
        }
      }
    })
    .catch(() => {})

  // 原子重命名当前会话缓存目录，使新会话立即可用，再在后台递归删除旧文件
  const staleDir = `${cacheRoot}${STALE_STEM_CACHE_SUFFIX}${Date.now()}`
  try {
    await fs.promises.rename(cacheRoot, staleDir)
    cleanupStaleCacheDirInBackground(staleDir)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code
    if (code === 'ENOENT') return
    cleanupStaleCacheDirInBackground(cacheRoot)
  }
}
