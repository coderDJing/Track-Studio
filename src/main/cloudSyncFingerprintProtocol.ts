const FINGERPRINT_PATTERN = /^[a-f0-9]{64}$/i

export type CloudRecord = Record<string, unknown>

export const isCloudRecord = (value: unknown): value is CloudRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value)

export const isFingerprintHash = (value: unknown): value is string =>
  typeof value === 'string' && FINGERPRINT_PATTERN.test(value)

export function readCloudCount(value: unknown): number | undefined {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return
  const number = Number(value)
  if (Number.isSafeInteger(number) && number >= 0) return number
}

export function getCloudErrorCode(payload: unknown): string {
  if (!isCloudRecord(payload)) return ''
  const nested = isCloudRecord(payload.error) ? payload.error : payload
  return String(nested.code || nested.error || '').toUpperCase()
}

export class FingerprintSyncError extends Error {
  constructor(
    readonly messageKey: string,
    readonly payload?: unknown
  ) {
    super(messageKey)
  }
}

const invalidResponse = () => new FingerprintSyncError('cloudSync.errors.invalidSyncResponse')

export function readFingerprintBatch(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every(isFingerprintHash)) throw invalidResponse()
  return value.map((hash) => hash.toLowerCase())
}

type RequestDiff = (
  endpoint: 'analyze-diff' | 'pull-diff-page',
  payload: CloudRecord
) => Promise<CloudRecord>

export async function pullFingerprintDiff(
  clientFingerprints: string[],
  request: RequestDiff,
  report: (pulledPages: number, totalPages: number) => void
): Promise<string[]> {
  const clientSet = new Set(clientFingerprints)
  for (let attempt = 0; ; attempt++) {
    const analysis = await request('analyze-diff', { clientFingerprints })
    const stats = isCloudRecord(analysis.diffStats) ? analysis.diffStats : null
    const count = readCloudCount(stats?.clientMissingCount)
    const pageSize = stats?.pageSize === undefined ? 1000 : readCloudCount(stats.pageSize)
    if (count === undefined || !pageSize) throw invalidResponse()
    if (count === 0) return []
    const diffSessionId = analysis.diffSessionId
    if (typeof diffSessionId !== 'string' || !diffSessionId) throw invalidResponse()

    const totalPages = Math.ceil(count / pageSize)
    const missing = new Set<string>()
    try {
      for (let pageIndex = 0; pageIndex < totalPages; pageIndex++) {
        const page = await request('pull-diff-page', { diffSessionId, pageIndex })
        const batch = readFingerprintBatch(page.missingFingerprints)
        const expected = Math.min(pageSize, count - missing.size)
        if (batch.length !== expected) throw invalidResponse()
        for (const item of batch) {
          if (clientSet.has(item) || missing.has(item)) throw invalidResponse()
          missing.add(item)
        }
        report(pageIndex + 1, totalPages)
      }
      return [...missing]
    } catch (error) {
      if (
        attempt === 0 &&
        error instanceof FingerprintSyncError &&
        getCloudErrorCode(error.payload) === 'DIFF_SESSION_NOT_FOUND'
      ) {
        report(0, 0)
        continue
      }
      throw error
    }
  }
}
