import { expect, it } from 'vitest'
import { excludeSimilarTrackSeeds, mergeSimilarTrackMatches } from './similarTrackIdentity'
import type { ISimilarTrackItem } from '../types/globals'

const track = (id?: string, title = 'Track'): ISimilarTrackItem => ({
  id: id || 'track',
  title,
  artist: 'Artist',
  recordingMbid: id,
  sources: ['listenbrainz'],
  score: 1,
  sourceScores: { listenbrainz: 1 }
})

it('merges a matching title without MBID into its only known recording and counts distinct seeds', () => {
  const missing = {
    ...track(undefined, 'Ｔrack'),
    sources: ['lastfm'] as const,
    sourceScores: { lastfm: 100 }
  }
  const [result] = mergeSimilarTrackMatches([
    { track: track('A'), seedKey: 'seed-a' },
    { track: { ...missing, sources: [...missing.sources] }, seedKey: 'seed-a' },
    { track: track('A'), seedKey: 'seed-b' }
  ])
  expect(result?.seedKeys).toEqual(['seed-a', 'seed-b'])
  expect(result?.track).toMatchObject({
    id: 'mbid:a',
    sources: ['listenbrainz', 'lastfm'],
    score: 46
  })
  expect(mergeSimilarTrackMatches([{ track: track('a') }])[0].track.score).toBe(1)
})

it('keeps distinct recordings and does not guess which recording a text-only match refers to', () => {
  const results = mergeSimilarTrackMatches(
    [track('A'), track('B'), track()].map((track) => ({ track }))
  )
  expect(results.map((result) => result.track.recordingMbid)).toEqual(['a', 'b', undefined])
  const eligible = excludeSimilarTrackSeeds([track('A')])
  expect(eligible(track('B'))).toBe(true)
  expect(eligible(track('A', 'Alternate title'))).toBe(false)
  expect(eligible(track())).toBe(false)
})
