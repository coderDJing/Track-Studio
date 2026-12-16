// Adapted from ClubCraft crates/core/src/mix.rs at 9afec47.
// Copyright (c) 2026 the ClubCraft contributors. MIT license, see THIRD_PARTY_NOTICES.md.
import type { StudioFxSet } from '@shared/mixtapeStudioFxSet'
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
export type DjFxMixPreset =
  | 'hardCut'
  | 'hpfSweep'
  | 'lpfSweep'
  | 'echoOut'
  | 'reverbWash'
  | 'brakeStop'
  | 'rollDrop'
  | 'backspinEcho'
  | 'gateSwap'
  | 'spiralWash'
export type ClubCraftMixPreset = 'bassSwap' | DjFxMixPreset | StemMixPreset
export type StudioTransitionPreset = 'crossfade' | 'low' | 'mid' | 'high' | ClubCraftMixPreset
export function isStemMixPreset(preset: StudioTransitionPreset): preset is StemMixPreset {
  return (
    preset === 'stemBlend' ||
    preset === 'stemCrossfadeAll' ||
    preset === 'stemSwap' ||
    preset === 'stemFull'
  )
}
export function isDjFxMixPreset(preset: StudioTransitionPreset): preset is DjFxMixPreset {
  return (
    preset === 'hardCut' ||
    preset === 'hpfSweep' ||
    preset === 'lpfSweep' ||
    preset === 'echoOut' ||
    preset === 'reverbWash' ||
    preset === 'brakeStop' ||
    preset === 'rollDrop' ||
    preset === 'backspinEcho' ||
    preset === 'gateSwap' ||
    preset === 'spiralWash'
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
  ],
  hardCut: [
    {
      param: 'volume',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.5, 1, 0.01],
        [0.5, 0]
      ]
    },
    {
      param: 'volume',
      side: 'incoming',
      points: [
        [0, 0],
        [0.5, 0, 0.01],
        [0.5, 1]
      ]
    }
  ],
  hpfSweep: [
    {
      param: 'volume',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.55, 1],
        [1, 0]
      ]
    },
    {
      param: 'volume',
      side: 'incoming',
      points: [
        [0, 0],
        [0.35, 0.85],
        [0.7, 1]
      ]
    },
    {
      param: 'low',
      side: 'outgoing',
      points: [
        [0, 0.5],
        [0.5, 0]
      ]
    }
  ],
  lpfSweep: [
    {
      param: 'volume',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.55, 1],
        [1, 0]
      ]
    },
    {
      param: 'volume',
      side: 'incoming',
      points: [
        [0, 0],
        [0.35, 0.85],
        [0.7, 1]
      ]
    },
    {
      param: 'high',
      side: 'outgoing',
      points: [
        [0, 0.5],
        [0.5, 0]
      ]
    }
  ],
  echoOut: [
    {
      param: 'volume',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.6, 1, 0.01],
        [0.62, 0]
      ]
    },
    {
      param: 'volume',
      side: 'incoming',
      points: [
        [0, 0],
        [0.45, 0.75],
        [0.65, 1]
      ]
    }
  ],
  reverbWash: [
    {
      param: 'volume',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.45, 0.95],
        [1, 0]
      ]
    },
    {
      param: 'volume',
      side: 'incoming',
      points: [
        [0, 0],
        [0.4, 0.8],
        [0.75, 1]
      ]
    }
  ],
  brakeStop: [
    {
      param: 'volume',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.95, 1],
        [1, 0]
      ]
    },
    {
      param: 'volume',
      side: 'incoming',
      points: [
        [0, 0],
        [0.68, 0, 0.01],
        [0.72, 1]
      ]
    }
  ],
  rollDrop: [
    {
      param: 'low',
      side: 'outgoing',
      points: [
        [0, 0.5],
        [0.64, 0.5, 0.01],
        [0.65, 0]
      ]
    },
    {
      param: 'low',
      side: 'incoming',
      points: [
        [0, 0],
        [0.64, 0, 0.01],
        [0.65, 0.5]
      ]
    },
    {
      param: 'volume',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.65, 0.95],
        [1, 0]
      ]
    },
    {
      param: 'volume',
      side: 'incoming',
      points: [
        [0, 0],
        [0.5, 0.8],
        [0.66, 1]
      ]
    }
  ],
  backspinEcho: [
    {
      param: 'volume',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.82, 0.95],
        [1, 0]
      ]
    },
    {
      param: 'volume',
      side: 'incoming',
      points: [
        [0, 0],
        [0.7, 0, 0.01],
        [0.74, 1]
      ]
    }
  ],
  gateSwap: [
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
      param: 'low',
      side: 'incoming',
      points: [
        [0, 0],
        [0.5, 0, 0.01],
        [0.5, 0.5]
      ]
    },
    {
      param: 'volume',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.55, 0.9],
        [1, 0]
      ]
    },
    {
      param: 'volume',
      side: 'incoming',
      points: [
        [0, 0],
        [0.45, 0.85],
        [0.75, 1]
      ]
    }
  ],
  spiralWash: [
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
      param: 'low',
      side: 'incoming',
      points: [
        [0, 0],
        [0.5, 0, 0.01],
        [0.5, 0.5]
      ]
    },
    {
      param: 'mid',
      side: 'outgoing',
      points: [
        [0, 0.5],
        [0.45, 0.32],
        [1, 0.15]
      ]
    },
    {
      param: 'volume',
      side: 'outgoing',
      points: [
        [0, 1],
        [0.5, 0.9],
        [1, 0]
      ]
    },
    {
      param: 'volume',
      side: 'incoming',
      points: [
        [0, 0],
        [0.35, 0.78],
        [0.75, 1]
      ]
    }
  ]
}

