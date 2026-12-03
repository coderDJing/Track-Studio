import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { addAbortSignal, Readable } from 'node:stream'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'

export type ResumableDownloadProgress = {
  percent: number
  bytesPerSecond: number
  transferredBytes: number
  totalBytes: number
}

export type ResumableDownloadFetchInit = {
  headers?: Record<string, string>
  signal?: AbortSignal
}

export type ResumableDownloadResponse = {
  ok: boolean
  status: number
  headers: {
    get: (name: string) => string | null
  }
  body: ReadableStream<Uint8Array> | NodeJS.ReadableStream | Readable | null
}

export type ResumableDownloadFetch = (
  url: string,
  init?: ResumableDownloadFetchInit
) => Promise<ResumableDownloadResponse>

export type ResumableDownloadParams = {
  url: string
  destinationPath: string
  expectedSize?: number
  sha512?: string | null
  sha256?: string | null
  headers?: Record<string, string>
  signal?: AbortSignal
  idleTimeoutMs?: number
  maxAttempts?: number
  retryDelayMs?: number
  onProgress?: (payload: ResumableDownloadProgress) => void
}

const DEFAULT_IDLE_TIMEOUT_MS = 120 * 1000
const DEFAULT_MAX_ATTEMPTS = 4
const DEFAULT_RETRY_DELAY_MS = 1000

export class ResumableDownloadAbortError extends Error {
  constructor(message = '下载已取消') {
    super(message)
    this.name = 'AbortError'
  }
}

export class ResumableDownloadChecksumError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ResumableDownloadChecksumError'
  }
}

export class ResumableDownloadHttpError extends Error {
  readonly statusCode: number

  constructor(statusCode: number, message: string) {
    super(message)
    this.name = 'ResumableDownloadHttpError'
    this.statusCode = statusCode
  }
}

export const createResumableDownloadCacheKey = (input: {
  url: string
  sha512?: string | null
  sha256?: string | null
}): string => {
  const identity = input.sha512?.trim() || input.sha256?.trim() || input.url.trim()
  return createHash('sha256')
    .update(identity || 'unknown')
    .digest('hex')
}

export const resolveSha512Encoding = (sha512: string): 'hex' | 'base64' =>
  sha512.length === 128 && !sha512.includes('+') && !sha512.includes('Z') && !sha512.includes('=')
    ? 'hex'
    : 'base64'

export const shouldRetryResumableDownload = (error: unknown): boolean => {
  if (error instanceof ResumableDownloadAbortError) return false
  if (error instanceof ResumableDownloadChecksumError) return false
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    ['EACCES', 'EPERM', 'ENOSPC', 'EDQUOT', 'EROFS', 'EISDIR', 'ENOTDIR', 'EINVAL'].includes(
      String(error.code)
    )
  ) {
    return false
  }
  if (error instanceof ResumableDownloadHttpError) {
    if ([401, 404, 410, 451].includes(error.statusCode)) return false
    if (error.statusCode >= 400 && error.statusCode < 500) {
      return error.statusCode === 403 || error.statusCode === 408 || error.statusCode === 429
    }
  }
  return true
}

const createRangeHeader = (start: number) => `bytes=${start}-`

const isGoneHttpStatus = (status: number) => status === 404 || status === 410

const withAbort = async <T>(task: Promise<T>, signal?: AbortSignal): Promise<T> => {
  if (!signal) return task
  let onAbort: (() => void) | undefined
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason ?? new ResumableDownloadAbortError())
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([task, aborted])
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort)
  }
}

const delay = async (ms: number, signal?: AbortSignal) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await withAbort(
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms)
        timer.unref?.()
      }),
      signal
    )
  } finally {
    clearTimeout(timer)
  }
}

const getFileSize = async (targetPath: string) => {
  try {
    const stat = await fs.lstat(targetPath)
    if (!stat.isFile()) {
      throw Object.assign(new Error('Download destination is not a regular file'), {
        code: 'EINVAL'
      })
    }
    return stat.size
  } catch (error) {
    if (typeof error === 'object' && error && 'code' in error && error.code === 'ENOENT') return 0
    throw error
  }
}

