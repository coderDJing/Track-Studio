import {
  clearDuplicateCueReviews,
  previewDuplicateCues,
  applyDuplicateCueReview
} from './duplicateCueReview'
import { isLibraryMergeMutationLocked } from '../libraryMerge/runtime'
import { mainFilePathKey } from '../../filePathComparison'
import { isWavAudioFile } from '../../../shared/audioFormats'
import type {
  CollectionHealthRemoveDuplicatesRequest,
  CollectionHealthActionFailure,
  CollectionHealthActionResponse,
  CollectionHealthQualityRequest,
  CollectionHealthCheck,
  CollectionHealthCheckResult,
  CollectionHealthCheckStatus,
  CollectionHealthSnapshot,
  CollectionHealthTrackHit,
  CollectionHealthTrackRef
} from '../../../shared/collectionHealth'
import type { CoreLibraryName } from '../../coreLibraries'
import { requestBackgroundTaskExecution } from '../backgroundOrchestrator'
import { log } from '../../log'
import { resolveAbsoluteFilePath } from '../../libraryCacheDb/pathResolvers'
import { moveFileToRecycleBin } from '../../recycleBinService'
import { invalidatePlaylistViewSnapshotsByPaths } from '../playlistViewSnapshotService'
import { markGlobalSongSearchDirty } from '../globalSongSearch'
import { enumerateLibraryTracks, type LibraryTrack } from './libraryTracks'
import {
  DEFAULT_LOW_BITRATE_KBPS,
  buildAlbumTagsResult,
  buildGenreTagsResult,
  buildLowBitrateResult,
  trackRefKey,
  trackRuntimeKey,
  toTrackHit
} from './fastChecks'
import { buildIncompleteAlbumCheck } from './albumCompleteness'
import { enrichAlbumCompleteness } from './albumCompletenessScan'
import type { IncompleteAlbumDecision } from './albumReleaseMatch'
import { buildDuplicatesResult, updateDuplicateQuality, type DuplicateScan } from './duplicates'
import { QualityScan } from './qualityScan'
import {
  addIgnore,
  addDuplicateMutes,
  ignoreKey,
  isProbeFresh,
  loadAlbumIdentities,
  isAlbumIdentityFresh,
  loadDuplicateMutes,
  loadIgnoreKeys,
  loadIgnoreRows,
  loadProbes,
  loadIntegrity,
  clearIntegrityForRoots,
  isIntegrityFresh,
  pruneIgnores,
  removeIgnore,
  writeProbe,
  writeIntegrity
} from './store'
import { probeAudioOffMainThread, cancelCollectionHealthProbes } from './probeWorker'
import { checkLocalFileIntegrity } from './corruptCheck'
import { buildCorruptCheckResult, type IntegrityState } from './corruptResult'
import { sortFingerprintPair } from './fingerprint'

export type ProbeState = {
  hasCover: boolean | null
  fingerprint: string | null
  failed?: true
}

type Session = {
  requestId: number
  clientToken?: string
  revision: number
  libraryName: CoreLibraryName
  thresholdKbps: number
  tracks: LibraryTrack[]
  trackByRefKey: Map<string, LibraryTrack>
  probeByRuntimeKey: Map<string, ProbeState>
  integrityByRuntimeKey: Map<string, IntegrityState>
  ignoredKeys: Set<string>
  mutedPairs: Set<string>
  pendingRuntimeKeys: string[]
  pendingCursor: number
  integrityPendingRuntimeKeys: string[]
  integrityCursor: number
  listRootKeys: string[]
  running: boolean
  closed: boolean
  emittedAt: number
  emitTimer: NodeJS.Timeout | null
  duplicateScan: DuplicateScan | null
  quality: QualityScan | null
  duplicateGroupFingerprints: Map<string, string[]>
  fastChecks: {
    lowBitrate: CollectionHealthCheckResult
    genreTags: CollectionHealthCheckResult
    albumTags: CollectionHealthCheckResult
    incompleteAlbums: CollectionHealthCheckResult
  } | null
  noCoverResult: CollectionHealthCheckResult | null
  noCoverDirty: boolean
  corruptResult: CollectionHealthCheckResult | null
  corruptDirty: boolean
  incompleteAlbumDecisions: Map<string, IncompleteAlbumDecision>
  albumEnrichAbort: AbortController | null
}

let session: Session | null = null
let requestSequence = 0
let latestSnapshot: CollectionHealthSnapshot | null = null
type SnapshotSender = (
  snapshot: CollectionHealthSnapshot,
  previous: CollectionHealthSnapshot | null
) => void
let snapshotSender: SnapshotSender | null = null

