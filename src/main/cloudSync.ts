import { isSetLibrarySyncEnabled } from './setLibrarySync/state'
import { ipcMain } from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import { is } from '@electron-toolkit/utils'
import store from './store'
import { getCollectionHashForSync, unionFingerprintListWithStats } from './fingerprintStore'
import { log } from './log'
import mainWindow from './window/mainWindow'
import { persistSettingConfig } from './settingsPersistence'
import { fetchWithSystemProxy } from './fetchWithSystemProxy'
import {
  getCuratedArtistSyncErrorPayload,
  isCuratedArtistSyncUnsupportedServer,
  syncCuratedArtistCloudSnapshot
} from './curatedArtistCloudSync'
import { resolveBaseUrl } from './serverDiscovery'
import type {
  CloudSyncProgressDetails,
  CloudSyncPhase,
  CloudSyncResult,
  CloudSyncState,
  CloudSyncSummary,
  CloudSyncTrigger
} from '../types/cloudSync'
import { resolveFingerprintMode, type FingerprintMode } from '../shared/fingerprints'
import { resolveDevCloudSyncUserKey } from '../shared/cloudSyncDevUserKey'
import {
  forgetCuratedLibrarySyncJoinState,
  isCuratedLibrarySyncEnabled,
  saveLibrarySettingsFromConfig
} from './librarySettingsDb'
import { bindCloudSyncScheduler, restartCloudSyncScheduler } from './cloudSyncScheduler'
import { syncCuratedLibraryLiveSync } from './curatedLibrarySync/liveSync'
import { enqueueCloudWork } from './curatedLibrarySync/queue'
import { clearPendingCuratedLibraryJoinPrompt } from './curatedLibrarySync/joinPrompt'
import { isLibraryMergeMutationLocked } from './services/libraryMerge/mutationGate'
import {
  FingerprintSyncError,
  getCloudErrorCode,
  isCloudRecord as isRecord,
  pullFingerprintDiff,
  readCloudCount,
  readFingerprintBatch,
  type CloudRecord
} from './cloudSyncFingerprintProtocol'

const CLOUD_SYNC = {
  PREFIX: '/frkbapi/v1/fingerprint-sync',
  API_SECRET_KEY: process.env.CLOUD_SYNC_API_SECRET_KEY || ''
}

type FetchInput = Parameters<typeof fetch>[0]
type FetchInit = Parameters<typeof fetch>[1]
type ValidateUserKeyResponse = {
  success?: boolean
  data?: {
    isActive?: boolean
    userKey?: string
  }
  error?: unknown
  limit?: unknown
  status?: number
}

const currentMode = () => resolveFingerprintMode(store.settingConfig?.fingerprintMode)
const currentUserKey = () =>
  resolveDevCloudSyncUserKey(String(store.settingConfig?.cloudSyncUserKey || '').trim(), is.dev)

// 简单的全局节流器：相邻请求至少间隔 650ms，保证每分钟 <= 100 次
const RATE_LIMIT_MIN_INTERVAL_MS = 650
const VALIDATE_USER_KEY_MAX_ATTEMPTS = 2
const VALIDATE_USER_KEY_RETRY_STATUSES = new Set([502, 503, 504])
function createRateLimiter(minIntervalMs: number) {
  let nextAvailableAt = 0
  return async function limitOnce(signal?: AbortSignal) {
    signal?.throwIfAborted()
    const now = Date.now()
    const scheduledAt = Math.max(now, nextAvailableAt)
    const waitMs = Math.max(0, scheduledAt - now)
    nextAvailableAt = scheduledAt + minIntervalMs
    if (waitMs > 0) {
      await delay(waitMs, undefined, { signal })
    }
  }
}
const limitRequestOnce = createRateLimiter(RATE_LIMIT_MIN_INTERVAL_MS)
async function limitedFetch(input: FetchInput, init?: FetchInit) {
  const signal = init?.signal ?? undefined
  await limitRequestOnce(signal)
  const timeout = AbortSignal.timeout(45_000)
  return fetchWithSystemProxy(input, {
    ...init,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  })
}