const cancelResponseBody = (response: ResumableDownloadResponse) => {
  if (response.body instanceof Readable) {
    response.body.destroy()
    return
  }
  const body = response.body as { cancel?: () => Promise<void> } | null
  try {
    void body?.cancel?.().catch(() => {})
  } catch {}
}

const parseLength = (value: string | null): number | undefined => {
  if (!value || !/^\d+$/.test(value.trim())) return undefined
  const length = Number(value)
  return Number.isSafeInteger(length) ? length : undefined
}

const parsePartialRange = (value: string | null) => {
  const match = value?.trim().match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i)
  if (!match) return null
  const start = parseLength(match[1])
  const end = parseLength(match[2])
  const total = match[3] === '*' ? 0 : parseLength(match[3])
  if (start === undefined || end === undefined || total === undefined || end < start) return null
  if (match[3] !== '*' && end >= total) return null
  return { start, end, total }
}

const resolveHashEncoding = (params: Pick<ResumableDownloadParams, 'sha512' | 'sha256'>) => {
  const sha512 = String(params.sha512 || '').trim()
  if (sha512) {
    return {
      algorithm: 'sha512' as const,
      encoding: resolveSha512Encoding(sha512),
      expected: sha512
    }
  }
  const sha256 = String(params.sha256 || '').trim()
  if (sha256) {
    return {
      algorithm: 'sha256' as const,
      encoding: 'hex' as const,
      expected: sha256.toLowerCase()
    }
  }
  return null
}

const hashFile = async (
  filePath: string,
  algorithm: 'sha512' | 'sha256',
  encoding: 'hex' | 'base64',
  signal?: AbortSignal
) => {
  const hash = createHash(algorithm)
  const reader = createReadStream(filePath, { signal })
  for await (const chunk of reader) {
    hash.update(chunk)
  }
  const digest = hash.digest(encoding)
  return encoding === 'hex' ? digest.toLowerCase() : digest
}

const matchesChecksum = async (
  filePath: string,
  params: Pick<ResumableDownloadParams, 'sha512' | 'sha256'>
) => {
  const spec = resolveHashEncoding(params)
  if (!spec) return true
  const actual = await hashFile(filePath, spec.algorithm, spec.encoding)
  if (spec.encoding === 'hex') {
    return actual === spec.expected.toLowerCase()
  }
  return actual === spec.expected
}

const emitProgress = (
  onProgress: ResumableDownloadParams['onProgress'],
  transferredBytes: number,
  totalBytes: number,
  startedAt: number,
  sessionBytes: number,
  verified = true
) => {
  const percent =
    totalBytes > 0
      ? Math.max(0, Math.min(verified ? 100 : 99, (transferredBytes / totalBytes) * 100))
      : 0
  const elapsedSeconds = Math.max(0.001, (Date.now() - startedAt) / 1000)
  onProgress?.({
    percent,
    bytesPerSecond: sessionBytes / elapsedSeconds,
    transferredBytes,
    totalBytes
  })
}

const createIdleController = (idleTimeoutMs: number, externalSignal?: AbortSignal) => {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined

  const abort = (reason?: unknown) => {
    if (!controller.signal.aborted) {
      controller.abort(reason)
    }
  }

  const refresh = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      abort(new ResumableDownloadHttpError(408, '下载空闲超时'))
    }, idleTimeoutMs)
    timer.unref?.()
  }

  const clear = () => {
    if (timer) clearTimeout(timer)
    timer = undefined
  }
  const onAbort = () => abort(new ResumableDownloadAbortError())
  if (externalSignal?.aborted) onAbort()
  else externalSignal?.addEventListener('abort', onAbort, { once: true })
  refresh()
  return {
    signal: controller.signal,
    refresh,
    clear,
    dispose: () => {
      clear()
      externalSignal?.removeEventListener('abort', onAbort)
    }
  }
}

const throwIfAborted = (signal?: AbortSignal) => {
  if (!signal?.aborted) return
  throw new ResumableDownloadAbortError()
}

