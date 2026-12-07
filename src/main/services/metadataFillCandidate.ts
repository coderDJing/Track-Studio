import { log } from '../log'
import type {
  IDiscogsMatch,
  IMusicBrainzMatch,
  IMusicBrainzSuggestion,
  ITrackMetadataDetail
} from '../../types/globals'
import { buildMetadataSearchQuery } from '../../shared/filenameMetadata'
import { matchTrackWithAcoustId } from './acoustId'
import { fetchMusicBrainzSuggestion, searchMusicBrainz } from './musicBrainz'
import { fetchDiscogsSuggestion, getDiscogsTokenStatus, searchDiscogs } from './discogs'
import {
  metadataFillSourceOrder,
  preferMetadataFillCandidate,
  scoreMetadataFill,
  shouldStopMetadataFillSearch,
  type MetadataFillObservation,
  type MetadataFillSource,
  type MetadataFillThresholds
} from '../../shared/metadataFillConfidence'

export type MetadataFillMeasure = <T>(stage: string, run: () => Promise<T>) => Promise<T>

export interface MetadataFillChoice {
  source: MetadataFillSource
  method: 'fingerprint' | 'search'
  suggestion: IMusicBrainzSuggestion
  match: IMusicBrainzMatch
  observation: MetadataFillObservation
}

export type MetadataFillChoiceResult =
  | { kind: 'chosen'; choice: MetadataFillChoice }
  | { kind: 'none'; queried: boolean }
  | { kind: 'error'; messageCode: string; messageDetail?: string }
  | { kind: 'cancelled' }

type Preview = {
  source: MetadataFillSource
  method: 'fingerprint' | 'search'
  percent: number
  observation: MetadataFillObservation
  mbMatch?: IMusicBrainzMatch
  discogsMatch?: IDiscogsMatch
}

const FINGERPRINT_DISABLE_CODES = new Set([
  'ACOUSTID_CLIENT_MISSING',
  'ACOUSTID_USER_KEY_MISSING',
  'ACOUSTID_APP_KEY_MISSING',
  'ACOUSTID_CHROMAPRINT_UNAVAILABLE',
  'ACOUSTID_CLIENT_INVALID',
  'ACOUSTID_USER_KEY_INVALID'
])

function clean(value?: string | null) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function errorText(err: unknown) {
  if (err instanceof Error && err.message.trim()) return err.message.trim()
  if (typeof err === 'string' && err.trim()) return err.trim()
  return 'UNKNOWN'
}

function isCancelledError(err: unknown) {
  const code = errorText(err)
  return code === 'MUSICBRAINZ_ABORTED' || code === 'ACOUSTID_ABORTED' || code === 'DISCOGS_ABORTED'
}

function yearFromDate(value?: string) {
  return value?.match(/\d{4}/)?.[0]
}

export function observationFromDetail(detail: ITrackMetadataDetail): MetadataFillObservation {
  return {
    title: detail.title,
    artist: detail.artist,
    album: detail.album,
    albumArtist: detail.albumArtist,
    year: detail.year,
    genre: detail.genre,
    label: detail.label,
    catalogNumber: detail.catalogNumber,
    isrc: detail.isrc,
    trackNo: detail.trackNo,
    trackTotal: detail.trackTotal,
    discNo: detail.discNo,
    discTotal: detail.discTotal,
    durationSeconds: detail.durationSeconds,
    hasCover: !!detail.cover?.dataUrl
  }
}

function observationFromMusicBrainzMatch(match: IMusicBrainzMatch): MetadataFillObservation {
  return {
    title: match.title,
    artist: match.artist,
    album: match.releaseTitle,
    year: yearFromDate(match.releaseDate),
    isrc: match.isrc,
    durationSeconds: match.durationSeconds,
    acoustIdScore: match.source === 'acoustid' ? match.acoustIdScore : undefined
  }
}

function observationFromDiscogsMatch(match: IDiscogsMatch): MetadataFillObservation {
  // 搜索命中的标题多半是发行版名。曲目标题要等发行版详情，预览阶段不把它当成曲名。
  return {
    artist: match.artist,
    album: match.album || match.title,
    year: match.year,
    label: match.label,
    catalogNumber: match.catalogNumber,
    genre: match.genres?.[0] || match.styles?.[0]
  }
}