const EMIT_INTERVAL_MS = 250

export const setCollectionHealthSnapshotSender = (sender: SnapshotSender | null) => {
  snapshotSender = sender
}

export const getCollectionHealthSnapshot = (): CollectionHealthSnapshot | null => latestSnapshot

const pendingCount = (current: Session): number =>
  current.tracks.length - current.probeByRuntimeKey.size

const integrityPendingCount = (current: Session): number =>
  current.tracks.length - current.integrityByRuntimeKey.size

const probeStatus = (current: Session): CollectionHealthCheckStatus => {
  if (pendingCount(current) <= 0) return 'ready'
  return 'working'
}

const integrityStatus = (current: Session): CollectionHealthCheckStatus => {
  if (integrityPendingCount(current) <= 0) return 'ready'
  return 'working'
}

const buildCorruptResult = (current: Session): CollectionHealthCheckResult =>
  buildCorruptCheckResult({
    tracks: current.tracks,
    integrityByRuntimeKey: current.integrityByRuntimeKey,
    ignoredKeys: current.ignoredKeys,
    status: integrityStatus(current)
  })

const buildNoCoverResult = (current: Session): CollectionHealthCheckResult => {
  const hits: LibraryTrack[] = []
  const ignoredTracks: CollectionHealthTrackHit[] = []
  let total = 0
  let done = 0
  let failed = 0
  for (const track of current.tracks) {
    if (isWavAudioFile(track.absFilePath)) continue
    total += 1
    const state = current.probeByRuntimeKey.get(trackRuntimeKey(track))
    if (!state) continue
    done += 1
    if (state.failed && state.hasCover === null) failed += 1
    if (state.hasCover !== false) continue
    if (current.ignoredKeys.has(ignoreKey(track.listRoot, track.filePath, 'noCover'))) {
      ignoredTracks.push(toTrackHit(track))
    } else {
      hits.push(track)
    }
  }
  hits.sort((left, right) => left.fileName.localeCompare(right.fileName))
  return {
    status: done === total ? 'ready' : 'working',
    hitCount: hits.length,
    ignoredCount: ignoredTracks.length,
    trackHits: hits.map(toTrackHit),
    ignoredTracks,
    albumGroups: [],
    duplicateGroups: [],
    done,
    total,
    failed
  }
}

const recomputeFastChecks = (current: Session) => {
  current.fastChecks = {
    lowBitrate: buildLowBitrateResult(current.tracks, current.thresholdKbps, current.ignoredKeys),
    genreTags: buildGenreTagsResult(current.tracks),
    albumTags: buildAlbumTagsResult(current.tracks, current.ignoredKeys),
    incompleteAlbums: buildIncompleteAlbumCheck(
      current.tracks,
      current.ignoredKeys,
      current.incompleteAlbumDecisions
    )
  }
}

const recomputeDuplicates = (current: Session) => {
  const fingerprintByRuntimeKey = new Map<string, string>()
  for (const [runtimeKey, state] of current.probeByRuntimeKey) {
    if (state.fingerprint) fingerprintByRuntimeKey.set(runtimeKey, state.fingerprint)
  }
  const scan = buildDuplicatesResult({
    tracks: current.tracks,
    fingerprintByRuntimeKey,
    ignoredKeys: current.ignoredKeys,
    mutedPairs: current.mutedPairs,
    status: probeStatus(current),
    done: current.probeByRuntimeKey.size
  })
  current.duplicateScan = scan
  current.duplicateGroupFingerprints = scan.groupFingerprints
}

const buildEmptyCheck = (status: CollectionHealthCheckStatus): CollectionHealthCheckResult => ({
  status,
  hitCount: 0,
  ignoredCount: 0,
  trackHits: [],
  ignoredTracks: [],
  albumGroups: [],
  duplicateGroups: [],
  done: 0,
  total: 0
})

