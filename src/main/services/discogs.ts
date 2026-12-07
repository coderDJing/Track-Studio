import path = require('path')
import fs = require('fs-extra')
import { app } from 'electron'
import {
  ProxyAgent,
  fetch as undiciFetch,
  type HeadersInit as UndiciHeadersInit,
  type RequestInit as UndiciRequestInit
} from 'undici'
import { getSystemProxy } from '../utils'
import { buildProductUserAgent, GITHUB_PAGES_URL } from '../../shared/productBrand'
import { createRateLimitedQueue } from './rateLimitedQueue'
import store from '../store'
import type {
  IDiscogsMatch,
  IDiscogsSearchPayload,
  IDiscogsSuggestionParams,
  IDiscogsSuggestionResult
} from '../../types/globals'
import {
  buildDiscogsSearchParams,
  hasDiscogsSearchTerms,
  mapDiscogsStylesToGenre,
  normalizeDiscogsSearchPayload,
  normalizeText,
  stripDiscogsDisambiguation,
  type DiscogsSearchQuery
} from './discogsQuery'

export {
  buildDiscogsSearchParams,
  hasDiscogsSearchTerms,
  mapDiscogsStylesToGenre,
  normalizeDiscogsSearchPayload,
  normalizeText,
  stripDiscogsDisambiguation
} from './discogsQuery'

const DISCOGS_API_BASE = 'https://api.discogs.com'
const REQUEST_TIMEOUT = 10000
const RELEASE_DETAIL_TIMEOUT = 15000
const MIN_INTERVAL_MS = 1100
const MAX_RETRIES = 3
const SEARCH_CACHE_TTL = 24 * 60 * 60 * 1000
const DETAIL_CACHE_TTL = 7 * 24 * 60 * 60 * 1000
const DISCOGS_DEVELOPER_SETTINGS_URL = 'https://www.discogs.com/settings/developers'

export { DISCOGS_DEVELOPER_SETTINGS_URL }

type JsonObject = Record<string, unknown>
type RequestInitWithDispatcher = UndiciRequestInit
type ErrorLike = {
  message?: unknown
  code?: unknown
  name?: unknown
}

const isJsonObject = (value: unknown): value is JsonObject =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const getString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

const getNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

const getJsonObject = (value: unknown): JsonObject | undefined =>
  isJsonObject(value) ? value : undefined

const getJsonObjectArray = (value: unknown): JsonObject[] =>
  Array.isArray(value) ? value.filter(isJsonObject) : []

let proxyDispatcher: ProxyAgent | undefined
let proxyInitialized = false
const appReady = app.isReady() ? Promise.resolve() : app.whenReady()
const cacheDirMap = new Map<'search' | 'detail', string>()
const memoryCache = new Map<string, { expiresAt: number; data: unknown }>()
const requestQueue = createRateLimitedQueue({ minInterval: MIN_INTERVAL_MS, maxRetries: 2 })
let currentAbortController: AbortController | null = null
let adaptiveDelayMs = 0

async function ensureProxyInitialized(): Promise<void> {
  if (proxyInitialized) return
  proxyInitialized = true
  const proxyUrl = await getSystemProxy()
  if (proxyUrl) proxyDispatcher = new ProxyAgent(proxyUrl)
}

function getErrorCode(err: unknown) {
  const error = getJsonObject(err) as ErrorLike | undefined
  return getString(error?.message) || getString(error?.code) || ''
}

function isRetriableError(err: unknown) {
  const code = getErrorCode(err)
  if (!code) return false
  if (
    code === 'DISCOGS_ABORTED' ||
    code === 'DISCOGS_EMPTY_QUERY' ||
    code === 'DISCOGS_INVALID_PARAMS' ||
    code === 'DISCOGS_TOKEN_MISSING' ||
    code === 'DISCOGS_TOKEN_INVALID' ||
    code === 'DISCOGS_RELEASE_NOT_FOUND'
  ) {
    return false
  }
  return (
    code === 'DISCOGS_RATE_LIMITED' ||
    code === 'DISCOGS_NETWORK' ||
    code === 'DISCOGS_TIMEOUT' ||
    code === 'DISCOGS_UNAVAILABLE' ||
    code.startsWith('DISCOGS_HTTP_5')
  )
}

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastError: unknown = null
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn()
    } catch (err: unknown) {
      lastError = err
      const willRetry = attempt < MAX_RETRIES && isRetriableError(err)
      if (!willRetry) throw err
      if (getErrorCode(err) === 'DISCOGS_RATE_LIMITED') {
        await new Promise((resolve) => setTimeout(resolve, 1500 * attempt + adaptiveDelayMs))
      }
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(getErrorCode(lastError) || 'DISCOGS_UNKNOWN')
}

