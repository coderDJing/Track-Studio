import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ITrackMetadataDetail } from '../../types/globals'
import { normalizeMetadataFillThresholds } from '../../shared/metadataFillConfidence'
import { chooseMetadataFillCandidate } from './metadataFillCandidate'

const mocks = vi.hoisted(() => ({
  matchTrackWithAcoustId: vi.fn(),
  searchMusicBrainz: vi.fn(),
  fetchMusicBrainzSuggestion: vi.fn(),
  searchDiscogs: vi.fn(),
  fetchDiscogsSuggestion: vi.fn(),
  getDiscogsTokenStatus: vi.fn()
}))

vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('./acoustId', () => ({ matchTrackWithAcoustId: mocks.matchTrackWithAcoustId }))
vi.mock('./musicBrainz', () => ({
  searchMusicBrainz: mocks.searchMusicBrainz,
  fetchMusicBrainzSuggestion: mocks.fetchMusicBrainzSuggestion
}))
vi.mock('./discogs', () => ({
  searchDiscogs: mocks.searchDiscogs,
  fetchDiscogsSuggestion: mocks.fetchDiscogsSuggestion,
  getDiscogsTokenStatus: mocks.getDiscogsTokenStatus
}))

const detail: ITrackMetadataDetail = {
  filePath: '/music/midnight.flac',
  fileName: 'midnight.flac',
  fileExtension: '.flac',
  title: 'Midnight',
  artist: 'DJ Nova',
  durationSeconds: 200
}

const thresholds = normalizeMetadataFillThresholds(undefined, undefined)
const measure = async <T>(_stage: string, run: () => Promise<T>) => run()

function fingerprintMatch(title: string) {
  return {
    recordingId: 'fp',
    title,
    artist: 'DJ Nova',
    durationSeconds: 200,
    score: 99,
    matchedFields: ['fingerprint', 'duration'],
    source: 'acoustid' as const,
    acoustIdScore: 0.99
  }
}

