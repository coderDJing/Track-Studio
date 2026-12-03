import { app } from 'electron'
import path = require('path')
import fs = require('fs-extra')
import { randomUUID } from 'node:crypto'
import {
  ISimilarTrackItem,
  ISimilarTrackSource,
  ISimilarTracksProviderStatus,
  ISimilarTracksRequest,
  ISimilarTracksResult,
  ISimilarTracksSeed,
  ISimilarTracksBatchRequest,
  ISimilarTracksBatchResult,
  ISimilarTracksBatchSeedResult
} from '../../types/globals'
import { fetchWithSystemProxy } from '../fetchWithSystemProxy'
import { hasEffectiveAcoustIdLookup, matchTrackWithAcoustId } from './acoustId'
import { searchMusicBrainz } from './musicBrainz'
import mainWindow from '../window/mainWindow'
import { createRateLimitedQueue } from './rateLimitedQueue'
import { buildProductUserAgent } from '../../shared/productBrand'
import {
  excludeSimilarTrackSeeds,
  mergeSimilarTrackMatches,
  normalizeSimilarTrackKey as normalizeKey,
  normalizeSimilarTrackText as normalizeText,
  similarTrackBlockKeys
} from '../../shared/similarTrackIdentity'
import { getSimilarTrackBlockedRecommendationKeys } from './similarTrackBlockStore'

const LISTENBRAINZ_URL = 'https://labs.api.listenbrainz.org/similar-recordings/json'
const LISTENBRAINZ_ALGORITHM =
  'session_based_days_7500_session_300_contribution_5_threshold_15_limit_50_skip_30_top_n_listeners_1000'
const LASTFM_URL = 'https://ws.audioscrobbler.com/2.0/'
const DEFAULT_LASTFM_API_KEY = String(process.env.FRKB_LASTFM_API_KEY || '').trim()
const REQUEST_TIMEOUT = 12_000
const DEFAULT_LIMIT = 50

// 限流间隔（毫秒）。依据见 rateLimitedQueue.ts 顶部注释：
// ListenBrainz labs 官方无数字、无限流头 → 取保守值；Last.fm 官方无数字 → 取保守值。
const LISTENBRAINZ_MIN_INTERVAL = 400
const LASTFM_MIN_INTERVAL = 250

// 每个外部源独立一条串行队列：不同主机/不同政策，避免快的被慢的拖累。
const listenBrainzQueue = createRateLimitedQueue({ minInterval: LISTENBRAINZ_MIN_INTERVAL })
const lastFmQueue = createRateLimitedQueue({ minInterval: LASTFM_MIN_INTERVAL })

// 结果缓存（持久化到 userData/similarTracksCache.json，TTL 7 天）。
// 批量场景里重复的种子 / 重复的推荐目标可直接命中，大幅减少外部请求。
const CACHE_TTL = 7 * 24 * 60 * 60 * 1000
const CACHE_FILE_NAME = 'similarTracksCache.json'

type JsonObject = Record<string, unknown>
const activeBatches = new Map<string, AbortController>()

// ---- 结果缓存（按 provider + seed 关键字）----
type SimilarCacheEntry = {
  tracks: ISimilarTrackItem[]
  status: ISimilarTracksProviderStatus
  createdAt: number
}
type SimilarCacheStore = Record<string, SimilarCacheEntry>

const appReady = app.isReady() ? Promise.resolve() : app.whenReady()
let cacheLoad: Promise<void> | undefined
let cacheStore: SimilarCacheStore = {}
let cachePersistTimer: NodeJS.Timeout | null = null

async function getCacheFilePath(): Promise<string> {
  await appReady
  return path.join(app.getPath('userData'), CACHE_FILE_NAME)
}

function loadSimilarCache(): Promise<void> {
  cacheLoad ??= (async () => {
    try {
      const data: unknown = await fs.readJson(await getCacheFilePath())
      if (isJsonObject(data)) cacheStore = data as SimilarCacheStore
    } catch {
      cacheStore = {}
    }
  })()
  return cacheLoad
}