function mergeSuggestion(
  base: MetadataFillObservation,
  suggestion: IMusicBrainzSuggestion
): MetadataFillObservation {
  return {
    ...base,
    title: clean(suggestion.title) ?? base.title,
    artist: clean(suggestion.artist) ?? base.artist,
    album: clean(suggestion.album) ?? base.album,
    albumArtist: clean(suggestion.albumArtist),
    year: clean(suggestion.year) ?? base.year,
    genre: clean(suggestion.genre) ?? base.genre,
    label: clean(suggestion.label) ?? base.label,
    catalogNumber: clean(suggestion.catalogNumber) ?? base.catalogNumber,
    isrc: clean(suggestion.isrc) ?? base.isrc,
    trackNo: suggestion.trackNo,
    trackTotal: suggestion.trackTotal,
    discNo: suggestion.discNo,
    discTotal: suggestion.discTotal
  }
}

function searchTerms(detail: ITrackMetadataDetail) {
  return buildMetadataSearchQuery(detail)
}

function bestPreview<T>(
  items: T[],
  source: MetadataFillSource,
  toObservation: (item: T) => MetadataFillObservation,
  local: MetadataFillObservation,
  thresholds: MetadataFillThresholds
) {
  let best: { item: T; percent: number; observation: MetadataFillObservation } | null = null
  for (const item of items) {
    const observation = toObservation(item)
    const preview = scoreMetadataFill(
      local,
      source === 'discogs' && clean(local.title) && !clean(observation.title)
        ? { ...observation, title: '\u0000' }
        : observation,
      thresholds
    )
    if (!Object.keys(preview.fields).length) continue
    if (!best || preview.percent > best.percent) {
      best = { item, percent: preview.percent, observation }
    }
  }
  return best
}

function reviewMatchFromDiscogs(
  match: IDiscogsMatch,
  suggestion: IMusicBrainzSuggestion
): IMusicBrainzMatch {
  return {
    recordingId: match.releaseId,
    title: clean(suggestion.title) || match.album || match.title,
    artist: clean(suggestion.artist) || match.artist,
    releaseId: match.releaseId,
    releaseTitle: match.album || match.title,
    releaseDate: match.year,
    country: match.country,
    score: match.score,
    matchedFields: match.matchedFields,
    source: 'search'
  }
}

