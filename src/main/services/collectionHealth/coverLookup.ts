import { createHash } from 'node:crypto'
import type { ITrackMetadataUpdatePayload } from '../../../types/globals'
import { isWavAudioFile } from '../../../shared/audioFormats'
import type {
  CollectionHealthAcoustIdStatus,
  CollectionHealthActionFailure,
  CollectionHealthActionResponse,
  CollectionHealthApplyCoversRequest,
  CollectionHealthCoverMiss,
  CollectionHealthCoverMissReason,
  CollectionHealthCoverPreviewRequest,
  CollectionHealthCoverPreviewResponse,
  CollectionHealthCoverProposal,
  CollectionHealthCoverUndoRef,
  CollectionHealthDropCoversRequest,
  CollectionHealthMetadataUpdate,
  CollectionHealthTrackRef
} from '../../../shared/collectionHealth'
import { mainFilePathKey } from '../../filePathComparison'
import { log } from '../../log'
import {
  getAcoustIdKeyStatus,
  hasEffectiveAcoustIdLookup,
  matchTrackWithAcoustId
} from '../acoustId'
import {
  cancelDiscogsRequests,
  fetchDiscogsSuggestion,
  getDiscogsTokenStatus,
  hasDiscogsSearchTerms,
  searchDiscogs
} from '../discogs'
import { isLibraryMergeMutationLocked } from '../libraryMerge/runtime'
import { readTrackMetadataForEdit, updateTrackMetadata } from '../metadataEditor'
import { fetchMusicBrainzSuggestion, searchMusicBrainz } from '../musicBrainz'
import { sameFileRevision } from '../trackFileRevision'
import type { LibraryTrack } from './libraryTracks'
import {
  getCollectionHealthSnapshot,
  markCollectionHealthCovers,
  resolveCollectionHealthTrack
} from './scan'

type CancelToken = { cancelled: boolean }

let activeToken: CancelToken | null = null
let coverWriteActive = false

const isCancelledCode = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error || '')
  return (
    message === 'MUSICBRAINZ_ABORTED' ||
    message === 'ACOUSTID_ABORTED' ||
    message === 'DISCOGS_ABORTED'
  )
}

/**
 * Only accept an unambiguous Discogs release for auto cover preview.
 * Catalog/barcode unique hits match batch auto-fill; title/artist needs a single
 * confident artist + album/title match (more conservative than MusicBrainz first-hit).
 */
const pickUniqueDiscogsCoverMatch = (
  matches: Array<{
    releaseId: string
    score: number
    matchedFields?: string[]
    title?: string
  }>
): { releaseId: string; title?: string } | null => {
  if (!Array.isArray(matches) || matches.length === 0) return null
  const strong = matches.filter(
    (m) => m.matchedFields?.includes('catalogNumber') || m.matchedFields?.includes('barcode')
  )
  if (strong.length === 1) return strong[0]
  if (strong.length > 1) return null
  if (matches.length !== 1) return null
  const only = matches[0]
  const fields = only.matchedFields || []
  const hasArtist = fields.includes('artist')
  const hasRelease = fields.includes('album') || fields.includes('title')
  if (hasArtist && hasRelease) return only
  return null
}

export function cancelCollectionHealthCoverOp(): void {
  if (activeToken) activeToken.cancelled = true
  cancelDiscogsRequests()
}

const beginCoverOp = (): CancelToken => {
  if (activeToken) activeToken.cancelled = true
  const token: CancelToken = { cancelled: false }
  activeToken = token
  return token
}

const isCoverDataUrl = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.startsWith('data:image/') &&
  value.includes(';base64,') &&
  value.length < 3_000_000