async function ensureCacheDir(scope: 'search' | 'detail'): Promise<string> {
  const existing = cacheDirMap.get(scope)
  if (existing) return existing
  await appReady
  const dir = path.join(app.getPath('userData'), 'cache', 'discogs', scope)
  await fs.ensureDir(dir)
  cacheDirMap.set(scope, dir)
  return dir
}

interface CacheEntry<T> {
  expiresAt: number
  data: T
}

function makeCacheKey(scope: 'search' | 'detail', key: string) {
  return `${scope}:${key}`
}

function encodeKey(key: string) {
  return Buffer.from(key)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

async function readCache<T>(scope: 'search' | 'detail', key: string): Promise<T | null> {
  const now = Date.now()
  const memoryKey = makeCacheKey(scope, key)
  const memEntry = memoryCache.get(memoryKey)
  if (memEntry && memEntry.expiresAt > now) return memEntry.data as T
  const dir = await ensureCacheDir(scope)
  const file = path.join(dir, `${encodeKey(key)}.json`)
  if (!(await fs.pathExists(file))) return null
  try {
    const entry = (await fs.readJson(file)) as CacheEntry<T>
    if (!entry || typeof entry.expiresAt !== 'number' || entry.expiresAt <= now) {
      await fs.remove(file).catch(() => {})
      return null
    }
    memoryCache.set(memoryKey, entry)
    return entry.data
  } catch {
    await fs.remove(file).catch(() => {})
    return null
  }
}

async function writeCache<T>(
  scope: 'search' | 'detail',
  key: string,
  ttlMs: number,
  data: T
): Promise<void> {
  const expiresAt = Date.now() + ttlMs
  const dir = await ensureCacheDir(scope)
  const entry: CacheEntry<T> = { expiresAt, data }
  const file = path.join(dir, `${encodeKey(key)}.json`)
  memoryCache.set(makeCacheKey(scope, key), entry)
  await fs.writeJson(file, entry).catch(() => {})
}

function getUserAgent() {
  return buildProductUserAgent(app.getVersion())
}

export function readConfiguredDiscogsUserToken(): string {
  const fromSetting = store.settingConfig?.discogsUserToken
  if (typeof fromSetting === 'string') {
    const trimmed = fromSetting.trim()
    if (trimmed) return trimmed
  }
  return String(process.env.FRKB_DISCOGS_USER_TOKEN || '').trim()
}

export type DiscogsTokenStatus = {
  hasToken: boolean
}

export function getDiscogsTokenStatus(): DiscogsTokenStatus {
  return { hasToken: readConfiguredDiscogsUserToken().length > 0 }
}

function requireToken(override?: string): string {
  const token = (override ?? readConfiguredDiscogsUserToken()).trim()
  if (!token) throw new Error('DISCOGS_TOKEN_MISSING')
  return token
}

function mergeHeaders(token: string, extra?: UndiciHeadersInit): UndiciHeadersInit {
  const base: Record<string, string> = {
    'User-Agent': getUserAgent(),
    Authorization: `Discogs token=${token}`,
    Accept: 'application/vnd.discogs.v2.plaintext+json'
  }
  if (extra) {
    if (Array.isArray(extra)) {
      for (const [k, v] of extra) base[k] = v as string
    } else if (extra instanceof Headers) {
      extra.forEach((value, key) => {
        base[key] = value
      })
    } else {
      Object.assign(base, extra)
    }
  }
  return base
}

function noteRateLimitHeaders(res: { headers: { get(name: string): string | null } }) {
  const remainingRaw = res.headers.get('x-discogs-ratelimit-remaining')
  const remaining = remainingRaw ? Number(remainingRaw) : NaN
  if (Number.isFinite(remaining) && remaining <= 5) {
    adaptiveDelayMs = 1500
  } else if (Number.isFinite(remaining) && remaining <= 15) {
    adaptiveDelayMs = 500
  } else {
    adaptiveDelayMs = 0
  }
}

async function requestJson<T>(
  url: string,
  token: string,
  timeoutMs?: number,
  signal?: AbortSignal
): Promise<T> {
  await ensureProxyInitialized()
  if (adaptiveDelayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, adaptiveDelayMs))
  }
  const attempt = () =>
    requestQueue.schedule(async () => {
      const controller = new AbortController()
      if (!signal) currentAbortController = controller
      let abortedByTimeout = false
      const timer = setTimeout(() => {
        abortedByTimeout = true
        controller.abort()
      }, timeoutMs ?? REQUEST_TIMEOUT)
      try {
        const init: RequestInitWithDispatcher = {
          headers: mergeHeaders(token),
          signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
        }
        if (proxyDispatcher) init.dispatcher = proxyDispatcher
        const res = await undiciFetch(url, init)
        noteRateLimitHeaders(res)
        if (res.status === 401 || res.status === 403) throw new Error('DISCOGS_TOKEN_INVALID')
        if (res.status === 429) throw new Error('DISCOGS_RATE_LIMITED')
        if (res.status === 503) throw new Error('DISCOGS_UNAVAILABLE')
        if (res.status === 404) throw new Error('DISCOGS_RELEASE_NOT_FOUND')
        if (!res.ok) throw new Error(`DISCOGS_HTTP_${res.status}`)
        return (await res.json()) as T
      } catch (err: unknown) {
        const error = getJsonObject(err) as ErrorLike | undefined
        const errorName = getString(error?.name)
        const errorCode = getString(error?.code)
        const errorMessage = getString(error?.message)
        if (errorName === 'AbortError') {
          if (abortedByTimeout) throw new Error('DISCOGS_TIMEOUT')
          throw new Error('DISCOGS_ABORTED')
        }
        if (errorCode === 'ECONNRESET' || errorMessage?.includes('fetch failed')) {
          throw new Error('DISCOGS_NETWORK')
        }
        throw err instanceof Error ? err : new Error(String(err))
      } finally {
        clearTimeout(timer)
        if (currentAbortController === controller) currentAbortController = null
      }
    }, signal)
  return withRetry(attempt)
}