const normalizeHeaders = (headers?: Record<string, string>): Record<string, string> => {
  if (!headers) return {}
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) {
    if (!key || value == null) continue
    if (['range', 'if-range', 'accept-encoding'].includes(key.toLowerCase())) continue
    result[key] = value
  }
  return result
}

type DownloadSession = {
  fetch: ResumableDownloadFetch
  url: string
  destinationPath: string
  sha512?: string | null
  sha256?: string | null
  headers: Record<string, string>
  signal?: AbortSignal
  idleTimeoutMs: number
  onProgress?: (payload: ResumableDownloadProgress) => void
  expectedSize: number
  knownTotal: number
  validator: string
}

const verifyCompletedFile = async (session: DownloadSession, totalBytes: number) => {
  const size = await getFileSize(session.destinationPath)
  throwIfAborted(session.signal)
  if (totalBytes > 0 && size !== totalBytes) {
    throw new Error(`download size mismatch: expected=${totalBytes} actual=${size}`)
  }
  const spec = resolveHashEncoding(session)
  if (!spec) return
  const actual = await hashFile(
    session.destinationPath,
    spec.algorithm,
    spec.encoding,
    session.signal
  )
  throwIfAborted(session.signal)
  const expected = spec.encoding === 'hex' ? spec.expected.toLowerCase() : spec.expected
  if (actual !== expected) {
    await fs.rm(session.destinationPath, { force: true })
    throw new ResumableDownloadChecksumError(
      `download ${spec.algorithm} mismatch: expected=${spec.expected} actual=${actual}`
    )
  }
}

export const downloadedFileMatchesChecksum = async (
  filePath: string,
  checksum: Pick<ResumableDownloadParams, 'sha512' | 'sha256'>
) => matchesChecksum(filePath, checksum)

class RestartDownload extends Error {}

const resetPartial = async (session: DownloadSession) => {
  await fs.rm(session.destinationPath, { force: true })
  session.validator = ''
  session.knownTotal = session.expectedSize
}

const canResume = (session: DownloadSession) =>
  !!(resolveHashEncoding(session) || session.validator)

const hasExpectedLength = (session: DownloadSession, length: number) =>
  session.expectedSize === 0 || length === 0 || session.expectedSize === length

const completeCachedFile = async (
  session: DownloadSession,
  size: number,
  unsatisfiedRange?: string | null
) => {
  const range = unsatisfiedRange?.trim().match(/^bytes\s+\*\/(\d+)$/i)
  const confirmedSize = range ? parseLength(range[1]) : undefined
  if (
    size === 0 ||
    !hasExpectedLength(session, size) ||
    (confirmedSize !== undefined && confirmedSize !== size) ||
    (!resolveHashEncoding(session) &&
      (!session.validator ||
        confirmedSize !== size ||
        (session.knownTotal > 0 && session.knownTotal !== size)))
  ) {
    return false
  }
  try {
    await verifyCompletedFile(session, size)
    return true
  } catch (error) {
    if (error instanceof ResumableDownloadChecksumError) return false
    throw error
  }
}

type DownloadSegment = {
  offset: number
  length: number | undefined
  total: number
}

const resolveSegment = (
  session: DownloadSession,
  response: ResumableDownloadResponse,
  offset: number
): DownloadSegment => {
  const encoding = response.headers.get('content-encoding')
  if (encoding && encoding.trim().toLowerCase() !== 'identity') {
    throw new Error('Download server returned a non-identity content encoding')
  }
  const contentLength = response.headers.get('content-length')
  const length = parseLength(contentLength)
  if (contentLength !== null && length === undefined) {
    throw new Error('Invalid download Content-Length')
  }
  if (response.status === 200) {
    if (length !== undefined && session.expectedSize > 0 && length !== session.expectedSize) {
      throw new Error('Download Content-Length does not match the expected size')
    }
    const validator = response.headers.get('etag')?.trim() || ''
    session.validator = validator.startsWith('"') && validator.endsWith('"') ? validator : ''
    return {
      offset: 0,
      length,
      total: session.expectedSize || length || 0
    }
  }

  const range = parsePartialRange(response.headers.get('content-range'))
  const total = range?.total || session.expectedSize
  if (
    !range ||
    range.start !== offset ||
    range.end >= total ||
    !hasExpectedLength(session, total) ||
    (session.knownTotal !== 0 && session.knownTotal !== total) ||
    (length !== undefined && length !== range.end - range.start + 1)
  ) {
    throw new RestartDownload('Download server returned an inconsistent Content-Range')
  }
  const validator = response.headers.get('etag')?.trim()
  if (validator && session.validator && validator !== session.validator) {
    throw new RestartDownload('Download resource changed during resume')
  }
  return { offset, length: range.end - range.start + 1, total }
}

