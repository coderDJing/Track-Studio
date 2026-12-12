import type { StudioFxRange } from '@shared/mixtapeStudioTransitionFx'
import type { InjectionKey, ComputedRef } from 'vue'
import { trackCurveKeys, trackFxKeys } from './mixtapeShortcuts'
import { studioToneParams } from './studioTransitionControls'
export type StudioPointParam =
  | (typeof trackCurveKeys)[keyof typeof trackCurveKeys]
  | (typeof trackFxKeys)[keyof typeof trackFxKeys]
export const studioPointOptions = Object.entries({ ...trackCurveKeys, ...trackFxKeys }).map(
  ([code, param]) => ({
    param,
    key: code.slice(3),
    label:
      studioToneParams.find((tone) => tone.id === param)?.label ??
      'mixtape.studio.transitionEffects.' + param
  })
)
export const studioPointMenuKey: InjectionKey<{
  disabled: ComputedRef<boolean>
  resets: ComputedRef<('effects' | 'curves')[]>
  reset: (group: 'effects' | 'curves') => void
  time: ComputedRef<number | undefined>
  stem: ComputedRef<boolean>
  insert: (param: StudioPointParam, preset?: StudioFxRange, beats?: number) => void
  insertSampleScratch: (id: string, at: number, preset?: StudioFxRange, beats?: number) => void
}> = Symbol('studioPointMenu')