async function requestBuffer(
  url: string,
  token: string,
  timeoutMs?: number
): Promise<{ mime: string; buffer: Buffer } | null> {
  await ensureProxyInitialized()
  const attempt = () =>
    requestQueue.schedule(async () => {
      const controller = new AbortController()
      currentAbortController = controller
      let abortedByTimeout = false
      const timer = setTimeout(() => {
        abortedByTimeout = true
        controller.abort()
      }, timeoutMs ?? REQUEST_TIMEOUT)
      try {
        const init: RequestInitWithDispatcher = {
          headers: mergeHeaders(token),
          signal: controller.signal
        }
        if (proxyDispatcher) init.dispatcher = proxyDispatcher
        const res = await undiciFetch(url, init)
        noteRateLimitHeaders(res)
        if (res.status === 404) return null
        if (res.status === 401 || res.status === 403) throw new Error('DISCOGS_TOKEN_INVALID')
        if (res.status === 429) throw new Error('DISCOGS_RATE_LIMITED')
        if (!res.ok) throw new Error(`DISCOGS_HTTP_${res.status}`)
        const mime = res.headers.get('content-type') || 'image/jpeg'
        const arrayBuffer = await res.arrayBuffer()
        return { mime, buffer: Buffer.from(arrayBuffer) }
      } catch (err: unknown) {
        const error = getJsonObject(err) as ErrorLike | undefined
        const errorName = getString(error?.name)
        const errorCode = getString(error?.code)
        const errorMessage = getString(error?.message)
        if (errorName === 'AbortError') {
          if (abortedByTimeout) throw new Error('DISCOGS_TIMEOUT')
          throw new Error('DISCOGS_ABORTED')
        }
        if (errorCode === 'ECONNRESET' || errorMessage?.includes('fetch failed')) {
          throw new Error('DISCOGS_NETWORK')
        }
        throw err instanceof Error ? err : new Error(String(err))
      } finally {
        clearTimeout(timer)
        if (currentAbortController === controller) currentAbortController = null
      }
    })
  return withRetry(attempt)
}

