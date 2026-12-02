import { describe, expect, it } from 'vitest'
import { changedReviewFields, planVersionReview } from './metadataVersionReview'

function plan(local: string, candidate: string, disambiguation?: string, fileName = local) {
  return planVersionReview(
    { fileName, filePath: 'a.flac', fileExtension: '.flac', title: local, artist: 'Artist' },
    { title: candidate, genre: 'House', artist: 'Artist' },
    {
      title: candidate,
      artist: 'Artist',
      recordingId: 'id',
      score: 100,
      matchedFields: [],
      disambiguation
    },
    { size: 12, mtimeMs: 24 }
  )
}

describe('DJ version review', () => {
  it('holds explicit version conflicts from tags or filenames and only offers changed fields', () => {
    for (const title of ['Track (Extended Mix)', 'Track']) {
      const result = plan(title, 'Track (Radio Edit)', undefined, 'Track (Extended Mix)')
      expect(result.review?.localVersion).toBe('Extended Mix')
      expect(result.review?.candidateVersion).toBe('Radio Edit')
      expect(changedReviewFields(result.review!)).toEqual(['title', 'genre'])
    }
  })
  it('recognizes a conflicting recording disambiguation even with a plain online title', () => {
    expect(plan('Track [Radio Edit]', 'Track', 'Extended Mix').review?.candidateTitle).toBe(
      'Track (Extended Mix)'
    )
  })
  it('reviews a version conflict even when the other annotations agree', () => {
    expect(
      plan('Track (Extended Mix) (Clean)', 'Track (Radio Edit) (Clean)').review?.localVersion
    ).toBe('Extended Mix')
    expect(
      plan('Track (Extended Mix)', 'Track (Clean)', 'Radio Edit').review?.candidateVersion
    ).toBe('Radio Edit')
  })
  it('preserves local titles when the candidate omits the version', () => {
    expect(plan('Track (Extended Mix)', 'Track')).toEqual({ fillEmptyOnly: true })
    expect(plan('Track (Extended Mix)', 'Track', 'Extended Version')).toEqual({
      preserveTitle: true
    })
  })
  it('avoids review for compatible descriptors, shared labels and unqualified track names', () => {
    expect(plan('Track (Extended Mix)', 'Track (Instrumental)').review).toBeUndefined()
    expect(plan('Track - Radio Edit', 'Track (Radio Version)').review).toBeUndefined()
    expect(plan('Radio Silence', 'Radio Silence (Extended Mix)')).toEqual({})
  })
  it('distinguishes named remixes, without treating an unspecified remixer as a conflict', () => {
    expect(plan('Track (Ada Remix)', 'Track (Finn Remix)').review).toBeDefined()
    expect(plan('Track (Ada Remix)', 'Track (Remix)').review).toBeUndefined()
  })
})