const coverDigest = (dataUrl: string): string =>
  createHash('sha256')
    .update(Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'))
    .digest('hex')

const coverMiss = (
  track: LibraryTrack,
  reason: CollectionHealthCoverMissReason,
  detail?: { title?: string | null; artist?: string | null } | null
): CollectionHealthCoverMiss => ({
  listRoot: track.listRoot,
  filePath: track.absFilePath,
  displayName: detail?.title?.trim() || track.title || track.fileName,
  artist: detail?.artist?.trim() || track.artist || '',
  reason
})

const summarizeError = (error: unknown): string => {
  if (error instanceof Error && error.message.trim()) return error.message.trim()
  const text = String(error ?? '').trim()
  return text || 'UNKNOWN'
}

const resolveTargets = (requestId: number, refs: CollectionHealthTrackRef[]) => {
  const seen = new Set<string>()
  const targets: NonNullable<ReturnType<typeof resolveCollectionHealthTrack>>[] = []
  for (const ref of refs) {
    const track = resolveCollectionHealthTrack(requestId, ref)
    if (!track) continue
    const key = mainFilePathKey(track.absFilePath)
    if (seen.has(key)) continue
    seen.add(key)
    targets.push(track)
  }
  return targets
}

/**
 * 只查找封面，不写文件。声纹匹配优先；没有 AcoustID 密钥或声纹无结果时，再用 MusicBrainz
 * 标题/艺人搜索；两者都拿不到封面时，若已配置 Discogs 令牌，再按碟片编号/条码或唯一艺人+专辑命中兜底。
 */
export async function previewCollectionHealthCovers(
  params: CollectionHealthCoverPreviewRequest,
  onProgress?: (done: number, total: number) => void
): Promise<CollectionHealthCoverPreviewResponse | null> {
  const targets = resolveTargets(params.requestId, params.tracks)
  if (!targets.length) return null
  const token = beginCoverOp()
  const proposals: CollectionHealthCoverProposal[] = []
  const misses: CollectionHealthCoverMiss[] = []
  const keyStatus = getAcoustIdKeyStatus()
  let fingerprintEnabled = hasEffectiveAcoustIdLookup()
  let acoustIdStatus: CollectionHealthAcoustIdStatus = !keyStatus.hasAppKey
    ? 'unavailable'
    : keyStatus.hasUserKey
      ? 'ready'
      : 'missing'
  const total = targets.length
  let done = 0
  onProgress?.(0, total)
  const stopped = (track: LibraryTrack) => {
    const current = resolveCollectionHealthTrack(params.requestId, {
      listRoot: track.listRoot,
      filePath: track.absFilePath
    })
    if (current !== track) token.cancelled = true
    return token.cancelled
  }

  for (const track of targets) {
    if (stopped(track)) break
    try {
      if (isWavAudioFile(track.absFilePath)) {
        misses.push(coverMiss(track, 'wav'))
        continue
      }
      const detail = await readTrackMetadataForEdit(track.absFilePath)
      if (stopped(track)) break
      if (!detail?.editRevision) {
        misses.push(coverMiss(track, 'failed'))
        continue
      }
      if (detail.coverCount || detail.cover) {
        misses.push(coverMiss(track, 'covered', detail))
        continue
      }
      let recordingId = ''
      let releaseId: string | undefined
      let method: CollectionHealthCoverProposal['method'] = 'search'
      let releaseTitle = ''
      let coverDataUrl = ''
      if (fingerprintEnabled) {
        try {
          const matches = await matchTrackWithAcoustId({
            filePath: track.absFilePath,
            durationSeconds: detail.durationSeconds
          })
          const first = matches[0]
          if (first?.recordingId) {
            recordingId = first.recordingId
            releaseId = first.releaseId
            releaseTitle = first.releaseTitle || ''
            method = 'fingerprint'
          }
        } catch (error) {
          if (isCancelledCode(error)) token.cancelled = true
          if (stopped(track)) break
          const code = summarizeError(error)
          if (
            code === 'ACOUSTID_CLIENT_MISSING' ||
            code === 'ACOUSTID_USER_KEY_MISSING' ||
            code === 'ACOUSTID_USER_KEY_INVALID' ||
            code === 'ACOUSTID_APP_KEY_MISSING' ||
            code === 'ACOUSTID_CHROMAPRINT_UNAVAILABLE' ||
            code === 'ACOUSTID_CLIENT_INVALID'
          ) {
            fingerprintEnabled = false
            if (code === 'ACOUSTID_USER_KEY_INVALID' || code === 'ACOUSTID_CLIENT_INVALID') {
              acoustIdStatus = 'invalid'
            } else if (code === 'ACOUSTID_USER_KEY_MISSING' || code === 'ACOUSTID_CLIENT_MISSING') {
              if (acoustIdStatus === 'ready') acoustIdStatus = 'missing'
            } else if (acoustIdStatus === 'ready') {
              acoustIdStatus = 'unavailable'
            }
          }
        }
      }
      if (stopped(track)) break
      if (!recordingId) {
        const title = detail.title?.trim() || ''
        const artist = detail.artist?.trim() || ''
        if (title || artist) {
          const matches = await searchMusicBrainz({
            filePath: track.absFilePath,
            title: title || undefined,
            artist: artist || undefined,
            durationSeconds: detail.durationSeconds
          })
          if (stopped(track)) break
          const first = matches[0]
          if (first?.recordingId) {
            recordingId = first.recordingId
            releaseId = first.releaseId
            releaseTitle = first.releaseTitle || ''
            method = 'search'
          }
        }
      }
      if (stopped(track)) break
      if (recordingId) {
        try {
          const suggestion = await fetchMusicBrainzSuggestion({
            recordingId,
            releaseId,
            allowFallback: true,
            cancelToken: token
          })
          if (stopped(track)) break
          coverDataUrl = suggestion.suggestion.coverDataUrl || ''
          if (isCoverDataUrl(coverDataUrl)) {
            releaseTitle = suggestion.releaseTitle || releaseTitle
          } else {
            coverDataUrl = ''
          }
        } catch (error) {
          if (isCancelledCode(error)) token.cancelled = true
          if (stopped(track)) break
          coverDataUrl = ''
        }
      }
      if (stopped(track)) break
      if (!isCoverDataUrl(coverDataUrl) && getDiscogsTokenStatus().hasToken) {
        const discogsQuery = {
          catalogNumber: detail.catalogNumber,
          artist: detail.artist,
          album: detail.album,
          title: detail.title,
          year: detail.year,
          label: detail.label
        }
        if (hasDiscogsSearchTerms(discogsQuery)) {
          try {
            const discogsMatches = await searchDiscogs({
              filePath: track.absFilePath,
              ...discogsQuery
            })
            if (stopped(track)) break
            const unique = pickUniqueDiscogsCoverMatch(discogsMatches)
            if (unique?.releaseId) {
              const discogsSuggestion = await fetchDiscogsSuggestion({
                releaseId: unique.releaseId,
                trackTitle: detail.title,
                cancelToken: token
              })
              if (stopped(track)) break
              const discogsCover = discogsSuggestion.suggestion.coverDataUrl || ''
              if (isCoverDataUrl(discogsCover)) {
                coverDataUrl = discogsCover
                releaseTitle = discogsSuggestion.releaseTitle || unique.title || releaseTitle
                // Keep fingerprint when AcoustID already identified the track; Discogs only supplied art.
                if (method !== 'fingerprint') method = 'search'
              }
            }
          } catch (error) {
            if (isCancelledCode(error)) token.cancelled = true
            if (stopped(track)) break
            // Discogs is a fallback; soft-fail into unmatched below.
          }
        }
      }
      if (!isCoverDataUrl(coverDataUrl)) {
        misses.push(coverMiss(track, 'unmatched', detail))
        continue
      }
      proposals.push({
        listRoot: track.listRoot,
        filePath: track.absFilePath,
        absolutePath: track.absFilePath,
        displayName: detail.title?.trim() || track.title || track.fileName,
        artist: detail.artist?.trim() || track.artist || '',
        method,
        releaseTitle,
        coverDataUrl,
        sourceRevision: detail.editRevision
      })
    } catch (error) {
      if (isCancelledCode(error)) token.cancelled = true
      if (stopped(track)) break
      misses.push(coverMiss(track, 'failed'))
      log.error('[collection-health] cover preview failed', {
        filePath: track.absFilePath,
        error: summarizeError(error)
      })
    } finally {
      done += 1
      onProgress?.(Math.min(done, total), total)
    }
  }

  if (activeToken === token) activeToken = null
  return {
    cancelled: token.cancelled,
    proposals,
    misses,
    unmatched: misses.filter((item) => item.reason === 'unmatched').length,
    failed: misses.filter((item) => item.reason === 'failed').length,
    skippedWav: misses.filter((item) => item.reason === 'wav').length,
    acoustIdStatus
  }
}

type CoverWrite = CollectionHealthApplyCoversRequest['covers'][number]
type CoverWriteBatch =
  { covers: CoverWrite[]; undo?: never } | { undo: CollectionHealthCoverUndoRef[]; covers?: never }

const writeCoverChange = async (
  requestId: number,
  batch: CoverWriteBatch,
  onProgress?: (done: number, total: number) => void
): Promise<CollectionHealthActionResponse | null> => {
  const baseline = getCollectionHealthSnapshot()
  const refs = batch.covers ?? batch.undo
  if (
    !refs.length ||
    baseline?.requestId !== requestId ||
    coverWriteActive ||
    isLibraryMergeMutationLocked()
  ) {
    return null
  }
  const failed: CollectionHealthActionFailure[] = []
  const updates: CollectionHealthMetadataUpdate[] = []
  const changed: CollectionHealthTrackRef[] = []
  const receipts: CollectionHealthCoverUndoRef[] = []
  const seen = new Set<string>()
  const total = refs.length
  let done = 0
  coverWriteActive = true
  try {
    onProgress?.(0, total)
    for (const ref of refs) {
      const fail = (error: string) => failed.push({ filePath: ref.filePath, error })
      try {
        const track = resolveCollectionHealthTrack(requestId, ref)
        if (!track || isLibraryMergeMutationLocked()) {
          fail('REVIEW_CHANGED')
          continue
        }
        const filePath = track.absFilePath
        const key = mainFilePathKey(filePath)
        if (seen.has(key)) continue
        seen.add(key)
        if (isWavAudioFile(filePath)) {
          fail('WAV_COVER_UNSUPPORTED')
          continue
        }
        const detail = await readTrackMetadataForEdit(filePath)
        if (
          isLibraryMergeMutationLocked() ||
          resolveCollectionHealthTrack(requestId, ref) !== track
        ) {
          fail('REVIEW_CHANGED')
          continue
        }
        const editRevision = detail?.editRevision
        if (!editRevision) {
          fail('READ_FAILED')
          continue
        }
        const payload: ITrackMetadataUpdatePayload = { filePath, editRevision }
        if (batch.covers && 'coverDataUrl' in ref) {
          if (!isCoverDataUrl(ref.coverDataUrl)) {
            fail('COVER_INVALID')
            continue
          }
          if (!ref.sourceRevision || !sameFileRevision(editRevision, ref.sourceRevision)) {
            fail('METADATA_FILE_CHANGED')
            continue
          }
          if (detail.coverCount || detail.cover) {
            fail('COVER_ALREADY_PRESENT')
            continue
          }
          payload.coverDataUrl = ref.coverDataUrl
        } else if (batch.undo && 'coverDigest' in ref) {
          const cover = detail.cover?.dataUrl
          if (detail.coverCount !== 1 || !cover || coverDigest(cover) !== ref.coverDigest) {
            fail('COVER_CHANGED')
            continue
          }
          payload.dropCover = true
        } else {
          fail('COVER_INVALID')
          continue
        }
        const result = await updateTrackMetadata(payload)
        updates.push({ song: result.songInfo, oldFilePath: result.renamedFrom })
        const trackRef = { listRoot: track.listRoot, filePath }
        changed.push(trackRef)
        const writtenCover = result.detail.cover?.dataUrl
        if (batch.covers && writtenCover) {
          receipts.push({ ...trackRef, coverDigest: coverDigest(writtenCover) })
        }
      } catch (error) {
        const code = summarizeError(error)
        const missing = (error as NodeJS.ErrnoException)?.code === 'ENOENT'
        fail(missing ? 'METADATA_FILE_CHANGED' : code)
        if (code !== 'METADATA_FILE_CHANGED' && !missing) {
          log.error('[collection-health] cover write failed', {
            filePath: ref.filePath,
            error: code
          })
        }
      } finally {
        done += 1
        onProgress?.(done, total)
      }
    }
    const snapshot = changed.length
      ? markCollectionHealthCovers(requestId, changed, !!batch.covers)
      : getCollectionHealthSnapshot()
    return {
      snapshot: snapshot?.requestId === requestId ? snapshot : baseline,
      failed,
      updates,
      applied: changed,
      coverUndo: receipts
    }
  } finally {
    coverWriteActive = false
  }
}

export async function applyCollectionHealthCovers(
  params: CollectionHealthApplyCoversRequest,
  onProgress?: (done: number, total: number) => void
): Promise<CollectionHealthActionResponse | null> {
  return await writeCoverChange(params.requestId, { covers: params.covers }, onProgress)
}

export async function dropCollectionHealthCovers(
  params: CollectionHealthDropCoversRequest,
  onProgress?: (done: number, total: number) => void
): Promise<CollectionHealthActionResponse | null> {
  return await writeCoverChange(params.requestId, { undo: params.tracks }, onProgress)
}