function formatArtistList(artists: unknown): string {
  const list = getJsonObjectArray(artists)
  if (!list.length) return ''
  return list
    .map((entry, index) => {
      const name = stripDiscogsDisambiguation(getString(entry.anv) || getString(entry.name)) || ''
      const join = getString(entry.join) || (index < list.length - 1 ? ', ' : '')
      return `${name}${join}`
    })
    .join('')
    .trim()
}

function computeMatchedFields(result: JsonObject, query: DiscogsSearchQuery): string[] {
  const matched: string[] = []
  const title = normalizeText(getString(result.title))?.toLowerCase()
  const catno = normalizeText(getString(result.catno) || getString(result.catalog_number))
  const barcode = getJsonObjectArray(result.barcode || result.barcodes)
    .map((b) => getString(b) || '')
    .concat(
      Array.isArray(result.barcode)
        ? result.barcode.filter((b): b is string => typeof b === 'string')
        : typeof result.barcode === 'string'
          ? [result.barcode]
          : []
    )
    .map((b) => b.trim())
    .filter(Boolean)
  if (
    query.catalogNumber &&
    catno &&
    catno.replace(/\s+/g, '').toLowerCase() ===
      query.catalogNumber.replace(/\s+/g, '').toLowerCase()
  ) {
    matched.push('catalogNumber')
  }
  if (
    query.barcode &&
    barcode.some((b) => b.replace(/\s+/g, '') === query.barcode!.replace(/\s+/g, ''))
  ) {
    matched.push('barcode')
  }
  if (query.album && title && title.includes(query.album.toLowerCase())) matched.push('album')
  if (query.artist && title && title.includes(query.artist.toLowerCase())) matched.push('artist')
  if (query.title && title && title.includes(query.title.toLowerCase())) matched.push('title')
  return matched
}

function transformSearchResult(
  result: JsonObject,
  query: DiscogsSearchQuery
): IDiscogsMatch | null {
  const id = getNumber(result.id)
  if (id === undefined) return null
  const title = getString(result.title) || ''
  const [artistPart, ...albumParts] = title.split(' - ')
  const artist =
    formatArtistList(result.artists) ||
    (albumParts.length ? stripDiscogsDisambiguation(artistPart) || '' : '')
  const album =
    albumParts.length > 0 ? albumParts.join(' - ').trim() : getString(result.title) || ''
  const matchedFields = computeMatchedFields(result, query)
  let score = getNumber(result.community && getJsonObject(result.community)?.have) || 0
  score = Math.min(100, 40 + matchedFields.length * 15 + Math.min(20, score))
  if (matchedFields.includes('catalogNumber') || matchedFields.includes('barcode')) score = 98
  return {
    releaseId: String(id),
    title: album || title,
    artist,
    album: album || undefined,
    year: getString(result.year),
    country: getString(result.country),
    label: stripDiscogsDisambiguation(
      Array.isArray(result.label) ? getString(result.label[0]) : getString(result.label)
    ),
    catalogNumber: normalizeText(getString(result.catno)),
    styles: Array.isArray(result.style)
      ? result.style.filter((s): s is string => typeof s === 'string')
      : undefined,
    genres: Array.isArray(result.genre)
      ? result.genre.filter((g): g is string => typeof g === 'string')
      : undefined,
    score,
    matchedFields,
    thumbUrl: getString(result.thumb),
    discogsUrl: getString(result.uri)
      ? getString(result.uri)!.startsWith('http')
        ? getString(result.uri)
        : `https://www.discogs.com${getString(result.uri)}`
      : `https://www.discogs.com/release/${id}`,
    format: Array.isArray(result.format)
      ? result.format.filter((f): f is string => typeof f === 'string').join(', ')
      : undefined
  }
}