// 同步启动频控：5 分钟内最多 10 次
const SYNC_WINDOW_MS = 5 * 60 * 1000
const SYNC_MAX_IN_WINDOW = 10
let syncStartTimestamps: number[] = []
type CloudSyncJob = {
  controller: AbortController
  started: boolean
  committing: boolean
  mode: FingerprintMode
  userKey: string
  databaseDir: string
  trigger: CloudSyncTrigger
}
let activeJob: CloudSyncJob | undefined

function isScheduledTrigger(trigger: CloudSyncTrigger): boolean {
  return trigger === 'scheduled'
}

function isActionableScheduledFailure(message: string, error?: unknown): boolean {
  if (
    message === 'cloudSync.errors.keyInvalid' ||
    message === 'cloudSync.errors.keyDisabled' ||
    message === 'cloudSync.errors.limitExceeded' ||
    message === 'cloudSync.errors.limitExceededOnCheck'
  ) {
    return true
  }
  const body = isRecord(error) ? error : null
  const nested = isRecord(body?.error) ? body.error : body
  const code = String(nested?.code || nested?.error || body?.error || '').toUpperCase()
  return (
    code === 'INVALID_USER_KEY' ||
    code === 'USER_KEY_NOT_FOUND' ||
    code === 'USER_KEY_INACTIVE' ||
    code === 'FINGERPRINT_LIMIT_EXCEEDED'
  )
}
// 将后端错误结构标准化为前端 i18n key（避免直接透传中文 message）
function mapBackendErrorToI18nKey(payload: unknown): string {
  const body = isRecord(payload) ? payload : null
  const error = getCloudErrorCode(payload)
  switch (error) {
    case 'INVALID_API_KEY':
      return 'cloudSync.errors.cannotConnect'
    case 'INVALID_USER_KEY':
    case 'USER_KEY_NOT_FOUND':
      return 'cloudSync.errors.keyInvalid'
    case 'USER_KEY_INACTIVE':
      return 'cloudSync.errors.keyDisabled'
    case 'SYNC_IN_PROGRESS':
      return 'cloudSync.errors.syncInProgress'
    case 'DIFF_SESSION_NOT_FOUND':
      return 'cloudSync.errors.sessionNotExist'
    case 'DIFF_SESSION_USER_MISMATCH':
      return 'cloudSync.errors.keyMismatch'
    case 'REQUEST_TOO_LARGE':
      return 'cloudSync.errors.requestTooLarge'
    case 'VALIDATION_ERROR':
      return 'cloudSync.errors.validationFailed'
    case 'CURATED_ARTIST_LOCAL_CHANGED':
      return 'cloudSync.errors.curatedArtistsChanged'
    case 'INVALID_CURATED_ARTIST_SNAPSHOT':
      return 'cloudSync.errors.curatedArtistValidationFailed'
    case 'SYNC_RATE_LIMIT_EXCEEDED':
    case 'RATE_LIMIT_EXCEEDED':
      return 'cloudSync.errors.tooFrequent'
    case 'STRICT_RATE_LIMIT_EXCEEDED':
      return 'cloudSync.errors.sensitiveOperationTooFrequent'
    case 'FINGERPRINT_LIMIT_EXCEEDED':
      return 'cloudSync.errors.limitExceeded'
  }
  const backendMsg = String(body?.message || '')
  if (backendMsg.includes('请求参数验证失败')) return 'cloudSync.errors.validationFailed'
  if (backendMsg.includes('分页拉取差异数据失败')) return 'cloudSync.errors.pullDiffPageFailed'
  if (backendMsg.includes('请求体大小超过限制')) return 'cloudSync.errors.requestTooLarge'
  return 'cloudSync.errors.validationFailed'
}

