import { ref, shallowRef, type InjectionKey } from 'vue'

import type { StudioFxRange } from '@shared/mixtapeStudioTransitionFx'
export function createFxRecorder() {
  const take = shallowRef<StudioFxRange>()
  const toggle = shallowRef<() => void>()
  const active = ref(false)
  const disabled = ref(false)
  return { toggle, active, disabled, take, secondary: ref(false) }
}
export const fxRecorderKey: InjectionKey<ReturnType<typeof createFxRecorder>> =
  Symbol('mixtapeFxRecorder')
