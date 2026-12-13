import { describe, it, expect } from 'vitest'
import { sampleRepeatChange } from './studioSampleRepeat'
import { hasSampleAdjustments, resetSampleAdjustments } from './useSampleClipMenu'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { reverseArrangementChange } from './arrangementMove'
const sample: MixtapeSampleClip = {
  id: 'sample',
  trackId: 't',
  kind: 'full',
  startSec: 8,
  sourceStartSec: 2,
  sourceEndSec: 4.5,
  gainDb: -2,
  fadeInSec: 0.3
}
describe('sample repeat gesture', () => {
  it('appends independently editable clips as one undo step', () => {
    const edits = sampleRepeatChange(sample, 9, 2.5, 1, 3)
    expect(edits.samples.map((s) => s.after?.startSec)).toEqual([10.5, 13, 15.5])
    expect(new Set(edits.samples.map((s) => s.id)).size).toBe(3)
    for (const { after } of edits.samples) {
      expect(after).toMatchObject({ gainDb: -2, fadeInSec: 0.3, laneIndex: 9 })
      expect(after?.followOffsetSec).toBeUndefined()
    }
    expect(reverseArrangementChange(edits).samples.every((s) => s.after === null)).toBe(true)
  })
  it('preserves links relative to the song start and does not extend a cancelled drag', () => {
    const linked = { ...sample, followOffsetSec: 2 }
    expect(
      sampleRepeatChange(linked, 3, 2.5, 6, 2).samples.map((s) => s.after?.followOffsetSec)
    ).toEqual([4.5, 7])
    expect(sampleRepeatChange(sample, 0, 2.5, 6, 0).samples).toEqual([])
  })
  it('detects and resets sample gain, pitch, and fade adjustments', () => {
    const clean: MixtapeSampleClip = {
      id: 'clean',
      trackId: 't',
      kind: 'full',
      startSec: 0,
      sourceStartSec: 0,
      sourceEndSec: 4,
      gainDb: 0
    }
    expect(hasSampleAdjustments(clean)).toBe(false)
    const edited: MixtapeSampleClip = {
      ...clean,
      gainDb: -3,
      pitchSemitones: 2,
      fadeInSec: 0.5,
      fadeOutSec: 0.4,
      fadeInBend: 0.2,
      fadeOutBend: -0.2
    }
    expect(hasSampleAdjustments(edited)).toBe(true)
    const reset = resetSampleAdjustments(edited)
    expect(hasSampleAdjustments(reset)).toBe(false)
    expect(reset.gainDb).toBe(0)
    expect(reset.pitchSemitones).toBeUndefined()
    expect(reset.fadeInSec).toBeUndefined()
    expect(reset.fadeOutSec).toBeUndefined()
    expect(reset.fadeInBend).toBeUndefined()
    expect(reset.fadeOutBend).toBeUndefined()
  })
})