async function validateUserKeyRequest(
  userKeyRaw: string,
  baseUrl: string,
  signal?: AbortSignal
): Promise<ValidateUserKeyResponse> {
  const userKey = (userKeyRaw || '').trim()
  const requestBody = { userKey }
  for (let attempt = 1; attempt <= VALIDATE_USER_KEY_MAX_ATTEMPTS; attempt += 1) {
    const res = await limitedFetch(`${baseUrl}${CLOUD_SYNC.PREFIX}/validate-user-key`, {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${CLOUD_SYNC.API_SECRET_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(requestBody)
    })
    const responseText = await res.text()
    if (
      attempt < VALIDATE_USER_KEY_MAX_ATTEMPTS &&
      VALIDATE_USER_KEY_RETRY_STATUSES.has(res.status)
    ) {
      continue
    }
    if (!responseText.trim()) {
      return { success: false, error: 'EMPTY_RESPONSE', status: res.status }
    }
    try {
      const parsed: unknown = JSON.parse(responseText)
      if (!isRecord(parsed)) {
        return { success: false, error: 'INVALID_RESPONSE', status: res.status }
      }
      if (!res.ok && parsed.success === true) {
        return { success: false, error: 'INVALID_RESPONSE', status: res.status }
      }
      return parsed as ValidateUserKeyResponse
    } catch {
      return { success: false, error: 'INVALID_JSON_RESPONSE', status: res.status }
    }
  }
  return { success: false, error: 'EMPTY_RESPONSE' }
}

const persistDevUserKeyIfNeeded = (userKey: string) => {
  if (!is.dev) return
  if (String(store.settingConfig?.cloudSyncUserKey || '').trim() === userKey) return
  store.settingConfig.cloudSyncUserKey = userKey
  void persistSettingConfig()
  void saveLibrarySettingsFromConfig()
}

ipcMain.handle('cloudSync/config/get', () => {
  const userKey = currentUserKey()
  persistDevUserKeyIfNeeded(userKey)
  return { userKey, mode: currentMode() }
})

// 重置用户云端数据（不重置使用统计）
ipcMain.handle('cloudSync/resetUserData', (_e, payload: { notes?: string }) => {
  const userKey = currentUserKey()
  if (!userKey) return { success: false, message: 'cloudSync.notConfigured' }
  return enqueueCloudWork(async () => {
    try {
      if (userKey !== currentUserKey()) {
        return { success: false, message: 'cloudSync.errors.syncContextChanged' }
      }
      const baseUrl = await resolveBaseUrl()
      const body: { userKey: string; notes?: string } = { userKey }
      if (typeof payload?.notes === 'string' && payload.notes.trim()) {
        body.notes = payload.notes.trim()
      }
      const res = await limitedFetch(`${baseUrl}${CLOUD_SYNC.PREFIX}/reset`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${CLOUD_SYNC.API_SECRET_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      })
      const json = await res.json()
      if (res.ok && json?.success === true) return { success: true, data: json }
      return { success: false, message: mapBackendErrorToI18nKey(json), error: json }
    } catch (error) {
      log.error('[cloudSync] reset failed', error)
      return { success: false, message: 'cloudSync.errors.cannotConnect' }
    }
  })
})

const immediateConfigSaveResult = (userKey: string) => {
  const currentKey = String(store.settingConfig?.cloudSyncUserKey || '').trim()
  // Library switches persist immediately. Closing settings with the saved key must not
  // wait behind a potentially hours-long audio transfer or restart an existing sync.
  if (currentKey && currentKey === userKey) {
    return { success: true, userKey: currentKey }
  }
  if (isSetLibrarySyncEnabled() && currentKey !== userKey) {
    return { success: false, message: 'cloudSync.setLibrary.cannotChangeUserKey' }
  }
  if (isCuratedLibrarySyncEnabled() && currentKey && currentKey !== userKey) {
    return { success: false, message: 'cloudSync.curatedLibrary.errors.cannotChangeUserKey' }
  }
  return null
}

ipcMain.handle('cloudSync/config/save', (_e, payload: { userKey: string }) => {
  const userKey = (payload?.userKey || '').trim()
  const immediate = immediateConfigSaveResult(userKey)
  if (immediate) return immediate
  return enqueueCloudWork(async () => {
    try {
      // Recheck after waiting: a library switch may have changed while work was queued.
      const queuedResult = immediateConfigSaveResult(userKey)
      if (queuedResult) return queuedResult
      const currentKey = String(store.settingConfig?.cloudSyncUserKey || '').trim()
      const baseUrl = await resolveBaseUrl()
      const json = await validateUserKeyRequest(userKey, baseUrl)
      if (json?.success === true && json?.data?.isActive === true) {
        const validatedKey = json?.data?.userKey || userKey
        const validatedResult = immediateConfigSaveResult(validatedKey)
        if (validatedResult) return validatedResult
        store.settingConfig.cloudSyncUserKey = validatedKey
        await persistSettingConfig()
        await saveLibrarySettingsFromConfig()
        if (currentKey !== validatedKey) {
          forgetCuratedLibrarySyncJoinState()
          clearPendingCuratedLibraryJoinPrompt()
        }
        restartCloudSyncScheduler({ immediate: true })
        syncCuratedLibraryLiveSync()
        return { success: true, userKey: validatedKey }
      }
      const error = String(json?.error || '').toUpperCase()
      if (error === 'INVALID_USER_KEY' || error === 'USER_KEY_NOT_FOUND') {
        return { success: false, message: 'cloudSync.errors.keyInvalid' }
      }
      if (error === 'USER_KEY_INACTIVE' || json?.data?.isActive === false) {
        return { success: false, message: 'cloudSync.errors.keyDisabled' }
      }
      return { success: false, message: 'cloudSync.errors.cannotConnect' }
    } catch (_err) {
      return { success: false, message: 'cloudSync.errors.cannotConnect' }
    }
  })
})

ipcMain.handle('cloudSync/testConnectivity', async (_e, payload: { userKey: string }) => {
  try {
    const baseUrl = await resolveBaseUrl()
    const json = await validateUserKeyRequest(payload?.userKey || '', baseUrl)
    if (json?.success === true && json?.data?.isActive === true) {
      const limitNum = Number(json?.limit)
      return {
        success: true,
        message: 'cloudSync.connectivityOk',
        limit: Number.isFinite(limitNum) ? limitNum : undefined
      }
    }
    const error = String(json?.error || '').toUpperCase()
    if (error === 'INVALID_USER_KEY' || error === 'USER_KEY_NOT_FOUND') {
      return { success: false, message: 'cloudSync.errors.keyInvalid' }
    }
    if (error === 'USER_KEY_INACTIVE' || json?.data?.isActive === false) {
      return { success: false, message: 'cloudSync.errors.keyDisabled' }
    }
    return { success: false, message: 'cloudSync.errors.cannotConnect' }
  } catch (_err) {
    return { success: false, message: 'cloudSync.errors.cannotConnect' }
  }
})

function send(channel: string, payload: unknown) {
  const window = mainWindow.instance
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
    window.webContents.send(channel, payload)
  }
}

