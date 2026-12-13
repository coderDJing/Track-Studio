// Adapted from ClubCraft crates/core/src/mix.rs at 9afec47.
// Copyright (c) 2026 the ClubCraft contributors. MIT license, see THIRD_PARTY_NOTICES.md.
import type { HandoffLane, TransitionRange } from './transitionPresets'
import type { MixtapeGainPoint } from './types'

type PresetParam = HandoffLane | 'volume'
type Keyframe = readonly [fraction: number, value: number, leadBeats?: number]
export type ClubCraftPresetLane = {
  param: PresetParam
  side: 'outgoing' | 'incoming'
  points: readonly Keyframe[]
}

export type StemMixPreset = 'stemBlend' | 'stemCrossfadeAll' | 'stemSwap' | 'stemFull'
export type ClubCraftMixPreset = 'bassSwap' | StemMixPreset
export type StudioTransitionPreset = 'crossfade' | 'low' | 'mid' | 'high' | ClubCraftMixPreset
export function isStemMixPreset(preset: StudioTransitionPreset): preset is StemMixPreset {
  return (
    preset === 'stemBlend' ||
    preset === 'stemCrossfadeAll' ||
    preset === 'stemSwap' ||
    preset === 'stemFull'
  )
}
export type PresetBeatClock = { beatAt: (sec: number) => number; timeAt: (beat: number) => number }

const lanes: Record<ClubCraftMixPreset, readonly ClubCraftPresetLane[]> = {
  bassSwap: [
    {
      param: 'low',
      side: 'incoming',
      points: [
        [0, 0],
        [0.5, 0, 0.01],
        [0.5, 0.5]
      ]
    },
    {
      param: 'low',
      side: 'outgoing',
      points: [
        [0, 0.5],
        [0.5, 0.5, 0.01],
        [0.5, 0]
      ]
    },
    {
      param: 'volume',
      side: 'incoming',
      points: [
        [0, 0],
        [0.25, 0.8],
        [0.5, 1]
      ]
    },
    {
      param: 'volume',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.5, 1],
        [1, 0]
      ]
    },
    {
      param: 'high',
      side: 'outgoing',
      points: [
        [0, 0.5],
        [1, 0.2]
      ]
    }
  ],
  stemBlend: [
    { param: 'volume', side: 'incoming', points: [[0, 1]] },
    {
      param: 'drums',
      side: 'incoming',
      points: [
        [0, 0],
        [0.25, 1]
      ]
    },
    {
      param: 'bass',
      side: 'incoming',
      points: [
        [0, 0],
        [0.5, 0, 0.01],
        [0.5, 1]
      ]
    },
    {
      param: 'inst',
      side: 'incoming',
      points: [
        [0, 0],
        [0.25, 0.3],
        [0.75, 1]
      ]
    },
    {
      param: 'vocal',
      side: 'incoming',
      points: [
        [0, 0],
        [0.75, 0],
        [1, 1]
      ]
    },
    {
      param: 'vocal',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.25, 0]
      ]
    },
    {
      param: 'bass',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.5, 1, 0.01],
        [0.5, 0]
      ]
    },
    {
      param: 'inst',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.5, 0.6],
        [1, 0]
      ]
    },
    {
      param: 'drums',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.75, 0.8],
        [1, 0]
      ]
    }
  ],
  stemCrossfadeAll: [
    { param: 'volume', side: 'incoming', points: [[0, 1]] },
    { param: 'volume', side: 'outgoing', points: [[0, 1]] },
    {
      param: 'drums',
      side: 'incoming',
      points: [
        [0, 0],
        [0.5, 0.9],
        [1, 1]
      ]
    },
    {
      param: 'drums',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.5, 0.9],
        [1, 0]
      ]
    },
    {
      param: 'bass',
      side: 'incoming',
      points: [
        [0, 0],
        [1, 1]
      ]
    },
    {
      param: 'bass',
      side: 'outgoing',
      points: [
        [0, 1],
        [1, 0]
      ]
    },
    {
      param: 'inst',
      side: 'incoming',
      points: [
        [0, 0],
        [1, 1]
      ]
    },
    {
      param: 'inst',
      side: 'outgoing',
      points: [
        [0, 1],
        [1, 0]
      ]
    },
    {
      param: 'vocal',
      side: 'incoming',
      points: [
        [0, 0],
        [1, 1]
      ]
    },
    {
      param: 'vocal',
      side: 'outgoing',
      points: [
        [0, 1],
        [1, 0]
      ]
    }
  ],
  stemSwap: [
    { param: 'volume', side: 'incoming', points: [[0, 1]] },
    { param: 'volume', side: 'outgoing', points: [[0, 1]] },
    ...(['drums', 'bass', 'inst', 'vocal'] as const).flatMap<ClubCraftPresetLane>((param) => [
      {
        param,
        side: 'incoming',
        points: [
          [0, 0],
          [0.5, 0, 0.01],
          [0.5, 1]
        ]
      },
      {
        param,
        side: 'outgoing',
        points: [
          [0, 1],
          [0.5, 1, 0.01],
          [0.5, 0]
        ]
      }
    ])
  ],
  stemFull: [
    { param: 'volume', side: 'incoming', points: [[0, 1]] },
    { param: 'volume', side: 'outgoing', points: [[0, 1]] },
    ...(['drums', 'bass', 'inst', 'vocal'] as const).flatMap<ClubCraftPresetLane>((param) => [
      { param, side: 'incoming', points: [[0, 1]] },
      { param, side: 'outgoing', points: [[0, 1]] }
    ])
  ]
}