const buildSnapshot = (current: Session): CollectionHealthSnapshot => {
  if (!current.fastChecks) recomputeFastChecks(current)
  if (current.noCoverDirty || !current.noCoverResult) {
    current.noCoverResult = buildNoCoverResult(current)
    current.noCoverDirty = false
  }
  if (current.corruptDirty || !current.corruptResult) {
    current.corruptResult = buildCorruptResult(current)
    current.corruptDirty = false
  }
  const status = probeStatus(current)
  const duplicates = current.duplicateScan?.result ?? buildEmptyCheck(status)
  const quality = current.quality
  if (quality && duplicates.duplicateGroups.length) {
    duplicates.duplicateGroups = updateDuplicateQuality(
      duplicates.duplicateGroups,
      quality.results,
      quality.failed
    )
  }
  const fast = current.fastChecks as NonNullable<Session['fastChecks']>
  return {
    requestId: current.requestId,
    clientToken: current.clientToken,
    revision: current.revision,
    libraryName: current.libraryName,
    lowBitrateThresholdKbps: current.thresholdKbps,
    scannedAtMs: Date.now(),
    checks: {
      lowBitrate: fast.lowBitrate,
      quality: quality?.snapshot() ?? buildEmptyCheck('ready'),
      corrupt: current.corruptResult,
      noCover: current.noCoverResult,
      albumTags: fast.albumTags,
      incompleteAlbums: fast.incompleteAlbums,
      genreTags: fast.genreTags,
      duplicates: {
        ...duplicates,
        status,
        done: current.probeByRuntimeKey.size,
        total: current.tracks.length,
        failed: [...current.probeByRuntimeKey.values()].filter((state) => state.failed).length
      }
    }
  }
}

const emitNow = (current: Session) => {
  if (current.closed) return
  current.emittedAt = Date.now()
  current.revision += 1
  const snapshot = buildSnapshot(current)
  const previous = latestSnapshot
  latestSnapshot = snapshot
  try {
    snapshotSender?.(snapshot, previous)
  } catch (error) {
    log.error('[collection-health] snapshot send failed', error)
  }
}

const scheduleEmit = (current: Session, force = false) => {
  if (current.closed) return
  if (force) {
    if (current.emitTimer) {
      clearTimeout(current.emitTimer)
      current.emitTimer = null
    }
    emitNow(current)
    return
  }
  const elapsed = Date.now() - current.emittedAt
  if (elapsed >= EMIT_INTERVAL_MS) {
    emitNow(current)
    return
  }
  if (current.emitTimer) return
  current.emitTimer = setTimeout(() => {
    current.emitTimer = null
    emitNow(current)
  }, EMIT_INTERVAL_MS - elapsed)
}

const clearTimers = (current: Session) => {
  if (current.emitTimer) clearTimeout(current.emitTimer)
  current.emitTimer = null
}

const nextPendingTrack = (current: Session): LibraryTrack | null => {
  while (current.pendingCursor < current.pendingRuntimeKeys.length) {
    const runtimeKey = current.pendingRuntimeKeys[current.pendingCursor]
    current.pendingCursor += 1
    if (!current.trackByRefKey.has(runtimeKey)) continue
    if (current.probeByRuntimeKey.has(runtimeKey)) continue
    const track = current.trackByRefKey.get(runtimeKey)
    if (track) return track
  }
  return null
}

const nextIntegrityTrack = (current: Session): LibraryTrack | null => {
  while (current.integrityCursor < current.integrityPendingRuntimeKeys.length) {
    const runtimeKey = current.integrityPendingRuntimeKeys[current.integrityCursor]
    current.integrityCursor += 1
    if (!current.trackByRefKey.has(runtimeKey)) continue
    if (current.integrityByRuntimeKey.has(runtimeKey)) continue
    const track = current.trackByRefKey.get(runtimeKey)
    if (track) return track
  }
  return null
}

const runIntegrityForTrack = async (current: Session, track: LibraryTrack) => {
  const runtimeKey = trackRuntimeKey(track)
  let state: IntegrityState
  let cacheable: boolean
  try {
    const result = await checkLocalFileIntegrity(track.absFilePath, track.size)
    cacheable = result.cacheable
    state = result.ok ? { ok: true } : { ok: false, reason: result.reason }
  } catch (error) {
    if (current.closed) return
    // 工具异常不当作曲目损坏，避免整库黄灯；也不落缓存，下次再检。
    state = { ok: true }
    cacheable = false
    log.error('[collection-health] integrity check failed', {
      filePath: track.absFilePath,
      error: error instanceof Error ? error.message : String(error)
    })
  }
  if (current.closed) return
  if (
    current.trackByRefKey.get(runtimeKey) !== track ||
    current.integrityByRuntimeKey.has(runtimeKey)
  )
    return
  current.integrityByRuntimeKey.set(runtimeKey, state)
  current.corruptDirty = true
  if (cacheable) {
    try {
      writeIntegrity({
        listRoot: track.listRoot,
        filePath: track.filePath,
        size: track.size,
        mtimeMs: track.mtimeMs,
        ok: state.ok,
        reason: state.ok ? null : state.reason || null
      })
    } catch (error) {
      log.error('[collection-health] integrity write failed', error)
    }
  }
  scheduleEmit(current)
}