function sendSyncError(job: CloudSyncJob, error: FingerprintSyncError) {
  if (
    isScheduledTrigger(job.trigger) &&
    !isActionableScheduledFailure(error.messageKey, error.payload)
  ) {
    return
  }
  const body = isRecord(error.payload) ? error.payload : {}
  const detail = isRecord(body.error) ? body.error : body
  send('cloudSync/error', { message: error.messageKey, error: detail })
}

function normalizeSyncError(error: unknown) {
  if (error instanceof FingerprintSyncError) return error
  if (error instanceof SyntaxError)
    return new FingerprintSyncError('cloudSync.errors.invalidSyncResponse')
  if (
    error instanceof TypeError ||
    (error instanceof Error && /^(?:TimeoutError|AbortError)$/.test(error.name))
  ) {
    return new FingerprintSyncError('cloudSync.errors.cannotConnect')
  }
  return new FingerprintSyncError('cloudSync.errors.syncFailed')
}

function checkJobContext(job: CloudSyncJob) {
  job.controller.signal.throwIfAborted()
  if (job.databaseDir !== store.databaseDir || job.userKey !== currentUserKey()) {
    throw new FingerprintSyncError('cloudSync.errors.syncContextChanged')
  }
  if (isLibraryMergeMutationLocked()) {
    throw new FingerprintSyncError('cloudSync.errors.libraryBusy')
  }
}

function checkRateLimit(job: CloudSyncJob) {
  const now = Date.now()
  syncStartTimestamps = syncStartTimestamps.filter((time) => now - time < SYNC_WINDOW_MS)
  const remainingMs = Math.max(0, SYNC_WINDOW_MS - (now - (syncStartTimestamps[0] ?? now)))
  if (syncStartTimestamps.length >= SYNC_MAX_IN_WINDOW) {
    sendSyncError(
      job,
      new FingerprintSyncError('cloudSync.errors.sensitiveOperationTooFrequent', {
        code: 'RATE_LIMITED',
        scope: 'sync_start',
        retryAfterMs: remainingMs
      })
    )
    return false
  }
  if (job.trigger === 'manual' && syncStartTimestamps.length >= SYNC_MAX_IN_WINDOW - 2) {
    send('cloudSync/notice', {
      code: 'rate_limit_warning',
      currentInWindow: syncStartTimestamps.length,
      retryAfterMs: remainingMs
    })
  }
  syncStartTimestamps.push(now)
  return true
}