export function clubCraftMixPresetLanes(preset: ClubCraftMixPreset) {
  return lanes[preset]
}

export function clubCraftVolumeCrossfade(outgoing: boolean): readonly Keyframe[] {
  return [
    [0, outgoing ? 1 : 0],
    [0.5, 0.85],
    [1, outgoing ? 0 : 1]
  ]
}

export function clubCraftBandCrossfade(eq: boolean, outgoing: boolean): readonly Keyframe[] {
  const top = eq ? 0.5 : 1
  const from = outgoing ? top : 0
  return [
    [0, from],
    [eq ? 0.25 : 0.4, from],
    [eq ? 0.75 : 0.6, outgoing ? 0 : top]
  ]
}

export function projectClubCraftCurve(
  param: PresetParam,
  points: readonly Keyframe[],
  range: TransitionRange,
  clock?: PresetBeatClock
): MixtapeGainPoint[] {
  const eq = param === 'low' || param === 'mid' || param === 'high'
  const gain = (value: number) => (eq ? (2 * value) ** 2 : value)
  const start = clock?.beatAt(range.start) ?? 0
  const span = (clock?.beatAt(range.end) ?? (range.end - range.start) * 2) - start
  const toSec = (beat: number) => (clock ? clock.timeAt(beat) : range.start + (beat - start) / 2)
  const project = ([fraction, value, lead = 0]: Keyframe) => {
    const beat = Math.max(start, start + span * fraction - lead)
    return { beat, value, sec: toSec(beat), gain: gain(value) }
  }
  type Anchor = ReturnType<typeof project>
  const anchors = points.map(project)
  const [first, ...rest] = anchors
  const result = [{ sec: first.sec, gain: first.gain }]
  const append = (left: Anchor, right: Anchor, depth: number) => {
    if (depth < 4 && right.sec - left.sec > 0.02 && left.value !== right.value) {
      const beat = (left.beat + right.beat) / 2
      const sec = toSec(beat)
      const value = (left.value + right.value) / 2
      const actual = gain(value)
      const linear =
        left.gain + (right.gain - left.gain) * ((sec - left.sec) / (right.sec - left.sec))
      if (Math.abs(actual - linear) > 0.004) {
        const middle = { beat, sec, value, gain: actual }
        append(left, middle, depth + 1)
        append(middle, right, depth + 1)
        return
      }
    }
    result.push({ sec: right.sec, gain: right.gain })
  }
  for (const [index, right] of rest.entries()) append(anchors[index], right, 0)
  return result
}