export async function searchDiscogs(
  payload: IDiscogsSearchPayload,
  signal?: AbortSignal
): Promise<IDiscogsMatch[]> {
  signal?.throwIfAborted()
  const normalized = normalizeDiscogsSearchPayload(payload)
  if (!hasDiscogsSearchTerms(normalized)) throw new Error('DISCOGS_EMPTY_QUERY')
  const token = requireToken()
  const cacheKey = JSON.stringify({
    catalogNumber: normalized.catalogNumber,
    barcode: normalized.barcode,
    artist: normalized.artist,
    album: normalized.album,
    title: normalized.title,
    year: normalized.year,
    label: normalized.label
  })
  const cached = await readCache<IDiscogsMatch[]>('search', cacheKey)
  if (cached) return cached
  const params = buildDiscogsSearchParams(normalized)
  const url = `${DISCOGS_API_BASE}/database/search?${params.toString()}`
  const response = await requestJson<{ results?: unknown[] }>(url, token, undefined, signal)
  const matches = getJsonObjectArray(response?.results)
    .map((item) => transformSearchResult(item, normalized))
    .filter((m): m is IDiscogsMatch => !!m && !!m.releaseId)
  matches.sort((a, b) => b.score - a.score)
  await writeCache('search', cacheKey, SEARCH_CACHE_TTL, matches)
  return matches
}

function findTrackInRelease(
  release: JsonObject,
  wantedTitle?: string
): { position?: string; title?: string; artists?: unknown; index: number; total: number } | null {
  const tracklist = getJsonObjectArray(release.tracklist)
  const playable = tracklist.filter((t) => {
    const type = (getString(t.type_) || getString(t.type) || 'track').toLowerCase()
    return type === 'track' || type === ''
  })
  if (!playable.length) return null
  const normalizedWanted = normalizeText(wantedTitle)?.toLowerCase()
  let bestIndex = 0
  if (normalizedWanted) {
    let bestScore = -1
    playable.forEach((track, index) => {
      const title = normalizeText(getString(track.title))?.toLowerCase() || ''
      let score = 0
      if (title === normalizedWanted) score = 100
      else if (title.includes(normalizedWanted) || normalizedWanted.includes(title)) score = 70
      if (score > bestScore) {
        bestScore = score
        bestIndex = index
      }
    })
  }
  const track = playable[bestIndex]
  return {
    position: getString(track.position),
    title: getString(track.title),
    artists: track.artists,
    index: bestIndex,
    total: playable.length
  }
}

function parseTrackPosition(position?: string): {
  trackNo?: number
  discNo?: number
} {
  if (!position) return {}
  const multi = position.match(/^(\d+)\D+(\d+)$/)
  if (multi) {
    return { discNo: Number(multi[1]), trackNo: Number(multi[2]) }
  }
  const simple = position.match(/(\d+)/)
  if (simple) return { trackNo: Number(simple[1]) }
  return {}
}

async function fetchCoverDataUrl(release: JsonObject, token: string): Promise<string | null> {
  const images = getJsonObjectArray(release.images)
  const primary =
    images.find((img) => (getString(img.type) || '').toLowerCase() === 'primary') || images[0]
  const uri = getString(primary?.uri) || getString(primary?.resource_url)
  if (!uri) return null
  try {
    const cover = await requestBuffer(uri, token, RELEASE_DETAIL_TIMEOUT)
    if (!cover) return null
    return `data:${cover.mime};base64,${cover.buffer.toString('base64')}`
  } catch (err: unknown) {
    if (getErrorCode(err) === 'DISCOGS_ABORTED') throw err
    return null
  }
}

