import { open } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { CURATED_LIBRARY_SYNC_BLOB_CHUNK_SIZE } from '../../shared/curatedLibrarySync'
import {
  beginBlobUpload,
  CuratedBlobOffsetMismatchError,
  uploadBlobChunk,
  type BlobRequestContext
} from './apiClient'

const CHUNK_RETRIES = 3

const isTransientUploadError = (error: unknown): boolean => {
  if (error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError'))
    return true
  if (!error || typeof error !== 'object' || !('httpStatus' in error)) return false
  const status = error.httpStatus
  return (
    typeof status === 'number' &&
    (status === 408 || status === 429 || (status >= 500 && status !== 501))
  )
}

export const uploadBlobWithResume = async (
  params: Omit<BlobRequestContext, 'assertContext'> & {
    sha256: string
    filePath: string
    size: number
    onSuspendWait?: () => Promise<void>
    throwIfCancelled?: () => void
  }
): Promise<void> => {
  const request = {
    scope: params.scope,
    sha256: params.sha256,
    size: params.size,
    signal: params.signal,
    userKey: params.userKey,
    assertContext: params.throwIfCancelled
  }
  const checkContext = () => {
    params.signal?.throwIfAborted()
    params.throwIfCancelled?.()
  }
  checkContext()
  const begin = await beginBlobUpload(request)
  checkContext()
  if (!begin.needed) return
  if (begin.uploadedBytes === params.size) throw new Error('CURATED_SYNC_BLOB_NOT_READY')
  const chunkSize = Math.min(CURATED_LIBRARY_SYNC_BLOB_CHUNK_SIZE, begin.chunkSize)
  let offset = begin.uploadedBytes
  let highestOffset = offset
  let offsetCorrections = 0
  const handle = await open(params.filePath, 'r')
  try {
    while (offset < params.size) {
      checkContext()
      await params.onSuspendWait?.()
      checkContext()
      const length = Math.min(chunkSize, params.size - offset)
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, offset)
      if (bytesRead !== length) {
        throw new Error('CURATED_SYNC_BLOB_READ_SHORT')
      }
      let attempt = 0
      while (true) {
        checkContext()
        try {
          const result = await uploadBlobChunk({
            ...request,
            offset,
            chunk: buffer
          })
          checkContext()
          offset = result.uploadedBytes
          if (offset > highestOffset) {
            highestOffset = offset
            offsetCorrections = 0
          }
          if (result.ready) return
          break
        } catch (error) {
          checkContext()
          if (error instanceof CuratedBlobOffsetMismatchError) {
            offsetCorrections += 1
            if (offsetCorrections > CHUNK_RETRIES) throw error
            offset = error.uploadedBytes
            break
          }
          attempt += 1
          if (!isTransientUploadError(error) || attempt >= CHUNK_RETRIES) throw error
          await delay(1000 * attempt, undefined, { signal: params.signal })
          await params.onSuspendWait?.()
        }
      }
    }
  } finally {
    await handle.close()
  }
  checkContext()
  const completion = await beginBlobUpload(request)
  checkContext()
  if (completion.needed) throw new Error('CURATED_SYNC_BLOB_NOT_READY')
}
