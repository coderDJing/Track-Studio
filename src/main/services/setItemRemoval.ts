import store from '../store'
import { log } from '../log'
import { runLibraryCacheIoTask } from './libraryCacheIoWorker'
import { waitForPlaybackForegroundIdle } from './playbackForegroundActivity'
import {
  deferLibraryMaintenanceAfterMergeLockReleased,
  tryBeginLibraryMaintenanceMutation
} from './libraryMerge/mutationGate'

const cleanupTask = 'setList:cleanup-custody'
type Recycle = (
  files: string[],
  root: string,
  protects: (file: string) => Promise<boolean>
) => Promise<void>
const queued = new Map<string, Set<string>>()

// 连续移除只核对一次全库引用。等待播放让路时不占用合并锁或文件 I/O 槽位。
async function drainCleanup(root: string, recycle: Recycle) {
  const pending = queued.get(root)
  if (!pending) return
  while (pending.size) {
    await waitForPlaybackForegroundIdle(cleanupTask)
    if (store.databaseDir !== root) {
      queued.delete(root)
      return
    }
    const release = tryBeginLibraryMaintenanceMutation()
    if (!release) {
      deferLibraryMaintenanceAfterMergeLockReleased(cleanupTask, () => drainCleanup(root, recycle))
      return
    }
    const files = [...pending]
    pending.clear()
    try {
      const orphaned = await runLibraryCacheIoTask(root, 'find-orphaned-set-files', files)
      if (orphaned.length && store.databaseDir === root) {
        // 前面的文件可能搬了很久。逐个回收前再次确认没有被加入其他 SET。
        await recycle(orphaned, root, (file) =>
          runLibraryCacheIoTask(root, 'has-set-reference', file)
        )
      }
    } catch (error) {
      // 删除触发器已标记冷启动重查。引用核对失败时保留文件。
      log.error('[setList] background custody cleanup failed', error)
    } finally {
      release()
    }
  }
  queued.delete(root)
}

export async function removeSetItemsInBackground(
  ids: string[],
  isCustodyFile: (file: string) => boolean,
  recycle: Recycle
): Promise<number> {
  const root = store.databaseDir
  if (!root || !Array.isArray(ids) || !ids.length) return 0
  const release = tryBeginLibraryMaintenanceMutation()
  if (!release) return 0
  try {
    const removed = await runLibraryCacheIoTask(root, 'remove-set-items', ids)
    if (store.databaseDir !== root) return 0
    const files = removed.filter(isCustodyFile)
    if (files.length) {
      const pending = queued.get(root)
      if (pending) {
        for (const file of files) pending.add(file)
      } else {
        queued.set(root, new Set(files))
        void drainCleanup(root, recycle)
      }
    }
    return removed.length
  } finally {
    release()
  }
}
