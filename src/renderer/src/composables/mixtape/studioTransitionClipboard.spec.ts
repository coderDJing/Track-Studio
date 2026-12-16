import { beforeEach, describe, expect, it } from 'vitest'
import type { MixtapeTrack, TimelineTrackLayout } from './types'
import type { TransitionDirectoryRow } from './transitionDirectory'
import {
  canCopyStudioTransition,
  canPasteStudioTransition,
  copiedTransitionClipboard,
  copyStudioTransition,
  planPasteStudioTransition
} from './studioTransitionClipboard'

function makeTrack(id: string, lowEnvelope?: Array<{ sec: number; gain: number }>): MixtapeTrack {
  return {
    id,
    playlistId: 'pl',
    filePath: `/music/${id}.mp3`,
    originPath: `/music/${id}.mp3`,
    title: id,
    artist: '',
    duration: '01:00',
    mixOrder: 1,
    bpm: 128,
    originalBpm: 128,
    durationSec: 60,
    ...(lowEnvelope ? { lowEnvelope } : {})
  } as MixtapeTrack
}

function makeRow(
  outTrack: MixtapeTrack,
  outStart: number,
  inTrack: MixtapeTrack,
  inStart: number,
  start: number,
  end: number
): TransitionDirectoryRow {
  const itemA = { track: outTrack, startSec: outStart, laneIndex: 0 } as TimelineTrackLayout
  const itemB = { track: inTrack, startSec: inStart, laneIndex: 1 } as TimelineTrackLayout
  return {
    start,
    end,
    items: [itemA, itemB],
    compatible: true
  } as TransitionDirectoryRow
}

describe('studioTransitionClipboard', () => {
  beforeEach(() => {
    copiedTransitionClipboard.value = null
  })

  it('copies curves from one transition and scales them onto another transition of different length', () => {
    const a = makeTrack('a', [
      { sec: 0, gain: 1 },
      { sec: 52, gain: 1 },
      { sec: 53, gain: 0.0001 },
      { sec: 60, gain: 0.0001 }
    ])
    const b = makeTrack('b', [
      { sec: 0, gain: 0.0001 },
      { sec: 7, gain: 0.0001 },
      { sec: 8, gain: 1 },
      { sec: 60, gain: 1 }
    ])
    const sourceRow = makeRow(a, 0, b, 44, 44, 60)

    expect(canCopyStudioTransition(sourceRow, () => 60)).toBe(true)
    expect(canPasteStudioTransition(sourceRow, () => 60)).toBe(false)
    expect(copyStudioTransition(sourceRow, () => 60, 'a → b')).toBe(true)
    expect(copiedTransitionClipboard.value?.label).toBe('a → b')

    const c = makeTrack('c')
    const d = makeTrack('d')
    const targetRow = makeRow(c, 0, d, 52, 52, 60)
    expect(canPasteStudioTransition(targetRow, () => 60)).toBe(true)

    const plan = planPasteStudioTransition(targetRow, () => 60)
    expect(plan).not.toBeNull()
    expect(
      plan?.changes.some((change) => change.id === 'c' && change.field === 'lowEnvelope')
    ).toBe(true)
    expect(
      plan?.changes.some((change) => change.id === 'd' && change.field === 'lowEnvelope')
    ).toBe(true)
  })
})
