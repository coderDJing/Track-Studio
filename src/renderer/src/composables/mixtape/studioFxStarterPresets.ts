import type {
  StudioFxRange,
  StudioTransitionEffect,
  StudioFxPoint
} from '@shared/mixtapeStudioTransitionFx'
import { scratchPatterns } from '@shared/mixtapeScratch'
import type { FxPreset } from './studioFxPresets'

type Starter = FxPreset & { effect: StudioTransitionEffect }
type Step = [at: number, amount: number, settings?: Omit<StudioFxPoint, 'at' | 'amount'>]
function preset(
  name: string,
  effect: StudioTransitionEffect,
  beats: number,
  settings: Omit<StudioFxRange, 'start' | 'end' | 'curve'>,
  steps: Step[]
): Starter {
  return {
    name,
    effect,
    beats,
    range: {
      start: 0,
      end: 1,
      ...settings,
      curve: steps.map(([at, amount, extra]) => ({ at, amount, ...extra }))
    }
  }
}

// Localized names are presentation only. The project stores the actual editable automation.
export const starterFxPresets: Starter[] = [
  ...scratchPatterns.map(({ key, pattern, easing }) =>
    preset('scratchNames.' + key, 'scratch', 4, { scratch: { pattern, easing, incoming: false } }, [
      [0, 1],
      [1, 1]
    ])
  ),
  preset('starterOpen', 'filter', 16, {}, [
    [0, -0.76, { q: 1.2 }],
    [0.5, -0.39, { q: 1.6 }],
    [1, 0, { q: 1.067 }]
  ]),
  preset('starterSweep', 'filter', 8, {}, [
    [0, 0, { q: 1.067 }],
    [0.72, 0.61, { q: 1.7 }],
    [0.94, 0.72, { q: 1.23 }],
    [1, 0, { q: 1.067 }]
  ]),
  preset('starterStop', 'brake', 4, {}, [
    [0, 0],
    [0.75, 0],
    [1, 1]
  ]),
  preset('starterAir', 'noise', 8, { mix: 0.48 }, [
    [0, 0],
    [0.5, 0.23],
    [0.925, 0.92],
    [1, 0]
  ]),
  preset('starterTap', 'delay', 4, { bands: 4, delay: { beats: 0.25, feedback: 0.48 } }, [
    [0, 0],
    [0.02, 0.84],
    [0.25, 0.66],
    [0.28, 0],
    [1, 0]
  ]),
  preset('starterTail', 'mixerEcho', 8, { bands: 6, delay: { beats: 0.5, feedback: 0.76 } }, [
    [0, 0, { feedbackScale: 0.3 }],
    [0.84, 0, { feedbackScale: 0.62 }],
    [0.88, 0.91, { feedbackScale: 0.95 }],
    [1, 0.38, { feedbackScale: 1 }]
  ]),
  preset('starterPing', 'pingPong', 8, { bands: 6, delay: { beats: 0.75, feedback: 0.61 } }, [
    [0, 0],
    [0.15, 0.5],
    [0.48, 0.12],
    [0.7, 0.72],
    [1, 0]
  ]),
  preset('starterGate', 'trans', 8, { period: 0.25 }, [
    [0, 0, { gateWidth: 0.86 }],
    [0.4, 0.72, { gateWidth: 0.63 }],
    [0.92, 1, { gateWidth: 0.17 }],
    [1, 0, { gateWidth: 0.15 }]
  ]),
  preset('starterJet', 'flanger', 16, { period: 8, bands: 6 }, [
    [0, 0],
    [0.25, 0.38],
    [0.68, 0.86],
    [1, 0]
  ]),
  preset('starterStep', 'pitch', 8, {}, [
    [0, 0, { pitch: 0 }],
    [0.05, 0.9, { pitch: 0 }],
    [0.9, 1, { pitch: 12 }],
    [1, 0, { pitch: 12 }]
  ]),
  preset('starterCloud', 'plateHall', 16, { bands: 6 }, [
    [0, 0],
    [0.5, 0.18],
    [0.88, 0.52],
    [1, 0]
  ]),
  preset('starterShimmer', 'exciter', 16, { mix: 0.5 }, [
    [0, 0],
    [0.26, 0.72],
    [0.81, 0.72],
    [1, 0]
  ]),
  preset('starterBreak', 'crusher', 4, { mix: 0.8 }, [
    [0, 0],
    [0.5, 0.22],
    [0.84, 0.81],
    [1, 0]
  ]),
  preset('starterRise', 'riser', 32, { mix: 0.64 }, [
    [0, 0],
    [0.5, 0.36],
    [0.97, 1],
    [1, 0]
  ]),
  preset('starterFlip', 'reverser', 4, {}, [
    [0, 0],
    [0.498, 0],
    [0.502, 1],
    [0.62, 1],
    [0.626, 0],
    [1, 0]
  ]),
  preset('starterSlipRoll', 'slipRoll', 4, { period: 0.5 }, [
    [0, 0],
    [0.02, 1],
    [0.98, 1],
    [1, 0]
  ]),
  preset('starterSpinback', 'spinback', 2, {}, [
    [0, 0],
    [0.02, 1],
    [0.98, 1],
    [1, 0]
  ]),
  preset('starterWide', 'widener', 16, { mix: 0.64 }, [
    [0, 0],
    [0.45, 0.84],
    [0.93, 0.84],
    [1, 0]
  ])
]
