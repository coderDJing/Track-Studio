import { describe, expect, it } from 'vitest'
import type { ResolvedSongStructureSection } from '@shared/songStructureTimeline'
import { projectDetailPhrasesToViewport } from './horizontalBrowseDetailPhraseRail'

const sampleSections: ResolvedSongStructureSection[] = [
  {
    key: 'intro-0-0',
    kind: 'intro',
    name: 'Intro',
    startSec: 0,
    endSec: 16,
    fillStartSec: 12,
    confidence: 0.72
  },
  {
    key: 'build-16-1',
    kind: 'build',
    name: 'Build 1',
    startSec: 16,
    endSec: 32,
    fillStartSec: 28,
    confidence: 0.8
  },
  {
    key: 'drop-32-2',
    kind: 'drop',
    name: 'Drop 1',
    startSec: 32,
    endSec: 64,
    fillStartSec: null,
    confidence: 0.9
  }
]

describe('projectDetailPhrasesToViewport', () => {
  it('clips segments crossing viewport edges so sticky labels anchor to left edge', () => {
    const result = projectDetailPhrasesToViewport({
      sections: sampleSections,
      viewportStartSec: 10,
      viewportDurationSec: 20
    })

    expect(result.segments).toHaveLength(2)

    const intro = result.segments[0]
    expect(intro.name).toBe('Intro')
    expect(intro.leftPct).toBeCloseTo(0)
    expect(intro.widthPct).toBeCloseTo(30)
    expect(intro.clippedLeft).toBe(true)
    expect(intro.clippedRight).toBe(false)
    expect(intro.active).toBe(false)
    expect(intro.fillLeftPct).toBeCloseTo((2 / 6) * 100)
    expect(intro.fillWidthPct).toBeCloseTo((4 / 6) * 100)
    expect(intro.fillClippedLeft).toBe(false)

    const build = result.segments[1]
    expect(build.name).toBe('Build 1')
    expect(build.leftPct).toBeCloseTo(30)
    expect(build.widthPct).toBeCloseTo(70)
    expect(build.clippedLeft).toBe(false)
    expect(build.clippedRight).toBe(true)
    // Playhead at 10 + 20 * 0.5 = 20s -> inside Build 1 (16..32)
    expect(build.active).toBe(true)
    expect(build.fillLeftPct).toBeCloseTo((12 / 14) * 100)
    expect(build.fillWidthPct).toBeCloseTo((2 / 14) * 100)

    expect(result.boundaries).toEqual([
      {
        key: 'intro-0-0-fill',
        kind: 'intro',
        markerType: 'fill',
        leftPct: 10
      },
      {
        key: 'build-16-1-fill',
        kind: 'build',
        markerType: 'fill',
        leftPct: 90
      },
      {
        key: 'build-16-1-start',
        kind: 'build',
        markerType: 'section',
        leftPct: 30
      }
    ])
  })

  it('handles negative leading timeline padding without emitting a boundary at 0s', () => {
    const result = projectDetailPhrasesToViewport({
      sections: sampleSections,
      viewportStartSec: -4,
      viewportDurationSec: 16
    })

    expect(result.segments).toHaveLength(1)
    expect(result.segments[0].leftPct).toBeCloseTo(25)
    expect(result.segments[0].widthPct).toBeCloseTo(75)
    expect(result.segments[0].clippedLeft).toBe(false)
    expect(result.segments[0].clippedRight).toBe(true)
    // 0s is index 0 startSec -> skipped; 12s is at viewportEndSec -> skipped
    expect(result.boundaries).toEqual([])
  })

  it('marks fillClippedLeft when viewport begins inside a fill region', () => {
    const result = projectDetailPhrasesToViewport({
      sections: sampleSections,
      viewportStartSec: 13,
      viewportDurationSec: 10
    })

    const intro = result.segments[0]
    expect(intro.fillLeftPct).toBeCloseTo(0)
    expect(intro.fillWidthPct).toBeCloseTo(100)
    expect(intro.fillClippedLeft).toBe(true)
  })
})