const runProbeForTrack = async (current: Session, track: LibraryTrack) => {
  const runtimeKey = trackRuntimeKey(track)
  let state: ProbeState
  try {
    const probed = await probeAudioOffMainThread(track.absFilePath)
    state = {
      hasCover: probed.hasCover,
      fingerprint: probed.fingerprint,
      failed: probed.fingerprint ? undefined : true
    }
  } catch (error) {
    if (current.closed) return
    state = { hasCover: null, fingerprint: null, failed: true }
    log.error('[collection-health] probe failed', {
      filePath: track.absFilePath,
      error: error instanceof Error ? error.message : String(error)
    })
  }
  if (current.closed) return
  if (current.trackByRefKey.get(runtimeKey) !== track || current.probeByRuntimeKey.has(runtimeKey))
    return
  current.probeByRuntimeKey.set(runtimeKey, state)
  current.noCoverDirty = true
  current.corruptDirty = true
  try {
    if (!state.failed) {
      writeProbe({
        listRoot: track.listRoot,
        filePath: track.filePath,
        size: track.size,
        mtimeMs: track.mtimeMs,
        hasCover: state.hasCover,
        fingerprint: state.fingerprint
      })
    }
  } catch (error) {
    log.error('[collection-health] probe write failed', error)
  }
  scheduleEmit(current)
}

const runScanBatch = async (current: Session) => {
  if (current.closed || current.running) return
  current.running = true
  current.noCoverDirty = true
  current.corruptDirty = true
  scheduleEmit(current, true)
  try {
    // 先消化指纹探测队列，热缓存时判重可尽快 ready；再跑未缓存的损坏完整解码。
    while (!current.closed) {
      const track = nextPendingTrack(current)
      if (track) {
        await runProbeForTrack(current, track)
        continue
      }
      const integrityTrack = nextIntegrityTrack(current)
      if (integrityTrack) {
        await runIntegrityForTrack(current, integrityTrack)
        continue
      }
      break
    }
  } finally {
    current.running = false
  }
  if (current.closed) return
  recomputeDuplicates(current)
  current.corruptDirty = true
  scheduleEmit(current, true)
  if (pendingCount(current) <= 0 && integrityPendingCount(current) <= 0) finalizeScan(current)
}

let finalizedRequestId = 0
const finalizeScan = (current: Session) => {
  if (finalizedRequestId === current.requestId) return
  finalizedRequestId = current.requestId
  try {
    const aliveKeys = new Set<string>()
    for (const track of current.tracks) {
      for (const check of [
        'lowBitrate',
        'quality',
        'corrupt',
        'noCover',
        'albumTags',
        'incompleteAlbums',
        'duplicates'
      ] as const) {
        aliveKeys.add(ignoreKey(track.listRoot, track.filePath, check))
      }
    }
    pruneIgnores(aliveKeys, current.listRootKeys)
  } catch (error) {
    log.error('[collection-health] ignore prune failed', error)
  }
}

const buildRuntimeTrackMap = (tracks: LibraryTrack[]) => {
  const map = new Map<string, LibraryTrack>()
  for (const track of tracks) map.set(trackRuntimeKey(track), track)
  return map
}

const resolveRef = (current: Session, ref: CollectionHealthTrackRef): LibraryTrack | null => {
  if (!ref || typeof ref.listRoot !== 'string' || typeof ref.filePath !== 'string') return null
  return current.trackByRefKey.get(trackRefKey(ref.listRoot, ref.filePath)) || null
}