describe('chooseMetadataFillCandidate', () => {
  beforeEach(() => {
    mocks.matchTrackWithAcoustId.mockReset()
    mocks.searchMusicBrainz.mockReset()
    mocks.fetchMusicBrainzSuggestion.mockReset()
    mocks.searchDiscogs.mockReset()
    mocks.fetchDiscogsSuggestion.mockReset()
    mocks.getDiscogsTokenStatus.mockReset()
    mocks.getDiscogsTokenStatus.mockReturnValue({ hasToken: false })
    mocks.fetchMusicBrainzSuggestion.mockResolvedValue({
      suggestion: { title: 'Midnight', artist: 'DJ Nova', genre: 'House' }
    })
  })

  it('stops after a high-confidence fingerprint and does not search the other sources', async () => {
    mocks.matchTrackWithAcoustId.mockResolvedValue([fingerprintMatch('Midnight')])
    const result = await chooseMetadataFillCandidate({
      detail,
      thresholds,
      preference: 'acoustid',
      cancelToken: { cancelled: false },
      fingerprintState: { disabledCode: null },
      measure
    })
    expect(result.kind).toBe('chosen')
    if (result.kind !== 'chosen') return
    expect(result.choice.source).toBe('acoustid')
    expect(result.choice.observation.acoustIdScore).toBe(0.99)
    expect(mocks.searchMusicBrainz).not.toHaveBeenCalled()
    expect(mocks.searchDiscogs).not.toHaveBeenCalled()
    expect(mocks.fetchMusicBrainzSuggestion).toHaveBeenCalledOnce()
  })

  it('keeps searching when the fingerprint title disagrees and prefers the closer text match', async () => {
    mocks.matchTrackWithAcoustId.mockResolvedValue([fingerprintMatch('Other Song')])
    mocks.searchMusicBrainz.mockResolvedValue([
      {
        recordingId: 'mb',
        title: 'Midnight',
        artist: 'DJ Nova',
        durationSeconds: 200,
        score: 80,
        matchedFields: ['title', 'artist', 'duration'],
        source: 'search'
      }
    ])
    const result = await chooseMetadataFillCandidate({
      detail,
      thresholds,
      preference: 'acoustid',
      cancelToken: { cancelled: false },
      fingerprintState: { disabledCode: null },
      measure
    })
    expect(result.kind).toBe('chosen')
    if (result.kind !== 'chosen') return
    expect(result.choice.source).toBe('musicbrainz')
    expect(result.choice.match.recordingId).toBe('mb')
    expect(mocks.fetchMusicBrainzSuggestion).toHaveBeenCalledOnce()
  })

  it('does not call Discogs without a token', async () => {
    mocks.matchTrackWithAcoustId.mockResolvedValue([fingerprintMatch('Other Song')])
    mocks.searchMusicBrainz.mockResolvedValue([
      {
        recordingId: 'mb',
        title: 'Other Song',
        artist: 'DJ Nova',
        durationSeconds: 200,
        score: 40,
        matchedFields: ['artist'],
        source: 'search'
      }
    ])
    await chooseMetadataFillCandidate({
      detail,
      thresholds,
      preference: 'acoustid',
      cancelToken: { cancelled: false },
      fingerprintState: { disabledCode: null },
      measure
    })
    expect(mocks.searchDiscogs).not.toHaveBeenCalled()
  })

  it('uses Discogs when its tags agree more closely than the other sources', async () => {
    mocks.getDiscogsTokenStatus.mockReturnValue({ hasToken: true })
    mocks.matchTrackWithAcoustId.mockResolvedValue([
      { ...fingerprintMatch('Other Song'), artist: 'Someone Else', durationSeconds: 400 }
    ])
    mocks.searchMusicBrainz.mockResolvedValue([
      {
        recordingId: 'mb',
        title: 'Other Song',
        artist: 'Someone Else',
        durationSeconds: 200,
        score: 40,
        matchedFields: [],
        source: 'search'
      }
    ])
    mocks.searchDiscogs.mockResolvedValue([
      {
        releaseId: '77',
        title: 'Some Release',
        artist: 'DJ Nova',
        album: 'Some Release',
        score: 70,
        matchedFields: ['artist']
      }
    ])
    mocks.fetchDiscogsSuggestion.mockResolvedValue({
      suggestion: { title: 'Midnight', artist: 'DJ Nova', label: 'Anjunabeats' }
    })
    const result = await chooseMetadataFillCandidate({
      detail,
      thresholds,
      preference: 'acoustid',
      cancelToken: { cancelled: false },
      fingerprintState: { disabledCode: null },
      measure
    })
    expect(mocks.searchDiscogs).toHaveBeenCalledOnce()
    expect(result.kind).toBe('chosen')
    if (result.kind !== 'chosen') return
    expect(result.choice.source).toBe('discogs')
    expect(result.choice.suggestion.label).toBe('Anjunabeats')
    expect(mocks.fetchDiscogsSuggestion).toHaveBeenCalledOnce()
  })

  it('remembers a missing AcoustID key and still completes from MusicBrainz', async () => {
    mocks.matchTrackWithAcoustId.mockRejectedValue(new Error('ACOUSTID_USER_KEY_MISSING'))
    mocks.searchMusicBrainz.mockResolvedValue([
      {
        recordingId: 'mb',
        title: 'Midnight',
        artist: 'DJ Nova',
        durationSeconds: 200,
        score: 90,
        matchedFields: ['title', 'artist'],
        source: 'search'
      }
    ])
    const fingerprintState = { disabledCode: null as string | null }
    const result = await chooseMetadataFillCandidate({
      detail,
      thresholds,
      preference: 'acoustid',
      cancelToken: { cancelled: false },
      fingerprintState,
      measure
    })
    expect(fingerprintState.disabledCode).toBe('ACOUSTID_USER_KEY_MISSING')
    expect(result.kind).toBe('chosen')
    if (result.kind === 'chosen') expect(result.choice.source).toBe('musicbrainz')
  })

  it('returns cancelled before any lookup when the batch was already cancelled', async () => {
    const result = await chooseMetadataFillCandidate({
      detail,
      thresholds,
      preference: 'acoustid',
      cancelToken: { cancelled: true },
      fingerprintState: { disabledCode: null },
      measure
    })
    expect(result).toEqual({ kind: 'cancelled' })
    expect(mocks.matchTrackWithAcoustId).not.toHaveBeenCalled()
  })
})