async function startCloudSync(job: CloudSyncJob): Promise<CloudSyncResult> {
  const startedAt = Date.now()
  const { mode, userKey, controller } = job
  const signal = controller.signal
  let progressPercent = 0
  let verifiedHash: string | undefined
  let uploadUnconfirmed = false
  const summary: CloudSyncSummary = {
    fingerprintMode: mode,
    addedToServerCount: 0,
    pulledToClientCount: 0
  }

  const progress = (phase: CloudSyncPhase, percent: number, details?: CloudSyncProgressDetails) => {
    progressPercent = Math.max(progressPercent, percent)
    send('cloudSync/progress', {
      phase,
      percent: progressPercent,
      details,
      cancelable: !job.committing
    })
  }
  const publishSummary = () => {
    summary.durationMs = Date.now() - startedAt
    if (job.trigger === 'manual') send('cloudSync/summary', summary)
  }

  try {
    checkJobContext(job)
    if (!checkRateLimit(job)) return 'rate_limited'
    progress('checking', 0)
    const baseUrl = await resolveBaseUrl(signal)
    const request = async (
      endpoint: string,
      body: CloudRecord,
      beforeRequest?: () => void
    ): Promise<CloudRecord> => {
      checkJobContext(job)
      beforeRequest?.()
      const response = await limitedFetch(`${baseUrl}${CLOUD_SYNC.PREFIX}/${endpoint}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${CLOUD_SYNC.API_SECRET_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ ...body, userKey, mode }),
        signal
      })
      const data: unknown = await response.json()
      checkJobContext(job)
      if (!isRecord(data)) throw new FingerprintSyncError('cloudSync.errors.invalidSyncResponse')
      if (!response.ok || data.success !== true) {
        throw new FingerprintSyncError(mapBackendErrorToI18nKey(data), data)
      }
      return data
    }
    const readCheck = (data: CloudRecord) => {
      if (data.reason === 'sync_in_progress') {
        throw new FingerprintSyncError('cloudSync.errors.syncInProgress', data)
      }
      const serverCount = readCloudCount(data.serverCount)
      if (typeof data.needSync !== 'boolean' || serverCount === undefined) {
        throw new FingerprintSyncError('cloudSync.errors.invalidSyncResponse')
      }
      return { needSync: data.needSync, serverCount, limit: readCloudCount(data.limit) }
    }
    const commit = (percent: number) => {
      checkJobContext(job)
      job.committing = true
      progress('committing', percent)
    }

    const key = await validateUserKeyRequest(userKey, baseUrl, signal)
    if (key.success !== true || key.data?.isActive !== true) {
      const code = getCloudErrorCode(key)
      const messageKey =
        code === 'USER_KEY_INACTIVE' || key.data?.isActive === false
          ? 'cloudSync.errors.keyDisabled'
          : ['USER_KEY_NOT_FOUND', 'INVALID_USER_KEY'].includes(code)
            ? 'cloudSync.errors.keyInvalid'
            : 'cloudSync.errors.cannotConnect'
      throw new FingerprintSyncError(messageKey, { error: code })
    }

    checkJobContext(job)
    const initial = await getCollectionHashForSync(mode)
    const clientCount = initial.fingerprints.length
    const check = readCheck(await request('check', { count: clientCount, hash: initial.hash }))
    const { limit, serverCount } = check
    summary.clientInitialCount = clientCount
    summary.totalClientCountAfter = clientCount
    summary.serverInitialCount = serverCount
    summary.totalServerCountAfter = serverCount
    if (limit && clientCount > limit) {
      throw new FingerprintSyncError('cloudSync.errors.limitExceededOnCheck', {
        code: 'FINGERPRINT_LIMIT_EXCEEDED',
        details: { phase: 'check', limit, clientCount, serverCount }
      })
    }
    progress('checking', 5, { clientCount, serverCount })
    if (!check.needSync) verifiedHash = initial.hash

    if (check.needSync) {
      const batchSize = 1000
      const upload = new Set<string>()
      for (let offset = 0; offset < clientCount; offset += batchSize) {
        const batch = initial.fingerprints.slice(offset, offset + batchSize)
        const diff = await request('bidirectional-diff', {
          clientFingerprints: batch,
          batchIndex: Math.floor(offset / batchSize),
          batchSize
        })
        const requested = new Set(batch)
        for (const hash of readFingerprintBatch(diff.serverMissingFingerprints)) {
          if (!requested.has(hash))
            throw new FingerprintSyncError('cloudSync.errors.invalidSyncResponse')
          upload.add(hash)
        }
        progress('diffing', 5 + Math.round(((offset + batch.length) / clientCount) * 30), {
          toAddCount: upload.size
        })
      }

      progress('analyzing', 40)
      const pull = await pullFingerprintDiff(
        initial.fingerprints,
        request,
        (pulledPages, totalPages) =>
          progress(
            'pulling',
            totalPages > 0 ? 45 + Math.round((pulledPages / totalPages) * 30) : 45,
            {
              pulledPages,
              totalPages
            }
          )
      )

      const uniqueNewCount = upload.size
      if (limit && uniqueNewCount && serverCount + uniqueNewCount > limit) {
        throw new FingerprintSyncError('cloudSync.errors.limitExceeded', {
          code: 'FINGERPRINT_LIMIT_EXCEEDED',
          details: {
            phase: 'batch_add',
            limit,
            currentCount: serverCount,
            uniqueNewCount,
            allowedAddCount: Math.max(0, limit - serverCount)
          }
        })
      }

      const uploadList = [...upload]
      commit(78)
      for (let offset = 0; offset < uploadList.length; offset += batchSize) {
        const batch = uploadList.slice(offset, offset + batchSize)
        const add = await request('add', { addFingerprints: batch }, () => {
          uploadUnconfirmed = true
        }).catch((error) => {
          if (error instanceof FingerprintSyncError && getCloudErrorCode(error.payload)) {
            uploadUnconfirmed = false
          }
          throw error
        })
        const added = readCloudCount(add.addedCount)
        if (added === undefined || added > batch.length) {
          throw new FingerprintSyncError('cloudSync.errors.invalidSyncResponse')
        }
        uploadUnconfirmed = false
        summary.addedToServerCount = (summary.addedToServerCount ?? 0) + added
        summary.totalServerCountAfter =
          readCloudCount(add.serverCountAfter) ??
          (summary.totalServerCountAfter ?? serverCount) + added
        progress('committing', 78 + Math.round(((offset + batch.length) / uploadList.length) * 14))
      }

      const merge = await unionFingerprintListWithStats(pull, mode, () => checkJobContext(job))
      summary.pulledToClientCount = merge.addedCount
      summary.totalClientCountAfter = merge.totalAfter
      progress('finalizing', 93)
      try {
        const latest = await getCollectionHashForSync(mode)
        const verified = readCheck(
          await request('check', { count: latest.fingerprints.length, hash: latest.hash })
        )
        summary.totalServerCountAfter = verified.serverCount
        if (verified.needSync) summary.fingerprintIssue = 'cloudSync.errors.verificationMismatch'
        else verifiedHash = latest.hash
      } catch (error) {
        log.error('[cloudSync] verification failed', error)
        summary.fingerprintIssue = 'cloudSync.errors.verificationUnavailable'
      }
    }

    commit(96)
    let artistChanged = false
    try {
      const artist = await syncCuratedArtistCloudSnapshot({
        config: { baseUrl, apiSecretKey: CLOUD_SYNC.API_SECRET_KEY, userKey },
        limitedFetch: (input, init) => limitedFetch(input, { ...init, signal }),
        beforeApply: () => checkJobContext(job)
      })
      summary.curatedArtistClientInitialCount = artist.localSnapshot.count
      summary.curatedArtistClientCountAfter = artist.mergedSnapshot.count
      summary.curatedArtistServerInitialCount = readCloudCount(
        artist.response?.serverSnapshotBefore?.artistCount
      )
      summary.curatedArtistServerCountAfter = readCloudCount(
        artist.response?.mergedSnapshot?.artistCount
      )
      artistChanged =
        artist.response?.needSync === true ||
        artist.localSnapshot.hash !== artist.mergedSnapshot.hash
    } catch (error) {
      const payload = getCuratedArtistSyncErrorPayload(error)
      if (isCuratedArtistSyncUnsupportedServer(payload)) {
        summary.curatedArtistSkippedUnsupported = true
      } else {
        log.error('[cloudSync] curated artist synchronization failed', error)
        const issue = payload
          ? new FingerprintSyncError(mapBackendErrorToI18nKey(payload), payload)
          : normalizeSyncError(error)
        summary.curatedArtistIssue = issue.messageKey
        if (job.trigger === 'scheduled') sendSyncError(job, issue)
      }
    }

    summary.verifiedHashMatched = false
    if (verifiedHash) {
      try {
        checkJobContext(job)
        const local = await getCollectionHashForSync(mode)
        summary.totalClientCountAfter = local.fingerprints.length
        summary.verifiedHashMatched = local.hash === verifiedHash
        if (!summary.verifiedHashMatched) {
          summary.fingerprintIssue = 'cloudSync.errors.verificationMismatch'
        }
      } catch (error) {
        log.error('[cloudSync] could not check the final local snapshot', error)
        summary.fingerprintIssue = 'cloudSync.errors.verificationUnavailable'
      }
    }
    if (summary.fingerprintIssue || summary.curatedArtistIssue) {
      summary.partial = true
      publishSummary()
      return 'partial'
    }

    progress('finalizing', 100)
    if (check.needSync || artistChanged || summary.curatedArtistSkippedUnsupported) {
      publishSummary()
      return 'success'
    }
    return 'already_latest'
  } catch (error) {
    if (signal.aborted) return 'cancelled'
    const issue = normalizeSyncError(error)
    if (issue.messageKey === 'cloudSync.errors.syncInProgress') {
      sendSyncError(job, issue)
      return 'sync_in_progress'
    }
    log.error('[cloudSync] synchronization failed', { error, message: issue.messageKey })
    if (summary.addedToServerCount || summary.pulledToClientCount || uploadUnconfirmed) {
      summary.partial = true
      summary.fingerprintIssue = issue.messageKey
      summary.uploadUnconfirmed = uploadUnconfirmed
      publishSummary()
      if (job.trigger === 'scheduled') sendSyncError(job, issue)
      return 'partial'
    }
    sendSyncError(job, issue)
    return 'failed'
  }
}

ipcMain.handle('cloudSync/cancel', () => {
  if (!activeJob || activeJob.committing) return false
  activeJob.controller.abort()
  return true
})

export async function runCloudSync(trigger: CloudSyncTrigger = 'manual'): Promise<CloudSyncResult> {
  if (activeJob) return 'already_running'
  const userKey = currentUserKey()
  if (!userKey) return 'not_configured'
  const job: CloudSyncJob = {
    controller: new AbortController(),
    started: false,
    committing: false,
    mode: currentMode(),
    userKey,
    databaseDir: store.databaseDir,
    trigger
  }
  activeJob = job
  const { signal } = job.controller
  let result: CloudSyncResult = 'failed'
  try {
    send('cloudSync/state', 'syncing' satisfies CloudSyncState)
    send('cloudSync/progress', { phase: 'waiting', percent: 0, cancelable: true })
    const cancelledBeforeStart = new Promise<'cancelled'>((resolve) => {
      signal.addEventListener(
        'abort',
        () => {
          if (!job.started) resolve('cancelled')
        },
        { once: true }
      )
    })
    const queued = enqueueCloudWork(async () => {
      if (signal.aborted) return 'cancelled'
      job.started = true
      return startCloudSync(job)
    })
    result = await Promise.race([cancelledBeforeStart, queued])
    return result
  } finally {
    activeJob = undefined
    const state: CloudSyncState =
      result === 'success' || result === 'already_latest'
        ? 'success'
        : result === 'cancelled' || result === 'partial'
          ? result
          : 'failed'
    send('cloudSync/state', state)
  }
}

bindCloudSyncScheduler(runCloudSync)

ipcMain.handle('cloudSync/start', (_e, payload?: { trigger?: CloudSyncTrigger }) =>
  runCloudSync(payload?.trigger === 'scheduled' ? 'scheduled' : 'manual')
)