export async function startCollectionHealthScan(params: {
  libraryName: CoreLibraryName
  lowBitrateThresholdKbps?: number
  clientToken?: string
  forceCorruptRecheck?: boolean
}): Promise<CollectionHealthSnapshot | null> {
  stopCollectionHealthScan()
  const requestId = ++requestSequence
  const threshold =
    Number.isFinite(params.lowBitrateThresholdKbps) && Number(params.lowBitrateThresholdKbps) > 0
      ? Math.round(Number(params.lowBitrateThresholdKbps))
      : DEFAULT_LOW_BITRATE_KBPS
  const created: Session = {
    requestId,
    clientToken: params.clientToken,
    revision: 0,
    libraryName: params.libraryName,
    thresholdKbps: threshold,
    tracks: [],
    trackByRefKey: new Map(),
    probeByRuntimeKey: new Map(),
    integrityByRuntimeKey: new Map(),
    ignoredKeys: new Set(),
    mutedPairs: new Set(),
    pendingRuntimeKeys: [],
    pendingCursor: 0,
    integrityPendingRuntimeKeys: [],
    integrityCursor: 0,
    listRootKeys: [],
    running: false,
    closed: false,
    emittedAt: 0,
    emitTimer: null,
    duplicateScan: null,
    quality: null,
    duplicateGroupFingerprints: new Map(),
    fastChecks: null,
    noCoverResult: null,
    noCoverDirty: true,
    corruptResult: null,
    corruptDirty: true,
    incompleteAlbumDecisions: new Map(),
    albumEnrichAbort: null
  }
  session = created
  const tracks = await enumerateLibraryTracks(params.libraryName, () => created.closed)
  if (!tracks || created.closed) {
    if (session === created) session = null
    return null
  }
  created.tracks = tracks
  created.trackByRefKey = buildRuntimeTrackMap(tracks)
  created.listRootKeys = [...new Set(tracks.map((track) => track.listRoot))]
  try {
    created.ignoredKeys = loadIgnoreKeys(loadIgnoreRows(created.listRootKeys))
    created.mutedPairs = loadDuplicateMutes()
  } catch (error) {
    log.error('[collection-health] load ignore state failed', error)
  }
  try {
    const probes = loadProbes(created.listRootKeys)
    for (const probe of probes) {
      // 旧版本也会写入读取失败或没有取得指纹的探测记录。
      if (probe.hasCover === null || !probe.fingerprint) continue
      const abs = resolveAbsoluteFilePath(probe.listRoot, probe.filePath)
      if (!abs) continue
      const track = created.trackByRefKey.get(trackRefKey(probe.listRoot, abs))
      if (!track) continue
      if (!isProbeFresh(probe, track.size, track.mtimeMs)) continue
      created.probeByRuntimeKey.set(trackRuntimeKey(track), {
        hasCover: probe.hasCover,
        fingerprint: probe.fingerprint
      })
    }
  } catch (error) {
    log.error('[collection-health] load probes failed', error)
  }
  if (params.forceCorruptRecheck) {
    try {
      clearIntegrityForRoots(created.listRootKeys)
    } catch (error) {
      log.error('[collection-health] clear integrity cache failed', error)
    }
  } else {
    try {
      const rows = loadIntegrity(created.listRootKeys)
      for (const row of rows) {
        const abs = resolveAbsoluteFilePath(row.listRoot, row.filePath)
        if (!abs) continue
        const track = created.trackByRefKey.get(trackRefKey(row.listRoot, abs))
        if (!track) continue
        if (!isIntegrityFresh(row, track.size, track.mtimeMs)) continue
        created.integrityByRuntimeKey.set(
          trackRuntimeKey(track),
          row.ok ? { ok: true } : { ok: false, reason: row.reason || undefined }
        )
      }
    } catch (error) {
      log.error('[collection-health] load integrity failed', error)
    }
  }
  created.pendingRuntimeKeys = tracks
    .map(trackRuntimeKey)
    .filter((runtimeKey) => !created.probeByRuntimeKey.has(runtimeKey))
  created.integrityPendingRuntimeKeys = tracks
    .map(trackRuntimeKey)
    .filter((runtimeKey) => !created.integrityByRuntimeKey.has(runtimeKey))
  if (params.libraryName === 'CuratedLibrary') {
    try {
      const rows = loadAlbumIdentities(created.listRootKeys)
      for (const row of rows) {
        const abs = resolveAbsoluteFilePath(row.listRoot, row.filePath)
        if (!abs) continue
        const track = created.trackByRefKey.get(trackRefKey(row.listRoot, abs))
        if (!track?.albumIdentityPending) continue
        if (!isAlbumIdentityFresh(row, track.size, track.mtimeMs)) continue
        track.albumArtist = row.albumArtist
        track.trackNo = row.trackNo
        track.trackTotal = row.trackTotal
        track.discNo = row.discNo
        track.albumIdentityPending = false
      }
    } catch (error) {
      log.error('[collection-health] load album identity failed', error)
    }
  } else {
    for (const track of created.tracks) track.albumIdentityPending = false
  }
  created.quality = new QualityScan(created.trackByRefKey, created.ignoredKeys, (force) =>
    scheduleEmit(created, force)
  )
  try {
    await created.quality.loadCached(() => created.closed)
  } catch (error) {
    log.error('[collection-health] load quality cache failed', error)
  }
  if (created.closed || session !== created) return null
  recomputeFastChecks(created)
  recomputeDuplicates(created)
  scheduleEmit(created, true)
  if (created.libraryName === 'CuratedLibrary') {
    const abort = new AbortController()
    created.albumEnrichAbort = abort
    void enrichAlbumCompleteness({
      tracks: created.tracks,
      ignoredKeys: created.ignoredKeys,
      signal: abort.signal,
      shouldStop: () => created.closed || session !== created,
      onIdentity: () => {
        if (created.closed || session !== created) return
        recomputeFastChecks(created)
        scheduleEmit(created)
      },
      onDecision: (groupKey, decision) => {
        if (created.closed || session !== created) return
        created.incompleteAlbumDecisions.set(groupKey, decision)
        recomputeFastChecks(created)
        scheduleEmit(created)
      }
    }).catch((error: unknown) => {
      if (created.closed || abort.signal.aborted) return
      log.error('[collection-health] incomplete album lookup failed', error)
    })
  }
  if (created.pendingRuntimeKeys.length > 0 || created.integrityPendingRuntimeKeys.length > 0) {
    requestBackgroundTaskExecution({
      category: 'collection-health',
      trigger: 'collection-health-start',
      immediate: true,
      run: () => runScanBatch(created)
    })
  } else {
    finalizeScan(created)
  }
  return latestSnapshot
}