function scheduleCachePersist(): void {
  if (cachePersistTimer) return
  cachePersistTimer = setTimeout(() => {
    cachePersistTimer = null
    void (async () => {
      try {
        const file = await getCacheFilePath()
        await fs.outputJson(file, cacheStore)
      } catch {
        // 忽略持久化失败
      }
    })()
  }, 2000)
}

async function readSimilarCache(key: string): Promise<SimilarCacheEntry | null> {
  await loadSimilarCache()
  const entry = cacheStore[key]
  if (!entry) return null
  if (
    !Number.isFinite(entry.createdAt) ||
    Date.now() - entry.createdAt > CACHE_TTL ||
    entry.status?.status !== 'ok' ||
    !Array.isArray(entry.tracks) ||
    !entry.tracks.every((item) => item && Array.isArray(item.sources))
  ) {
    delete cacheStore[key]
    scheduleCachePersist()
    return null
  }
  return entry
}

async function writeSimilarCache(key: string, entry: SimilarCacheEntry): Promise<void> {
  await loadSimilarCache()
  cacheStore[key] = entry
  scheduleCachePersist()
}

const isJsonObject = (value: unknown): value is JsonObject =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const getJsonObject = (value: unknown): JsonObject | undefined =>
  isJsonObject(value) ? value : undefined

const getJsonObjectArray = (value: unknown): JsonObject[] =>
  Array.isArray(value) ? value.filter(isJsonObject) : []

const getString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

const getNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

const getStringLike = (value: unknown): string | undefined => {
  const text = getString(value)
  if (text) return text
  const number = getNumber(value)
  return number === undefined ? undefined : String(number)
}

async function requestJson(url: string, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted()
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT)
  try {
    const res = await fetchWithSystemProxy(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': buildProductUserAgent(app.getVersion())
      },
      signal: AbortSignal.any([signal, timeout])
    })
    if (res.status === 429) throw new Error('SIMILAR_TRACKS_RATE_LIMITED')
    if (res.status === 503) throw new Error('SIMILAR_TRACKS_UNAVAILABLE')
    if (!res.ok) throw new Error(`SIMILAR_TRACKS_HTTP_${res.status}`)
    return await res.json()
  } catch (error) {
    signal.throwIfAborted()
    if (timeout.aborted) throw new Error('SIMILAR_TRACKS_TIMEOUT')
    if (error instanceof TypeError) throw new Error('SIMILAR_TRACKS_NETWORK')
    throw error
  }
}

function clampScore(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  const normalized = value <= 1 ? value * 100 : value
  return Math.max(0, Math.min(100, Math.round(normalized)))
}

function firstString(row: JsonObject, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = getString(row[key])
    if (value) return value
  }
  return undefined
}

function firstStringLike(row: JsonObject, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = getStringLike(row[key])
    if (value) return value
  }
  return undefined
}

function firstNumber(row: JsonObject, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = getNumber(row[key])
    if (value !== undefined) return value
    const stringValue = getString(row[key])
    if (stringValue) {
      const parsed = Number(stringValue)
      if (Number.isFinite(parsed)) return parsed
    }
  }
  return undefined
}

function firstStringFromArray(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined
  for (const item of value) {
    const text = getString(item)
    if (text) return text
  }
  return undefined
}

function normalizeLimit(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_LIMIT
  return Math.max(1, Math.min(100, Math.round(value)))
}

function buildCoverUrl(row: JsonObject, releaseMbid?: string): string | undefined {
  const direct = firstString(row, ['cover_url', 'coverUrl', 'image_url', 'imageUrl'])
  if (direct) return direct
  const caaReleaseMbid =
    firstString(row, ['caa_release_mbid', 'caaReleaseMbid']) || releaseMbid || ''
  const caaId = firstStringLike(row, ['caa_id', 'caaId', 'cover_art_id', 'coverArtId'])
  if (!caaReleaseMbid || !caaId) return undefined
  return `https://coverartarchive.org/release/${encodeURIComponent(caaReleaseMbid)}/${encodeURIComponent(caaId)}-250.jpg`
}

