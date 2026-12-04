import { computed, nextTick, type Ref } from 'vue'
import type { useMixtape } from '../useMixtape'
import { MIXTAPE_STEM_SEGMENT_PARAMS } from './gainEnvelope'
import type { TransitionFade, TransitionPair } from './transitionPresets'
import type { createMixtapeGainEnvelopeEditor } from './useGainEnvelopeEditor'
import type { useMixtapeTrackMenuLocation } from './useMixtapeTrackMenuLocation'
import type { useTransitionAudition } from './useTransitionAudition'
import type { TransitionFadeParam } from './transitionFadeReset'

export type TransitionFadeMenuItem = { fade: TransitionFade; canReset: boolean }

export function useTransitionFadeMenu(params: {
  mix: ReturnType<typeof useMixtape>
  editor: ReturnType<typeof createMixtapeGainEnvelopeEditor>
  location: Pick<ReturnType<typeof useMixtapeTrackMenuLocation>, 'menuLocation' | 'menuOverlap'>
  resolveTarget: ReturnType<typeof useTransitionAudition>['resolveTarget']
  stem: Ref<boolean>
  busy: Ref<boolean>
  selectParam: (param: TransitionFadeParam) => void
  applyFade: (fade: TransitionFade, pair: TransitionPair) => void
}) {
  const { mix, editor, location } = params
  const target = computed(() => {
    const overlap = location.menuOverlap.value
    const pointer = location.menuLocation.value
    if (overlap?.items.length !== 2 || !pointer) return
    const pair = params.resolveTarget(overlap, pointer.time)?.pair
    if (pair) return { overlap, pair }
  })
  const options = computed(() => {
    if (!target.value) return []
    const { overlap } = target.value
    const fades: TransitionFade[] = params.stem.value
      ? [...MIXTAPE_STEM_SEGMENT_PARAMS, 'crossfade']
      : ['low', 'mid', 'high', 'crossfade']
    return fades.map((fade) => {
      const param: TransitionFadeParam = fade === 'crossfade' ? 'volume' : fade
      const edits = editor.planTransitionFadeReset(param, overlap, overlap.items)
      return { fade, param, edits }
    })
  })
  const menuFades = computed<TransitionFadeMenuItem[]>(() =>
    options.value.map(({ fade, edits }) => ({ fade, canReset: edits.length > 0 }))
  )
  const menuFadesDisabled = computed(
    () =>
      params.busy.value ||
      editor.savingStemEdit.value ||
      editor.isEnvelopeGestureActive.value ||
      mix.outputRunning.value
  )
  function runMenuFade(fade: TransitionFade, action: 'apply' | 'reset') {
    const pair = target.value?.pair
    const option = options.value.find((item) => item.fade === fade)
    if (!pair || !option || menuFadesDisabled.value) return
    if (action === 'reset' && !option.edits.length) return
    mix.closeTrackContextMenu()
    if (action === 'reset') {
      params.selectParam(option.param)
      void editor.editComparisonCurves(option.param, option.edits)
    } else {
      params.applyFade(fade, pair)
    }
    void nextTick(() => mix.timelineRootRef.value?.focus({ preventScroll: true }))
  }
  return { menuFades, menuFadesDisabled, runMenuFade }
}