export function stopCollectionHealthScan(requestId?: number, clientToken?: string): boolean {
  const current = session
  if (!current) return false
  if (typeof requestId === 'number' && current.requestId !== requestId) return false
  if (clientToken !== undefined && current.clientToken !== clientToken) return false
  clearDuplicateCueReviews()
  current.albumEnrichAbort?.abort()
  current.quality?.cancel()
  current.closed = true
  clearTimers(current)
  session = null
  if (latestSnapshot?.requestId === current.requestId) latestSnapshot = null
  cancelCollectionHealthProbes()
  return true
}

const touchSession = (): Session | null => (session && !session.closed ? session : null)

export function controlCollectionHealthQuality(
  params: CollectionHealthQualityRequest
): CollectionHealthSnapshot | null {
  const current = touchSession()
  if (
    !current?.quality ||
    current.requestId !== params.requestId ||
    latestSnapshot?.requestId !== params.requestId
  )
    return null
  if (params.action === 'snapshot') return latestSnapshot
  if (params.action === 'cancel') {
    current.quality.cancel()
  } else {
    const tracks = params.tracks?.map((ref) => resolveRef(current, ref)) ?? current.tracks
    if (!tracks.length || !tracks.every((track): track is LibraryTrack => !!track)) return null
    current.quality.start(tracks, params.action === 'recheck')
  }
  scheduleEmit(current, true)
  return latestSnapshot
}

export function setCollectionHealthIgnore(params: {
  requestId: number
  listRoot: string
  filePath: string
  check: CollectionHealthCheck
  ignored: boolean
}): CollectionHealthSnapshot | null {
  const current = touchSession()
  if (!current || current.requestId !== params.requestId) return null
  const track = resolveRef(current, { listRoot: params.listRoot, filePath: params.filePath })
  if (!track) return null
  try {
    if (params.ignored) addIgnore(track.listRoot, track.filePath, params.check)
    else removeIgnore(track.listRoot, track.filePath, params.check)
  } catch (error) {
    log.error('[collection-health] ignore write failed', error)
    return null
  }
  const key = ignoreKey(track.listRoot, track.filePath, params.check)
  if (params.ignored) current.ignoredKeys.add(key)
  else current.ignoredKeys.delete(key)
  recomputeFastChecks(current)
  current.noCoverDirty = true
  current.corruptDirty = true
  if (params.check === 'duplicates') recomputeDuplicates(current)
  if (params.check === 'quality') current.quality?.invalidate()
  scheduleEmit(current, true)
  return latestSnapshot
}

export function markDuplicateGroupNotDuplicate(params: {
  requestId: number
  groupId: string
}): CollectionHealthSnapshot | null {
  const current = touchSession()
  if (!current || current.requestId !== params.requestId) return null
  const fingerprints = current.duplicateGroupFingerprints.get(params.groupId)
  if (!fingerprints || fingerprints.length < 2) return latestSnapshot
  const pairs: Array<[string, string]> = []
  for (let i = 0; i < fingerprints.length; i += 1) {
    for (let j = i + 1; j < fingerprints.length; j += 1) {
      const [a, b] =
        fingerprints[i] <= fingerprints[j]
          ? [fingerprints[i], fingerprints[j]]
          : [fingerprints[j], fingerprints[i]]
      pairs.push([a, b])
    }
  }
  try {
    addDuplicateMutes(pairs)
  } catch (error) {
    log.error('[collection-health] duplicate mute write failed', error)
    return null
  }
  for (const [a, b] of pairs) current.mutedPairs.add(sortFingerprintPair(a, b))
  recomputeDuplicates(current)
  scheduleEmit(current, true)
  return latestSnapshot
}