function isListenBrainzTrackRow(row: JsonObject): boolean {
  return !!(
    firstString(row, [
      'recording_name',
      'recordingName',
      'track_name',
      'trackName',
      'title',
      'name'
    ]) &&
    firstString(row, [
      'artist_credit_name',
      'artistCreditName',
      'artist_name',
      'artistName',
      'artist'
    ])
  )
}

function extractListenBrainzRows(payload: unknown): JsonObject[] {
  if (Array.isArray(payload)) return getJsonObjectArray(payload)
  const root = getJsonObject(payload)
  if (root) {
    for (const key of [
      'payload',
      'recordings',
      'similar_recordings',
      'similarRecordings',
      'results'
    ]) {
      const value = root[key]
      if (Array.isArray(value) || isJsonObject(value)) return extractListenBrainzRows(value)
    }
    if (isListenBrainzTrackRow(root)) return [root]
  }
  throw new Error('SIMILAR_TRACKS_INVALID_PROVIDER_RESPONSE')
}

function transformListenBrainzTrack(row: JsonObject): ISimilarTrackItem | null {
  const title = firstString(row, [
    'recording_name',
    'recordingName',
    'track_name',
    'trackName',
    'title',
    'name'
  ])
  const artist = firstString(row, [
    'artist_credit_name',
    'artistCreditName',
    'artist_name',
    'artistName',
    'artist'
  ])
  if (!title || !artist) return null
  const recordingMbid = firstString(row, [
    'recording_mbid',
    'recordingMbid',
    'recording_id',
    'recordingId',
    'mbid'
  ])
  const releaseMbid = firstString(row, [
    'release_mbid',
    'releaseMbid',
    'caa_release_mbid',
    'caaReleaseMbid'
  ])
  const artistMbid =
    firstString(row, ['artist_mbid', 'artistMbid']) ||
    firstStringFromArray(row.artist_mbids) ||
    firstStringFromArray(row.artistMbids)
  const score = clampScore(firstNumber(row, ['score', 'similarity', 'percent', 'match']))
  const sourceUrl = recordingMbid
    ? `https://musicbrainz.org/recording/${encodeURIComponent(recordingMbid)}`
    : undefined
  return {
    id: recordingMbid || `listenbrainz:${normalizeKey(artist)}:${normalizeKey(title)}`,
    title,
    artist,
    album: firstString(row, ['release_name', 'releaseName', 'album']),
    recordingMbid,
    artistMbid,
    releaseMbid,
    coverUrl: buildCoverUrl(row, releaseMbid),
    score,
    sources: ['listenbrainz'],
    sourceScores: { listenbrainz: score },
    sourceUrls: sourceUrl ? { listenbrainz: sourceUrl } : undefined
  }
}

async function fetchListenBrainzSimilar(
  seed: ISimilarTracksSeed,
  limit: number,
  signal: AbortSignal
) {
  if (!seed.recordingMbid) {
    return {
      tracks: [] as ISimilarTrackItem[],
      status: {
        source: 'listenbrainz',
        status: 'no-seed',
        count: 0
      } satisfies ISimilarTracksProviderStatus
    }
  }
  const cacheKey = `lb:v2:${normalizeKey(seed.recordingMbid)}:${limit}`
  const cached = await readSimilarCache(cacheKey)
  if (cached) return { tracks: cached.tracks, status: cached.status }
  const params = new URLSearchParams({
    algorithm: LISTENBRAINZ_ALGORITHM,
    recording_mbids: seed.recordingMbid,
    limit: String(limit)
  })
  // 经 ListenBrainz 专属串行限流队列，避免批量撞 429/503
  const json = await listenBrainzQueue.schedule(
    () => requestJson(`${LISTENBRAINZ_URL}?${params.toString()}`, signal),
    signal
  )
  const rows = extractListenBrainzRows(json)
  const tracks = rows
    .map(transformListenBrainzTrack)
    .filter((item): item is ISimilarTrackItem => !!item)
  if (rows.length && !tracks.length) throw new Error('SIMILAR_TRACKS_INVALID_PROVIDER_RESPONSE')
  const status = {
    source: 'listenbrainz',
    status: 'ok',
    count: tracks.length
  } satisfies ISimilarTracksProviderStatus
  await writeSimilarCache(cacheKey, { tracks, status, createdAt: Date.now() })
  return { tracks, status }
}

