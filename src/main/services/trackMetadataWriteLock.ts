import path from 'node:path'
import { mainFilePathKey } from '../filePathComparison'

const pending = new Set<string>()

export async function withTrackMetadataWriteLock<T>(filePath: string, write: () => Promise<T>) {
  const key = mainFilePathKey(path.resolve(filePath))
  if (pending.has(key)) throw new Error('METADATA_WRITE_BUSY')
  pending.add(key)
  try {
    return await write()
  } finally {
    pending.delete(key)
  }
}
