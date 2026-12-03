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
  CollectionHealthDropCoversRequest,
  CollectionHealthMetadataUpdate,
  CollectionHealthTrackRef
} from '../../../shared/collectionHealth'
import { log } from '../../log'
import {
  getAcoustIdKeyStatus,
  hasEffectiveAcoustIdLookup,
  matchTrackWithAcoustId
} from '../acoustId'
import { readTrackMetadata, updateTrackMetadata } from '../metadataEditor'
import { fetchMusicBrainzSuggestion, searchMusicBrainz } from '../musicBrainz'
import type { LibraryTrack } from './libraryTracks'
import { markCollectionHealthCovers, resolveCollectionHealthTrack } from './scan'

type CancelToken = { cancelled: boolean }

let activeToken: CancelToken | null = null

const isCancelledCode = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error || '')
  return message === 'MUSICBRAINZ_ABORTED' || message === 'ACOUSTID_ABORTED'
}

export function cancelCollectionHealthCoverOp(): void {
  if (activeToken) activeToken.cancelled = true
}

const beginCoverOp = (): CancelToken => {
  if (activeToken) activeToken.cancelled = true
  const token: CancelToken = { cancelled: false }
  activeToken = token
  return token
}

const isCoverDataUrl = (value: string): boolean =>
  value.startsWith('data:image/') && value.includes(';base64,') && value.length < 3_000_000

const coverMiss = (
  track: LibraryTrack,
  reason: CollectionHealthCoverMissReason,
  detail?: { title?: string | null; artist?: string | null } | null
): CollectionHealthCoverMiss => ({
  listRoot: track.listRoot,
  filePath: track.filePath,
  displayName: detail?.title?.trim() || track.title || track.fileName,
  artist: detail?.artist?.trim() || track.artist || '',
  reason
})

const summarizeError = (error: unknown): string => {
  if (error instanceof Error && error.message.trim()) return error.message.trim()
  const text = String(error ?? '').trim()
  return text || 'UNKNOWN'
}

const preservePayload = (
  filePath: string,
  detail: NonNullable<Awaited<ReturnType<typeof readTrackMetadata>>>,
  cover: { coverDataUrl?: string; dropCover?: boolean }
): ITrackMetadataUpdatePayload => ({
  filePath,
  title: detail.title,
  artist: detail.artist,
  album: detail.album,
  albumArtist: detail.albumArtist,
  trackNo: detail.trackNo,
  trackTotal: detail.trackTotal,
  discNo: detail.discNo,
  discTotal: detail.discTotal,
  year: detail.year,
  genre: detail.genre,
  composer: detail.composer,
  lyricist: detail.lyricist,
  label: detail.label,
  isrc: detail.isrc,
  comment: detail.comment,
  lyrics: detail.lyrics,
  coverDataUrl: cover.coverDataUrl,
  dropCover: cover.dropCover
})

const resolveTargets = (requestId: number, refs: CollectionHealthTrackRef[]) => {
  const seen = new Set<string>()
  const targets: NonNullable<ReturnType<typeof resolveCollectionHealthTrack>>[] = []
  for (const ref of refs) {
    const track = resolveCollectionHealthTrack(requestId, ref)
    if (!track) continue
    const key = `${track.listRoot}\u0000${track.filePath}`
    if (seen.has(key)) continue
    seen.add(key)
    targets.push(track)
  }
  return targets
}

