import { describe, expect, it } from 'vitest'
import { prepareStructureGrid } from './beatGridInput'
import { materializeSections } from './sectionResult'
import { projectStructure, type StructureInputIdentity } from './projection'
import { normalizeSongStructureAnalysis } from '../songStructure'
import { resolvePlaybackSectionRangeResolution } from '../playbackRange'
import type { AnalysisBeatGrid } from './beatGridInput'
import type { MeasuredStructure, SectionKind } from './sectionResult'
import { isProjectedStructure, sameStructureInput } from './resultValidation'
import { createSongBeatGridMapV2FromClips } from '../songBeatGridMapV2'

describe('section projection', () => {
  it('stores FRKB names, migrates earlier v3 names and preserves variants and beats', () => {
    const roles: SectionKind[] = ['intro', 'verse', 'up', 'chorus', 'down', 'bridge', 'outro']
    const sections = roles.map((kind, i) => ({
      kind,
      variant: 2,
      label: kind + '_2',
      theme: 0,
      startBeat: 1 + 4 * i,
      endBeat: 5 + 4 * i,
      drivingPulse: false,
      rhythmicVariation: false,
      risingTexture: false,
      landmarks: [],
      fill: i === 3,
      transitionBeat: i === 3 ? 16 : 0
    }))
    const measured: MeasuredStructure = { mood: 'high', endBeat: 29, sections }
    const grid: AnalysisBeatGrid = {
      beatSeconds: Array.from({ length: 30 }, (_, i) => i / 2),
      playbackOffsetSec: 0,
      firstDownbeatPosition: 1,
      firstBarPosition: 1,
      tempoHundredths: 12000,
      firstBeatMicros: 0,
      firstBeatMs: 0,
      count: 30
    }
    const input: StructureInputIdentity = {
      fileSize: 200,
      fileMtimeMs: 1,
      beatGridSignature: 'test',
      trackTempoHundredths: null,
      timeBasisOffsetMs: 0
    }
    const result = projectStructure(measured, grid, 15, input)
    expect(result.sections.map((s) => s.kind)).toEqual([
      'intro',
      'body',
      'build',
      'lift',
      'breakdown',
      'bridge',
      'outro'
    ])
    expect(result.sections[3]).toMatchObject({ label: 'lift_2', fillStartSec: 7.5, endSec: 8 })
    expect(normalizeSongStructureAnalysis(result)).toBe(result)
    const old = { ...result, sections: result.sections.map((s, i) => ({ ...s, ...sections[i] })) }
    expect(normalizeSongStructureAnalysis(old)).toEqual(result)
    expect(old.sections[3].label).toBe('chorus_2')
    const ranges = (kind: string) =>
      resolvePlaybackSectionRangeResolution(
        {
          enablePlaybackRange: true,
          playbackRangeMode: 'section',
          playbackRangeSectionKinds: [kind]
        },
        old
      )
    expect(ranges('chorus').ranges).toEqual(ranges('lift').ranges)
    expect(ranges('lift').ranges).toEqual([{ startSec: 6, endSec: 8, kinds: ['lift'] }])
    expect(ranges('drop').status).toBe('no-match')
    expect(ranges('groove').status).toBe('no-match')
    expect(
      normalizeSongStructureAnalysis({
        ...old,
        sections: old.sections.map((s) => ({ ...s, label: 'invalid' }))
      })
    ).toBeUndefined()
  })

  it('maps the section and its fill through a tempo change on the playback timeline', () => {
    const map = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0.125, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 10.125, anchorSec: 10.125, bpm: 90, downbeatBeatOffset: 0 }
      ],
      'manual'
    )!
    const grid = prepareStructureGrid(
      { kind: 'timeline', map, timeBasisOffsetMs: 125, trackBpm: 110 },
      40
    )!
    const measured = materializeSections(
      'high',
      [1, 25],
      41,
      [110, 60],
      [23, 0],
      [false, false],
      []
    )
    const input = {
      fileSize: 44000,
      fileMtimeMs: 250,
      beatGridSignature: map.signature,
      trackTempoHundredths: 11000,
      timeBasisOffsetMs: 125
    }
    const result = projectStructure(measured, grid, 40, input)
    expect(result.sections[0]).toMatchObject({
      startSec: 0.125,
      endSec: 12.792,
      fillStartSec: 11.458
    })
    expect(result.sections[1].startSec).toBe(result.sections[0].endSec)
    expect(result.tempoHundredths).toBe(11000)
    expect(isProjectedStructure(JSON.parse(JSON.stringify(result)))).toBe(true)
    expect(sameStructureInput(input, { ...input, timeBasisOffsetMs: 0 })).toBe(false)
    expect(sameStructureInput(input, { ...input, trackTempoHundredths: null })).toBe(false)
  })
})