export async function fetchDiscogsSuggestion(
  params: IDiscogsSuggestionParams
): Promise<IDiscogsSuggestionResult> {
  if (!params?.releaseId) throw new Error('DISCOGS_INVALID_PARAMS')
  const ensureNotCancelled = () => {
    if (params.cancelToken?.cancelled) throw new Error('DISCOGS_ABORTED')
  }
  ensureNotCancelled()
  const token = requireToken()
  const cacheKey = `${params.releaseId}:${normalizeText(params.trackTitle) || ''}`
  const cached = await readCache<IDiscogsSuggestionResult>('detail', cacheKey)
  if (cached) return cached
  const url = `${DISCOGS_API_BASE}/releases/${encodeURIComponent(params.releaseId)}`
  const release = await requestJson<JsonObject>(url, token, RELEASE_DETAIL_TIMEOUT)
  ensureNotCancelled()
  const labels = getJsonObjectArray(release.labels)
  const firstLabel = labels[0]
  const catalogNumber =
    normalizeText(getString(firstLabel?.catno)) ||
    normalizeText(
      getJsonObjectArray(release.identifiers)
        .filter((id) => (getString(id.type) || '').toLowerCase().includes('catalog'))
        .map((id) => getString(id.value))
        .find(Boolean)
    )
  const styles = Array.isArray(release.styles)
    ? release.styles.filter((s): s is string => typeof s === 'string')
    : []
  const genres = Array.isArray(release.genres)
    ? release.genres.filter((g): g is string => typeof g === 'string')
    : []
  const track = findTrackInRelease(release, params.trackTitle)
  const positionInfo = parseTrackPosition(track?.position)
  const trackArtist = track?.artists ? formatArtistList(track.artists) : ''
  const releaseArtist = formatArtistList(release.artists)
  const year =
    normalizeText(getString(release.year) || getString(release.released))?.slice(0, 4) || undefined
  const discogsUrl =
    getString(release.uri) ||
    (getString(release.id) ? `https://www.discogs.com/release/${getString(release.id)}` : undefined)
  const suggestion = {
    title: track?.title || undefined,
    artist: trackArtist || releaseArtist || undefined,
    album: getString(release.title),
    albumArtist: releaseArtist || undefined,
    year,
    genre: mapDiscogsStylesToGenre(styles, genres),
    label: stripDiscogsDisambiguation(getString(firstLabel?.name)),
    catalogNumber,
    isrc: undefined,
    trackNo: positionInfo.trackNo,
    trackTotal: track?.total,
    discNo: positionInfo.discNo,
    discTotal: undefined,
    coverDataUrl: await fetchCoverDataUrl(release, token)
  }
  const result: IDiscogsSuggestionResult = {
    suggestion,
    source: {
      releaseId: String(release.id || params.releaseId),
      discogsUrl
    },
    releaseTitle: getString(release.title),
    releaseDate: getString(release.released) || year,
    country: getString(release.country),
    label: suggestion.label,
    catalogNumber,
    styles,
    genres,
    artistCredit: releaseArtist,
    attribution: {
      text: 'Data provided by Discogs',
      url: discogsUrl || 'https://www.discogs.com'
    }
  }
  await writeCache('detail', cacheKey, DETAIL_CACHE_TTL, result)
  return result
}

export async function validateDiscogsUserTokenValue(token: string): Promise<void> {
  const trimmed = typeof token === 'string' ? token.trim() : ''
  if (!trimmed) throw new Error('DISCOGS_TOKEN_MISSING')
  await requestJson<{ id?: number; username?: string }>(
    `${DISCOGS_API_BASE}/oauth/identity`,
    trimmed,
    REQUEST_TIMEOUT
  )
}

/** 没有个人令牌时返回 null。曲库体检只读发行曲目表，不写标签。 */
export async function searchDiscogsReleases(
  album: string,
  artist: string,
  signal?: AbortSignal
): Promise<unknown | null> {
  const token = readConfiguredDiscogsUserToken()
  if (!token) return null
  const params = new URLSearchParams({
    type: 'release',
    release_title: album,
    artist,
    per_page: '5'
  })
  return await requestJson(
    `${DISCOGS_API_BASE}/database/search?${params.toString()}`,
    token,
    undefined,
    signal
  )
}

export async function fetchDiscogsReleaseDocument(
  releaseId: string,
  signal?: AbortSignal
): Promise<unknown | null> {
  const token = readConfiguredDiscogsUserToken()
  if (!token) return null
  return await requestJson(
    `${DISCOGS_API_BASE}/releases/${encodeURIComponent(releaseId)}`,
    token,
    RELEASE_DETAIL_TIMEOUT,
    signal
  )
}

export function cancelDiscogsRequests() {
  requestQueue.clearUnscoped()
  if (currentAbortController) {
    try {
      currentAbortController.abort()
    } catch {}
    currentAbortController = null
  }
}

export function getDiscogsAttributionNote() {
  return {
    text: 'Data provided by Discogs',
    url: 'https://www.discogs.com',
    userAgentHint: `TrackStudio (+${GITHUB_PAGES_URL})`
  }
}