const removeTrackFromSession = (current: Session, runtimeKey: string) => {
  const track = current.trackByRefKey.get(runtimeKey)
  current.trackByRefKey.delete(runtimeKey)
  current.probeByRuntimeKey.delete(runtimeKey)
  current.integrityByRuntimeKey.delete(runtimeKey)
  current.quality?.remove(runtimeKey)
  if (!track) return
  current.tracks = current.tracks.filter((item) => item !== track)
}

const moveTracksToRecycleBin = async (
  current: Session,
  refs: CollectionHealthTrackRef[],
  skipTrack?: LibraryTrack,
  verify?: Awaited<ReturnType<typeof applyDuplicateCueReview>>
): Promise<{
  failed: CollectionHealthActionFailure[]
  removed: string[]
  removedPlaylistUuids: string[]
}> => {
  const failed: CollectionHealthActionFailure[] = []
  const removed: string[] = []
  const removedUuids = new Set<string>()
  const listRootByDirCache = new Map<string, string | null>()
  const seen = new Set<string>()
  const recordRemoved = (track: LibraryTrack) => {
    removed.push(track.absFilePath)
    if (track.songListUuid) removedUuids.add(track.songListUuid)
  }
  for (const ref of refs) {
    const track = resolveRef(current, ref)
    if (!track) {
      failed.push({ filePath: ref.filePath, error: 'duplicate-file-changed' })
      continue
    }
    if (track === skipTrack) continue
    const runtimeKey = trackRuntimeKey(track)
    if (seen.has(runtimeKey)) continue
    seen.add(runtimeKey)
    try {
      if (current.closed || isLibraryMergeMutationLocked()) throw Error('expired-scan')
      const result = await moveFileToRecycleBin(track.absFilePath, {
        sourceType: 'unknown',
        listRootByDirCache,
        verifySource: verify ? () => verify(track) : undefined
      })
      if (result.status === 'failed') {
        failed.push({ filePath: track.absFilePath, error: result.error || 'recycle-bin-failed' })
        if (result.destPath) {
          recordRemoved(track)
          removeTrackFromSession(current, runtimeKey)
        }
        continue
      }
      if (verify && result.status === 'skipped') {
        failed.push({ filePath: track.absFilePath, error: 'duplicate-file-changed' })
      } else if (result.status !== 'skipped') {
        recordRemoved(track)
      }
      removeTrackFromSession(current, runtimeKey)
    } catch (error) {
      failed.push({
        filePath: track.absFilePath,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
  if (removed.length > 0) {
    invalidatePlaylistViewSnapshotsByPaths(removed)
    markGlobalSongSearchDirty()
  }
  return { failed, removed, removedPlaylistUuids: [...removedUuids] }
}

function resolveCueMergeGroup(requestId: number, groupId: string, keepFilePath: string) {
  const current = touchSession()
  if (!current || current.requestId !== requestId) throw Error('expired-scan')
  const group = current.duplicateScan?.result.duplicateGroups.find((g) => g.groupId === groupId)
  if (!group) throw Error('invalid-duplicate-group')
  const keepKey = mainFilePathKey(keepFilePath)
  const keep = group.tracks.find((t) => mainFilePathKey(t.filePath) === keepKey)
  if (!keep) throw Error('invalid-keeper')
  const tracks = [keep, ...group.tracks.filter((t) => t !== keep)].map((ref) => {
    const track = resolveRef(current, ref)
    if (!track || mainFilePathKey(track.absFilePath) !== mainFilePathKey(ref.filePath))
      throw Error('duplicate-file-changed')
    return track
  })
  return { current, tracks }
}

const mergingGroups = new Set<string>()

const canReviewGroup = (current: Session, groupId: string) =>
  session === current &&
  !current.closed &&
  !isLibraryMergeMutationLocked() &&
  !!current.duplicateScan?.result.duplicateGroups.some((g) => g.groupId === groupId)

export async function previewDuplicateGroup(
  requestId: number,
  groupId: string,
  keepFilePath: string
) {
  const { current, tracks } = resolveCueMergeGroup(requestId, groupId, keepFilePath)
  if (mergingGroups.has(groupId)) throw Error('duplicate-merge-busy')
  return previewDuplicateCues(groupId, tracks, () => canReviewGroup(current, groupId))
}

export async function removeDuplicateTracks(
  params: CollectionHealthRemoveDuplicatesRequest
): Promise<CollectionHealthActionResponse | null> {
  const { requestId, groupId, keepFilePath, token, choices, discard } = params
  const { current, tracks } = resolveCueMergeGroup(requestId, groupId, keepFilePath)
  const baseline = latestSnapshot
  if (!baseline || baseline.requestId !== requestId) return null
  if (mergingGroups.has(groupId)) throw Error('duplicate-merge-busy')
  mergingGroups.add(groupId)
  try {
    const stillCurrent = () => canReviewGroup(current, groupId)
    const verify = await applyDuplicateCueReview(
      groupId,
      token,
      tracks,
      choices,
      discard,
      stillCurrent
    )
    const refs = tracks.slice(1).map((t) => ({ listRoot: t.listRoot, filePath: t.absFilePath }))
    const { failed, removed, removedPlaylistUuids } = await moveTracksToRecycleBin(
      current,
      refs,
      tracks[0],
      verify
    )
    const removedPayload = removed.length ? { removed, removedPlaylistUuids } : {}
    if (session !== current || current.closed) {
      return { snapshot: baseline, failed, ...removedPayload }
    }
    recomputeFastChecks(current)
    current.noCoverDirty = true
    current.corruptDirty = true
    recomputeDuplicates(current)
    scheduleEmit(current, true)
    return { snapshot: latestSnapshot ?? baseline, failed, ...removedPayload }
  } finally {
    mergingGroups.delete(groupId)
  }
}
/** 任意检查项下的单曲移入回收站：先移文件，再把曲目从会话中摘除并重算。 */
export async function removeCollectionHealthTracks(params: {
  requestId: number
  tracks: CollectionHealthTrackRef[]
}): Promise<CollectionHealthActionResponse | null> {
  const current = touchSession()
  if (!current || current.requestId !== params.requestId) return null
  const { failed, removed, removedPlaylistUuids } = await moveTracksToRecycleBin(
    current,
    params.tracks
  )
  recomputeFastChecks(current)
  current.noCoverDirty = true
  current.corruptDirty = true
  recomputeDuplicates(current)
  scheduleEmit(current, true)
  if (!latestSnapshot) return null
  return {
    snapshot: latestSnapshot,
    failed,
    ...(removed.length ? { removed, removedPlaylistUuids } : {})
  }
}

/** 动作模块改完磁盘/标签后调用：曲目对象已就地更新，这里只负责重算与广播。 */
export function notifyCollectionHealthTracksChanged(
  requestId: number
): CollectionHealthSnapshot | null {
  const current = touchSession()
  if (!current || current.requestId !== requestId) return null
  current.quality?.refreshRows()
  recomputeFastChecks(current)
  current.noCoverDirty = true
  current.corruptDirty = true
  recomputeDuplicates(current)
  scheduleEmit(current, true)
  return latestSnapshot
}

/** 封面写入或撤销后，就地改探测结果，避免整库重扫。 */
export function markCollectionHealthCovers(
  requestId: number,
  refs: CollectionHealthTrackRef[],
  hasCover: boolean
): CollectionHealthSnapshot | null {
  const current = touchSession()
  if (!current || current.requestId !== requestId) return null
  const seen = new Set<string>()
  for (const ref of refs) {
    const track = resolveRef(current, ref)
    if (!track) continue
    const runtimeKey = trackRuntimeKey(track)
    if (seen.has(runtimeKey)) continue
    seen.add(runtimeKey)
    const previous = current.probeByRuntimeKey.get(runtimeKey)
    const fingerprint = previous?.fingerprint ?? null
    current.probeByRuntimeKey.set(runtimeKey, {
      hasCover,
      fingerprint,
      failed: fingerprint ? undefined : true
    })
    if (!fingerprint) continue
    try {
      writeProbe({
        listRoot: track.listRoot,
        filePath: track.filePath,
        size: track.size,
        mtimeMs: track.mtimeMs,
        hasCover,
        fingerprint
      })
    } catch (error) {
      log.error('[collection-health] cover probe update failed', error)
    }
  }
  current.noCoverDirty = true
  current.corruptDirty = true
  scheduleEmit(current, true)
  return latestSnapshot
}

/** 供动作模块复用：按“歌单根 + 绝对路径”从当前会话定位曲目。 */
export function resolveCollectionHealthTrack(
  requestId: number,
  ref: CollectionHealthTrackRef
): LibraryTrack | null {
  const current = touchSession()
  if (!current || current.requestId !== requestId) return null
  return resolveRef(current, ref)
}

export const __collectionHealthTest = {
  buildSnapshot
}