/**
 * 只查找封面，不写文件。声纹匹配优先；没有 AcoustID 密钥或声纹无结果时，再用标题和艺人搜索。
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
    if (!resolveCollectionHealthTrack(params.requestId, track)) token.cancelled = true
    return token.cancelled
  }

  for (const track of targets) {
    if (stopped(track)) break
    try {
      if (isWavAudioFile(track.absFilePath)) {
        misses.push(coverMiss(track, 'wav'))
        continue
      }
      const detail = await readTrackMetadata(track.absFilePath)
      if (stopped(track)) break
      if (!detail) {
        misses.push(coverMiss(track, 'failed'))
        continue
      }
      let recordingId = ''
      let releaseId: string | undefined
      let method: CollectionHealthCoverProposal['method'] = 'search'
      let releaseTitle = ''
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
        if (!title && !artist) {
          misses.push(coverMiss(track, 'unmatched', detail))
          continue
        }
        const matches = await searchMusicBrainz({
          filePath: track.absFilePath,
          title: title || undefined,
          artist: artist || undefined,
          durationSeconds: detail.durationSeconds
        })
        if (stopped(track)) break
        const first = matches[0]
        if (!first?.recordingId) {
          misses.push(coverMiss(track, 'unmatched', detail))
          continue
        }
        recordingId = first.recordingId
        releaseId = first.releaseId
        releaseTitle = first.releaseTitle || ''
        method = 'search'
      }
      if (stopped(track)) break
      const suggestion = await fetchMusicBrainzSuggestion({
        recordingId,
        releaseId,
        allowFallback: true,
        cancelToken: token
      })
      if (stopped(track)) break
      const coverDataUrl = suggestion.suggestion.coverDataUrl || ''
      if (!isCoverDataUrl(coverDataUrl)) {
        misses.push(coverMiss(track, 'unmatched', detail))
        continue
      }
      proposals.push({
        listRoot: track.listRoot,
        filePath: track.filePath,
        absolutePath: track.absFilePath,
        displayName: detail.title?.trim() || track.title || track.fileName,
        artist: detail.artist?.trim() || track.artist || '',
        method,
        releaseTitle: suggestion.releaseTitle || releaseTitle,
        coverDataUrl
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

const writeCoverChange = async (
  requestId: number,
  refs: Array<CollectionHealthTrackRef & { coverDataUrl?: string }>,
  dropCover: boolean,
  onProgress?: (done: number, total: number) => void
): Promise<CollectionHealthActionResponse | null> => {
  const targets = resolveTargets(requestId, refs)
  if (!targets.length) return null
  const coverByKey = new Map(
    refs.map((ref) => [`${ref.listRoot}\u0000${ref.filePath}`, ref.coverDataUrl || ''])
  )
  const failed: CollectionHealthActionFailure[] = []
  const updates: CollectionHealthMetadataUpdate[] = []
  const changed: CollectionHealthTrackRef[] = []
  const total = targets.length
  let done = 0
  onProgress?.(0, total)
  for (const track of targets) {
    try {
      if (isWavAudioFile(track.absFilePath)) {
        failed.push({ filePath: track.absFilePath, error: 'WAV_COVER_UNSUPPORTED' })
        continue
      }
      const detail = await readTrackMetadata(track.absFilePath)
      if (!detail) {
        failed.push({ filePath: track.absFilePath, error: 'READ_FAILED' })
        continue
      }
      const coverDataUrl = coverByKey.get(`${track.listRoot}\u0000${track.filePath}`) || ''
      if (!dropCover && !isCoverDataUrl(coverDataUrl)) {
        failed.push({ filePath: track.absFilePath, error: 'COVER_INVALID' })
        continue
      }
      const result = await updateTrackMetadata(
        preservePayload(
          track.absFilePath,
          detail,
          dropCover ? { dropCover: true } : { coverDataUrl }
        )
      )
      updates.push({ song: result.songInfo, oldFilePath: result.renamedFrom })
      changed.push({ listRoot: track.listRoot, filePath: track.filePath })
    } catch (error) {
      failed.push({ filePath: track.absFilePath, error: summarizeError(error) })
      log.error('[collection-health] cover write failed', {
        filePath: track.absFilePath,
        error: summarizeError(error)
      })
    } finally {
      done += 1
      onProgress?.(done, total)
    }
  }
  const snapshot = markCollectionHealthCovers(requestId, changed, !dropCover)
  if (!snapshot) return null
  return { snapshot, failed, updates, applied: changed }
}

export async function applyCollectionHealthCovers(
  params: CollectionHealthApplyCoversRequest,
  onProgress?: (done: number, total: number) => void
): Promise<CollectionHealthActionResponse | null> {
  return await writeCoverChange(params.requestId, params.covers, false, onProgress)
}

export async function dropCollectionHealthCovers(
  params: CollectionHealthDropCoversRequest,
  onProgress?: (done: number, total: number) => void
): Promise<CollectionHealthActionResponse | null> {
  return await writeCoverChange(params.requestId, params.tracks, true, onProgress)
}