const fxPresets: Partial<Record<ClubCraftMixPreset, StudioFxSet>> = {
  hpfSweep: {
    effects: ['filter'],
    ranges: {
      filter: {
        start: 0,
        end: 1,
        curve: [
          { at: 0, amount: 0 },
          { at: 0.75, amount: 0.72 },
          { at: 1, amount: 0.9 }
        ]
      }
    }
  },
  lpfSweep: {
    effects: ['filter'],
    ranges: {
      filter: {
        start: 0,
        end: 1,
        curve: [
          { at: 0, amount: 0 },
          { at: 0.75, amount: -0.68 },
          { at: 1, amount: -0.86 }
        ]
      }
    }
  },
  echoOut: {
    effects: ['echo'],
    ranges: {
      echo: {
        start: 0.45,
        end: 1,
        mix: 0.85,
        curve: [
          { at: 0, amount: 0 },
          { at: 0.35, amount: 0.82 },
          { at: 1, amount: 0.92 }
        ]
      }
    }
  },
  reverbWash: {
    effects: ['reverb', 'filter'],
    ranges: {
      reverb: {
        start: 0.2,
        end: 1,
        mix: 0.8,
        curve: [
          { at: 0, amount: 0 },
          { at: 0.65, amount: 0.8 },
          { at: 1, amount: 0.95 }
        ]
      },
      filter: {
        start: 0.25,
        end: 1,
        curve: [
          { at: 0, amount: 0 },
          { at: 1, amount: 0.7 }
        ]
      }
    }
  },
  brakeStop: {
    effects: ['brake'],
    ranges: {
      brake: {
        start: 0.68,
        end: 1,
        curve: [
          { at: 0, amount: 0 },
          { at: 0.25, amount: 0.85 },
          { at: 1, amount: 1 }
        ]
      }
    }
  },
  rollDrop: {
    effects: ['slipRoll', 'filter'],
    ranges: {
      slipRoll: {
        start: 0.45,
        end: 0.66,
        period: 0.5,
        curve: [
          { at: 0, amount: 0 },
          { at: 0.4, amount: 0.85 },
          { at: 1, amount: 1 }
        ]
      },
      filter: {
        start: 0.2,
        end: 0.66,
        curve: [
          { at: 0, amount: 0 },
          { at: 1, amount: 0.58 }
        ]
      }
    }
  },
  backspinEcho: {
    effects: ['spinback', 'echo'],
    ranges: {
      spinback: {
        start: 0.72,
        end: 0.96,
        curve: [
          { at: 0, amount: 0 },
          { at: 0.35, amount: 0.9 },
          { at: 1, amount: 1 }
        ]
      },
      echo: {
        start: 0.55,
        end: 1,
        mix: 0.8,
        curve: [
          { at: 0, amount: 0 },
          { at: 0.4, amount: 0.78 },
          { at: 1, amount: 0.9 }
        ]
      }
    }
  },
  gateSwap: {
    effects: ['trans'],
    ranges: {
      trans: {
        start: 0.2,
        end: 0.88,
        period: 0.5,
        curve: [
          { at: 0, amount: 0 },
          { at: 0.5, amount: 0.75 },
          { at: 1, amount: 0.92 }
        ]
      }
    }
  },
  spiralWash: {
    effects: ['spiral', 'reverb'],
    ranges: {
      spiral: {
        start: 0.3,
        end: 1,
        mix: 0.78,
        curve: [
          { at: 0, amount: 0 },
          { at: 0.55, amount: 0.72 },
          { at: 1, amount: 0.9 }
        ]
      },
      reverb: {
        start: 0.25,
        end: 1,
        mix: 0.75,
        curve: [
          { at: 0, amount: 0 },
          { at: 0.6, amount: 0.75 },
          { at: 1, amount: 0.92 }
        ]
      }
    }
  }
}

export function clubCraftMixPresetLanes(preset: ClubCraftMixPreset) {
  return lanes[preset]
}

export function clubCraftMixPresetFx(preset: ClubCraftMixPreset): StudioFxSet | undefined {
  const entry = fxPresets[preset]
  if (!entry) return undefined
  return {
    effects: [...entry.effects],
    ranges: Object.fromEntries(
      Object.entries(entry.ranges).map(([k, v]) => [
        k,
        v ? { ...v, curve: v.curve?.map((p) => ({ ...p })) } : v
      ])
    )
  }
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