function extractLastFmRows(payload: unknown): JsonObject[] {
  const root = getJsonObject(payload)
  if (root?.error !== undefined) {
    const code = getStringLike(root.error)
    if (
      code === '6' &&
      /(?:track|recording).*(?:not found|could not be found)/i.test(getString(root.message) ?? '')
    ) {
      return []
    }
    if (code === '29') throw new Error('SIMILAR_TRACKS_RATE_LIMITED')
    if (code === '16') throw new Error('SIMILAR_TRACKS_UNAVAILABLE')
    throw new Error(`LASTFM_${code && /^[0-9]+$/.test(code) ? code : 'ERROR'}`)
  }
  const similarTracks = getJsonObject(root?.similartracks)
  if (!similarTracks) throw new Error('SIMILAR_TRACKS_INVALID_PROVIDER_RESPONSE')
  const rows = similarTracks.track
  if (Array.isArray(rows)) return getJsonObjectArray(rows)
  const single = getJsonObject(rows)
  return single ? [single] : []
}

function pickLastFmImage(row: JsonObject): string | undefined {
  const images = getJsonObjectArray(row.image)
  const candidates = images
    .map((item) => getString(item['#text']))
    .filter((item): item is string => !!item)
  return candidates[candidates.length - 1]
}

function transformLastFmTrack(row: JsonObject): ISimilarTrackItem | null {
  const title = firstString(row, ['name', 'title'])
  const artistObj = getJsonObject(row.artist)
  const artist = firstString(row, ['artistName', 'artist']) || getString(artistObj?.name)
  if (!title || !artist) return null
  const recordingMbid = firstString(row, ['mbid', 'recordingMbid'])
  const artistMbid = getString(artistObj?.mbid)
  const score = clampScore(firstNumber(row, ['match', 'score']))
  const sourceUrl = firstString(row, ['url'])
  return {
    id: recordingMbid || `lastfm:${normalizeKey(artist)}:${normalizeKey(title)}`,
    title,
    artist,
    recordingMbid,
    artistMbid,
    coverUrl: pickLastFmImage(row),
    score,
    sources: ['lastfm'],
    sourceScores: { lastfm: score },
    sourceUrls: sourceUrl ? { lastfm: sourceUrl } : undefined
  }
}

async function requestLastFm(
  seed: ISimilarTracksSeed,
  apiKey: string,
  limit: number,
  useMbid: boolean,
  signal: AbortSignal
) {
  const params = new URLSearchParams({
    method: 'track.getsimilar',
    api_key: apiKey,
    format: 'json',
    autocorrect: '1',
    limit: String(limit)
  })
  if (useMbid && seed.recordingMbid) {
    params.set('mbid', seed.recordingMbid)
  } else {
    params.set('artist', seed.artist)
    params.set('track', seed.title)
  }
  return lastFmQueue.schedule(
    async () => extractLastFmRows(await requestJson(`${LASTFM_URL}?${params.toString()}`, signal)),
    signal
  )
}

function resolveLastFmApiKey(): string {
  return DEFAULT_LASTFM_API_KEY
}

async function fetchLastFmSimilar(seed: ISimilarTracksSeed, limit: number, signal: AbortSignal) {
  const apiKey = resolveLastFmApiKey()
  if (!apiKey) {
    return {
      tracks: [] as ISimilarTrackItem[],
      status: {
        source: 'lastfm',
        status: 'missing-key',
        count: 0
      } satisfies ISimilarTracksProviderStatus
    }
  }
  if (!seed.title || !seed.artist) {
    return {
      tracks: [] as ISimilarTrackItem[],
      status: {
        source: 'lastfm',
        status: 'no-seed',
        count: 0
      } satisfies ISimilarTracksProviderStatus
    }
  }
  const cacheKey = `lf:v2:${seed.recordingMbid ? `mbid:${normalizeKey(seed.recordingMbid)}` : `text:${normalizeKey(seed.artist)}:${normalizeKey(seed.title)}`}:${limit}`
  const cached = await readSimilarCache(cacheKey)
  if (cached) return { tracks: cached.tracks, status: cached.status }
  let rows = seed.recordingMbid ? await requestLastFm(seed, apiKey, limit, true, signal) : []
  if (!rows.length) rows = await requestLastFm(seed, apiKey, limit, false, signal)
  const tracks = rows.map(transformLastFmTrack).filter((item): item is ISimilarTrackItem => !!item)
  if (rows.length && !tracks.length) throw new Error('SIMILAR_TRACKS_INVALID_PROVIDER_RESPONSE')
  const status = {
    source: 'lastfm',
    status: 'ok',
    count: tracks.length
  } satisfies ISimilarTracksProviderStatus
  await writeSimilarCache(cacheKey, { tracks, status, createdAt: Date.now() })
  return { tracks, status }
}