const writeSegment = async (
  session: DownloadSession,
  body: NonNullable<ResumableDownloadResponse['body']>,
  segment: DownloadSegment,
  idle: ReturnType<typeof createIdleController>
) => {
  const writer = await fs.open(session.destinationPath, segment.offset > 0 ? 'a' : 'w')
  let received = 0
  const startTime = Date.now()
  try {
    const readable = body instanceof Readable ? body : Readable.fromWeb(body as NodeReadableStream)
    addAbortSignal(idle.signal, readable)
    const limit = segment.length ?? (segment.total > 0 ? segment.total : undefined)
    const chunks = readable[Symbol.asyncIterator]()
    for (;;) {
      const { done, value: chunk } = await withAbort(chunks.next(), idle.signal)
      if (done) break
      throwIfAborted(idle.signal)
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      if (buffer.byteLength === 0) continue
      idle.refresh()
      if (limit !== undefined && received + buffer.byteLength > limit) {
        throw new RestartDownload('Download body exceeds the declared byte range')
      }
      let offset = 0
      while (offset < buffer.byteLength) {
        const { bytesWritten } = await writer.write(buffer, offset, buffer.byteLength - offset)
        if (bytesWritten === 0) throw new Error('Download file write made no progress')
        offset += bytesWritten
      }
      received += buffer.byteLength
      emitProgress(
        session.onProgress,
        segment.offset + received,
        segment.total,
        startTime,
        received,
        false
      )
    }
    idle.clear()

    if (limit !== undefined && received !== limit) {
      throw new Error(`Incomplete download body: expected=${limit} actual=${received}`)
    }
    return received
  } finally {
    await writer.close()
  }
}

const requestSegment = async (session: DownloadSession, offset: number) => {
  const idle = createIdleController(session.idleTimeoutMs, session.signal)
  let response: ResumableDownloadResponse | undefined
  try {
    const headers = { ...session.headers, 'Accept-Encoding': 'identity' }
    const requestHeaders =
      offset > 0
        ? {
            ...headers,
            Range: createRangeHeader(offset),
            ...(session.validator ? { 'If-Range': session.validator } : {})
          }
        : headers
    const request = session
      .fetch(session.url, { headers: requestHeaders, signal: idle.signal })
      .then((result) => {
        if (idle.signal.aborted) {
          cancelResponseBody(result)
          throw idle.signal.reason
        }
        return result
      })
    response = await withAbort(request, idle.signal)

    if (offset > 0 && response.status === 416) {
      idle.clear()
      if (await completeCachedFile(session, offset, response.headers.get('content-range'))) {
        emitProgress(session.onProgress, offset, offset, Date.now(), 0)
        return { size: offset, complete: true }
      }
      throw new RestartDownload('Server rejected a partial file that could not be verified')
    }

    if (!response.ok || !response.body || (response.status !== 200 && response.status !== 206)) {
      if (isGoneHttpStatus(response.status)) await resetPartial(session)
      throw new ResumableDownloadHttpError(
        response.status,
        `download failed: HTTP ${response.status}`
      )
    }

    const segment = resolveSegment(session, response, offset)
    session.knownTotal = segment.total
    emitProgress(session.onProgress, segment.offset, segment.total, Date.now(), 0, false)
    const received = await writeSegment(session, response.body, segment, idle)
    return { size: segment.offset + received, complete: false, fromStart: segment.offset === 0 }
  } catch (error) {
    if (session.signal?.aborted) throw new ResumableDownloadAbortError()
    if (idle.signal.aborted) throw idle.signal.reason
    throw error
  } finally {
    idle.dispose()
    if (response) cancelResponseBody(response)
  }
}

