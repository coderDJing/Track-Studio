import path from 'node:path'
import { mainFilePathKey } from '../../filePathComparison'

const pendingWrites = new Map<string, Promise<unknown>>()

export async function queueExternalLibraryWrite<T>(sourcePath: string, write: () => Promise<T>) {
  const key = mainFilePathKey(path.resolve(sourcePath))
  const previous = pendingWrites.get(key) ?? Promise.resolve()
  const next = previous.then(write, write)
  pendingWrites.set(key, next)
  try {
    return await next
  } finally {
    if (pendingWrites.get(key) === next) pendingWrites.delete(key)
  }
}