function mergeTracks(tracks: ISimilarTrackItem[], limit: number): ISimilarTrackItem[] {
  return mergeSimilarTrackMatches(tracks.map((track) => ({ track })))
    .map(({ track }) => track)
    .sort((a, b) => {
      const rank =
        Number(b.sources.includes('listenbrainz')) - Number(a.sources.includes('listenbrainz'))
      return rank || b.score - a.score || a.title.localeCompare(b.title)
    })
    .slice(0, limit)
}

function resolveTagSeed(payload: ISimilarTracksRequest): ISimilarTracksSeed | null {
  const title = normalizeText(payload.title)
  const artist = normalizeText(payload.artist)
  if (!title || !artist) return null
  return {
    title,
    artist,
    album: normalizeText(payload.album) || undefined,
    source: 'tags'
  }
}

async function resolveMusicBrainzSeedFromTags(
  payload: ISimilarTracksRequest,
  signal: AbortSignal
): Promise<ISimilarTracksSeed | null> {
  const tagSeed = resolveTagSeed(payload)
  if (!tagSeed) return null
  try {
    const matches = await searchMusicBrainz(
      {
        filePath: payload.filePath,
        title: tagSeed.title,
        artist: tagSeed.artist,
        album: tagSeed.album,
        durationSeconds: payload.durationSeconds
      },
      signal
    )
    const match = matches.find(
      (item) =>
        item.recordingId &&
        normalizeKey(item.title) === normalizeKey(tagSeed.title) &&
        normalizeKey(item.artist) === normalizeKey(tagSeed.artist)
    )
    if (!match) return tagSeed
    return {
      title: match.title,
      artist: match.artist,
      album: match.releaseTitle || tagSeed.album,
      recordingMbid: match.recordingId,
      releaseMbid: match.releaseId,
      score: match.score,
      source: 'tags'
    }
  } catch {
    signal.throwIfAborted()
    return tagSeed
  }
}

async function resolveSeed(
  payload: ISimilarTracksRequest,
  signal: AbortSignal
): Promise<ISimilarTracksSeed | null> {
  signal.throwIfAborted()
  const canIdentifyAudio =
    typeof payload.filePath === 'string' &&
    path.isAbsolute(payload.filePath) &&
    hasEffectiveAcoustIdLookup()
  if (canIdentifyAudio) {
    try {
      const matches = await matchTrackWithAcoustId(
        {
          filePath: payload.filePath,
          durationSeconds: payload.durationSeconds
        },
        signal
      )
      const match = matches.find((item) => item.recordingId && item.title && item.artist)
      if (match) {
        return {
          title: match.title,
          artist: match.artist,
          album: match.releaseTitle,
          recordingMbid: match.recordingId,
          releaseMbid: match.releaseId,
          score: match.score,
          source: 'acoustid'
        }
      }
    } catch {
      signal.throwIfAborted()
    }
  }
  return resolveMusicBrainzSeedFromTags(payload, signal)
}

function failedStatus(source: ISimilarTrackSource, error: unknown): ISimilarTracksProviderStatus {
  const message = error instanceof Error ? error.message : String(error || 'SIMILAR_TRACKS_UNKNOWN')
  return {
    source,
    status: 'error',
    count: 0,
    message
  }
}