const transferOnce = async (session: DownloadSession) => {
  throwIfAborted(session.signal)
  let offset = await getFileSize(session.destinationPath)
  if (
    offset > 0 &&
    (!canResume(session) || (session.knownTotal > 0 && offset > session.knownTotal))
  ) {
    await resetPartial(session)
    offset = 0
  }

  if (offset > 0 && offset === session.knownTotal) {
    if (await completeCachedFile(session, offset)) {
      emitProgress(session.onProgress, offset, offset, Date.now(), 0)
      return
    }
    await resetPartial(session)
    offset = 0
  }
  let resumedExistingFile = offset > 0
  for (;;) {
    throwIfAborted(session.signal)
    const segment = await requestSegment(session, offset)
    if (segment.complete) return
    if (segment.fromStart) resumedExistingFile = false
    offset = segment.size
    if (session.knownTotal > 0 && offset < session.knownTotal) continue

    try {
      await verifyCompletedFile(session, session.knownTotal || offset)
    } catch (error) {
      if (resumedExistingFile && error instanceof ResumableDownloadChecksumError) {
        throw new RestartDownload('Cached portion failed the download checksum')
      }
      throw error
    }
    throwIfAborted(session.signal)
    emitProgress(session.onProgress, offset, session.knownTotal || offset, Date.now(), 0)
    return
  }
}

const downloadWithRetries = async (
  session: DownloadSession,
  maxAttempts: number,
  retryDelayMs: number
) => {
  let restarted = false
  for (let attempt = 1; ; attempt += 1) {
    try {
      await transferOnce(session)
      return
    } catch (error) {
      throwIfAborted(session.signal)
      if (!restarted && error instanceof RestartDownload) {
        restarted = true
        await resetPartial(session)
        attempt -= 1
        continue
      }
      if (attempt >= maxAttempts || !shouldRetryResumableDownload(error)) throw error
      if (retryDelayMs > 0) {
        await delay(retryDelayMs * attempt, session.signal).catch((delayError: unknown) => {
          throwIfAborted(session.signal)
          throw delayError
        })
      }
    }
  }
}

const activePaths = new Map<string, Promise<void>>()

export const withExclusiveDownloadPath = async <T>(
  filePath: string,
  signal: AbortSignal | undefined,
  run: () => Promise<T>
): Promise<T> => {
  const absolutePath = path.resolve(filePath)
  const directory = await fs.realpath(path.dirname(absolutePath))
  const resolvedPath = path.join(directory, path.basename(absolutePath))
  const key =
    process.platform === 'win32' || process.platform === 'darwin'
      ? resolvedPath.toLowerCase()
      : resolvedPath
  let pending = activePaths.get(key)
  while (pending) {
    try {
      await withAbort(pending, signal)
    } catch (error) {
      throwIfAborted(signal)
      throw error
    }
    pending = activePaths.get(key)
  }
  throwIfAborted(signal)
  let release!: () => void
  activePaths.set(
    key,
    new Promise<void>((resolve) => {
      release = resolve
    })
  )
  try {
    return await run()
  } finally {
    activePaths.delete(key)
    release()
  }
}

export const downloadResumableFile = async (
  params: ResumableDownloadParams,
  deps: { fetch: ResumableDownloadFetch }
): Promise<void> => {
  const expectedSize = parseLength(String(params.expectedSize ?? '')) ?? 0
  const session: DownloadSession = {
    fetch: deps.fetch,
    url: params.url,
    destinationPath: params.destinationPath,
    sha512: params.sha512,
    sha256: params.sha256,
    headers: normalizeHeaders(params.headers),
    signal: params.signal,
    idleTimeoutMs: Math.max(1, params.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS),
    onProgress: params.onProgress,
    expectedSize,
    knownTotal: expectedSize,
    validator: ''
  }

  await fs.mkdir(path.dirname(params.destinationPath), { recursive: true })
  await withExclusiveDownloadPath(params.destinationPath, params.signal, () =>
    downloadWithRetries(
      session,
      Math.max(1, params.maxAttempts ?? DEFAULT_MAX_ATTEMPTS),
      Math.max(0, params.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS)
    )
  )
}