export async function chooseMetadataFillCandidate(options: {
  detail: ITrackMetadataDetail
  thresholds: MetadataFillThresholds
  preference: MetadataFillSource
  cancelToken: { cancelled: boolean }
  fingerprintState: { disabledCode: string | null }
  measure: MetadataFillMeasure
}): Promise<MetadataFillChoiceResult> {
  const { detail, thresholds, preference, cancelToken, fingerprintState, measure } = options
  const local = observationFromDetail(detail)
  const search = searchTerms(detail)
  const tried: MetadataFillSource[] = []
  const unavailable: MetadataFillSource[] = []
  let best: Preview | null = null
  let queried = false

  for (const source of metadataFillSourceOrder(preference)) {
    if (cancelToken.cancelled) return { kind: 'cancelled' }
    if (
      shouldStopMetadataFillSearch({
        tried,
        unavailable,
        preference,
        bestPercent: best?.percent ?? null,
        autoPercent: thresholds.autoPercent
      })
    ) {
      break
    }

    if (source === 'acoustid') {
      if (fingerprintState.disabledCode) {
        unavailable.push('acoustid')
        continue
      }
      try {
        const matches = await measure('acoustid-match', () =>
          matchTrackWithAcoustId({
            filePath: detail.filePath,
            durationSeconds: detail.durationSeconds
          })
        )
        queried = true
        tried.push('acoustid')
        const picked = bestPreview(
          matches || [],
          'acoustid',
          observationFromMusicBrainzMatch,
          local,
          thresholds
        )
        if (picked) {
          best = preferMetadataFillCandidate(
            best,
            {
              source: 'acoustid',
              method: 'fingerprint',
              percent: picked.percent,
              observation: picked.observation,
              mbMatch: picked.item
            },
            preference
          )
        }
      } catch (err: unknown) {
        if (isCancelledError(err) || cancelToken.cancelled) return { kind: 'cancelled' }
        const code = errorText(err)
        if (FINGERPRINT_DISABLE_CODES.has(code)) fingerprintState.disabledCode = code
      }
      continue
    }

    if (source === 'musicbrainz') {
      const payload = search.payload
      if (!payload) {
        unavailable.push('musicbrainz')
        continue
      }
      try {
        const matches = await measure('musicbrainz-search', () => searchMusicBrainz(payload))
        queried = true
        tried.push('musicbrainz')
        const picked = bestPreview(
          matches || [],
          'musicbrainz',
          observationFromMusicBrainzMatch,
          local,
          thresholds
        )
        if (picked) {
          best = preferMetadataFillCandidate(
            best,
            {
              source: 'musicbrainz',
              method: 'search',
              percent: picked.percent,
              observation: picked.observation,
              mbMatch: picked.item
            },
            preference
          )
        }
      } catch (err: unknown) {
        if (isCancelledError(err) || cancelToken.cancelled) return { kind: 'cancelled' }
        log.error('[metadata-auto] musicbrainz search failed', {
          filePath: detail.filePath,
          error: errorText(err)
        })
        if (!best) {
          return { kind: 'error', messageCode: 'SEARCH_FAILED', messageDetail: errorText(err) }
        }
        tried.push('musicbrainz')
      }
      continue
    }

    if (!getDiscogsTokenStatus().hasToken) {
      unavailable.push('discogs')
      continue
    }
    try {
      const matches = await measure('discogs-search', () =>
        searchDiscogs({
          filePath: detail.filePath,
          title: search.payload?.title,
          artist: search.payload?.artist,
          album: detail.album,
          year: detail.year,
          label: detail.label,
          catalogNumber: detail.catalogNumber
        })
      )
      queried = true
      tried.push('discogs')
      const picked = bestPreview(
        Array.isArray(matches) ? matches : [],
        'discogs',
        observationFromDiscogsMatch,
        local,
        thresholds
      )
      if (picked) {
        best = preferMetadataFillCandidate(
          best,
          {
            source: 'discogs',
            method: 'search',
            percent: picked.percent,
            observation: picked.observation,
            discogsMatch: picked.item
          },
          preference
        )
      }
    } catch (err: unknown) {
      if (isCancelledError(err) || cancelToken.cancelled) return { kind: 'cancelled' }
      tried.push('discogs')
    }
  }

  if (cancelToken.cancelled) return { kind: 'cancelled' }
  if (!best) return { kind: 'none', queried }
  const chosen = best

  try {
    const suggestion = chosen.discogsMatch
      ? (
          await measure('discogs-suggest', () =>
            fetchDiscogsSuggestion({
              releaseId: chosen.discogsMatch!.releaseId,
              trackTitle: search.payload?.title || detail.title,
              cancelToken
            })
          )
        ).suggestion
      : (
          await measure('fetch-suggestion', () =>
            fetchMusicBrainzSuggestion({
              recordingId: chosen.mbMatch!.recordingId,
              releaseId: chosen.mbMatch!.releaseId,
              allowFallback: true,
              cancelToken
            })
          )
        ).suggestion
    if (cancelToken.cancelled) return { kind: 'cancelled' }
    const merged = mergeSuggestion(chosen.observation, suggestion)
    const match = chosen.mbMatch ?? reviewMatchFromDiscogs(chosen.discogsMatch!, suggestion)
    return {
      kind: 'chosen',
      choice: {
        source: chosen.source,
        method: chosen.method,
        suggestion,
        match,
        observation: merged
      }
    }
  } catch (err: unknown) {
    if (isCancelledError(err) || cancelToken.cancelled) return { kind: 'cancelled' }
    log.error('[metadata-auto] fetch suggestion failed', {
      filePath: detail.filePath,
      error: errorText(err)
    })
    return { kind: 'error', messageCode: 'SUGGESTION_FAILED', messageDetail: errorText(err) }
  }
}