async function findSimilarTracks(
  payload: ISimilarTracksRequest,
  signal: AbortSignal,
  blockedKeys: Set<string>
): Promise<ISimilarTracksResult> {
  if (!isJsonObject(payload)) {
    throw new Error('SIMILAR_TRACKS_INVALID_PARAMS')
  }
  const limit = normalizeLimit(payload.limit)
  const seed = await resolveSeed(payload, signal)
  if (!seed) {
    throw new Error('SIMILAR_TRACKS_NO_SEED')
  }
  const [listenbrainzResult, lastFmResult] = await Promise.allSettled([
    fetchListenBrainzSimilar(seed, limit, signal),
    fetchLastFmSimilar(seed, limit, signal)
  ])
  signal.throwIfAborted()
  const tracks: ISimilarTrackItem[] = []
  const providerStatus: ISimilarTracksProviderStatus[] = []
  if (listenbrainzResult.status === 'fulfilled') {
    tracks.push(...listenbrainzResult.value.tracks)
    providerStatus.push(listenbrainzResult.value.status)
  } else {
    providerStatus.push(failedStatus('listenbrainz', listenbrainzResult.reason))
  }
  if (lastFmResult.status === 'fulfilled') {
    tracks.push(...lastFmResult.value.tracks)
    providerStatus.push(lastFmResult.value.status)
  } else {
    providerStatus.push(failedStatus('lastfm', lastFmResult.reason))
  }
  const visibleTracks = tracks
    .filter(excludeSimilarTrackSeeds([seed]))
    .filter((track) => !similarTrackBlockKeys(track).some((key) => blockedKeys.has(key)))
  return {
    seed,
    tracks: mergeTracks(visibleTracks, limit),
    providerStatus
  }
}

function emitBatchProgress(
  progressId: string,
  now: number,
  total: number,
  isInitial: boolean
): void {
  const window = mainWindow.instance
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return
  window.webContents.send('progressSet', {
    id: progressId,
    titleKey: 'similarTracks.batchProgress',
    now,
    total,
    isInitial,
    cancelable: true,
    cancelChannel: 'similarTracks:cancelBatch',
    cancelPayload: progressId
  })
}

export async function findSimilarTracksBatch(
  payload: ISimilarTracksBatchRequest
): Promise<ISimilarTracksBatchResult> {
  const seeds = Array.isArray(payload?.seeds) ? payload.seeds : []
  const progressId = getString(payload?.progressId) || `similar_batch_${randomUUID()}`
  if (activeBatches.has(progressId)) throw new Error('SIMILAR_TRACKS_BATCH_RUNNING')
  const { length: total } = seeds
  const perSeed: ISimilarTracksBatchSeedResult[] = []
  let emptyCount = 0
  if (!total) return { perSeed, processed: 0, total, emptyCount, canceled: false }
  const controller = new AbortController()
  const { signal } = controller
  activeBatches.set(progressId, controller)
  try {
    emitBatchProgress(progressId, 0, total, true)
    const blockedKeys = new Set(await getSimilarTrackBlockedRecommendationKeys())
    for (const [index, seed] of seeds.entries()) {
      if (signal.aborted) break
      const seedKey = getString(seed?.seedKey) || getString(seed?.filePath) || `seed:${index}`
      try {
        const result = await findSimilarTracks(seed, signal, blockedKeys)
        if (signal.aborted) break
        perSeed.push({ ...result, seedKey, seedResolved: !!result.seed })
        if (!result.tracks.length) emptyCount++
      } catch (error) {
        if (signal.aborted) break
        perSeed.push({
          seedKey,
          seedResolved: false,
          tracks: [],
          providerStatus: [],
          errorCode: error instanceof Error ? error.message : 'SIMILAR_TRACKS_UNKNOWN'
        })
        emptyCount++
      }
      emitBatchProgress(progressId, perSeed.length, total, false)
    }
    return { perSeed, processed: perSeed.length, total, emptyCount, canceled: signal.aborted }
  } finally {
    activeBatches.delete(progressId)
    const window = mainWindow.instance
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send('progressSet', { id: progressId, dismiss: true })
    }
  }
}

export function cancelSimilarTracksBatch(progressId: string): void {
  activeBatches.get(progressId)?.abort()
}
