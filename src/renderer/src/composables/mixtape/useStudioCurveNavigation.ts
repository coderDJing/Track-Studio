import { computed, onMounted, onScopeDispose, watch } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { useMixtapeStudioUi } from './useMixtapeStudioUi'
import { trackCurveKeys, trackFxKeys } from './mixtapeShortcuts'
import { studioCurveKeys } from './studioTransitionControls'

export function useStudioCurveNavigation(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  studio: ReturnType<typeof useMixtapeStudioUi>,
  cycleTab: (direction: number) => void
) {
  const runtime = useRuntimeStore()
  const { studioPanel, selectStudioCurve } = studio
  const { selectedMixParam, envelopeLaneExpanded } = ui
  const { isolateCurve } = mix.display
  const editing = computed(
    () => studioPanel.value === 'transition' || studioPanel.value === 'track'
  )
  const lanes = computed(() =>
    studioCurveKeys(studioPanel.value === 'transition', mix.mixtapeMixMode.value === 'stem')
  )
  const active = computed(() => lanes.value.findIndex((id) => id === selectedMixParam.value))
  const blocked = computed(
    () =>
      studio.presetBusy.value ||
      !!studio.deckKnobs.pending.value ||
      !!ui.audition.session.value?.trackOverrides
  )
  function choose(index: number, zoom: boolean) {
    const param = lanes.value[index]
    if (!param || blocked.value) return
    const same = param === selectedMixParam.value
    selectStudioCurve(param)
    if (zoom) envelopeLaneExpanded.value = true
    else isolateCurve.value = !same || !isolateCurve.value
  }
  function solo(param: typeof selectedMixParam.value) {
    const index = lanes.value.findIndex((lane) => lane === param)
    if (index >= 0) choose(index, false)
  }
  function next() {
    choose((active.value + 1) % lanes.value.length, true)
  }
  function toggleIsolation() {
    if (!blocked.value) isolateCurve.value = !isolateCurve.value
  }
  function reset() {
    isolateCurve.value = false
    envelopeLaneExpanded.value = false
  }
  watch([studioPanel, mix.mixtapePlaylistId], reset)
  watch(selectedMixParam, () => {
    if (!ui.showEnvelopeCurve.value) reset()
  })
  function insertTrackPoint(
    param:
      | (typeof trackCurveKeys)[keyof typeof trackCurveKeys]
      | (typeof trackFxKeys)[keyof typeof trackFxKeys]
  ) {
    if (studio.deckKnobs.blocked.value || ui.selectedMixParam.value === 'sample') return
    const hovered = document.querySelector<HTMLElement>('.lane-track:hover')?.dataset.mixtapeItemId
    const selected = mix.arrangementSelection.value
    const candidates = studio.recorder.slots.value.filter(
      (item) => item && studio.hasStudioCurve(item.track.id)
    )
    const chosen = candidates.filter((item) => item && selected.has(item.track.id))
    const item =
      candidates.find((item) => item && item.track.id === hovered) ??
      (chosen.length === 1 ? chosen[0] : candidates.length === 1 ? candidates[0] : undefined)
    if (!item) {
      ui.showToast(
        mix.t(
          candidates.length ? 'mixtape.studio.choosePointTrack' : 'mixtape.studio.seekPointTrack'
        )
      )
      return
    }
    studio.insertTrackPoint(param, item.track.id, mix.playheadSec.value)
  }
  function keydown(event: KeyboardEvent) {
    const pointParam = Object.hasOwn(trackCurveKeys, event.code)
      ? trackCurveKeys[event.code as keyof typeof trackCurveKeys]
      : studioPanel.value === 'track' || event.code === 'KeyW'
        ? trackFxKeys[event.code as keyof typeof trackFxKeys]
        : undefined
    if (
      mix.trackContextMenuVisible.value ||
      event.defaultPrevented ||
      event.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      (!pointParam &&
        !['Tab', 'KeyZ', 'KeyX'].includes(event.code) &&
        !/^Digit[1-8]$/.test(event.code)) ||
      runtime.confirmShow ||
      mix.outputDialogVisible.value ||
      mix.autoGainDialogVisible.value ||
      mix.beatAlignDialogVisible.value ||
      mix.chapterDialogVisible.value ||
      (event.target instanceof Element &&
        event.target.closest(
          'input,textarea,select,[contenteditable=true],[role=dialog],[role=combobox],[role=slider]'
        )) ||
      document.querySelector('[aria-modal=true],.dialog-visible,:popover-open') ||
      blocked.value
    )
      return
    if (event.code === 'Tab') {
      // Leave focus traversal within form controls and tab lists to the keyboard user.
      const target = event.target
      if (
        target !== document.body &&
        !(
          target instanceof Element &&
          target.closest('#mixtape-studio-timeline') &&
          !target.closest('button,a,[role=button]')
        )
      )
        return
      event.preventDefault()
      if (!event.repeat) cycleTab(event.shiftKey ? -1 : 1)
      return
    }
    if (event.shiftKey || mix.display.carouselVisible.value) return
    if (pointParam === 'scratch') {
      if (studio.fxRecorder.active.value || studio.inputRecorder.active.value) return
      const clipId =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>('[data-sample-id]')?.dataset.sampleId
          : undefined
      const sampleId = clipId || studio.sampleFx.id.value
      if (sampleId) {
        event.preventDefault()
        if (event.repeat) return
        studio.insertSampleScratch(sampleId, mix.playheadSec.value)
        return
      }
    }
    if (pointParam) {
      if (
        (!editing.value && studioPanel.value !== 'timeline' && studioPanel.value !== 'tracks') ||
        (event.target instanceof Element &&
          event.target.closest('.sample-clip,.sample-volume-editor,.studio-sample-header'))
      )
        return
      event.preventDefault()
      if (!event.repeat) insertTrackPoint(pointParam)
      return
    }
    if (!editing.value) return
    const index = Number(event.code.slice(-1)) - 1
    if (event.code.startsWith('Digit') && !lanes.value[index]) return
    event.preventDefault()
    if (event.repeat) return
    if (event.code === 'KeyX') next()
    else if (event.code === 'KeyZ') {
      if (active.value < 0) choose(0, true)
      else envelopeLaneExpanded.value = !envelopeLaneExpanded.value
    } else choose(index, false)
  }
  // In the track inspector, F adds a block before the timeline's follow shortcut runs.
  function filterKey(event: KeyboardEvent) {
    if (event.code === 'KeyF' && studioPanel.value === 'track') keydown(event)
  }
  onMounted(() => {
    window.addEventListener('keydown', keydown)
    window.addEventListener('keydown', filterKey, true)
  })
  onScopeDispose(() => {
    window.removeEventListener('keydown', keydown)
    window.removeEventListener('keydown', filterKey, true)
  })
  return { lanes, isolateCurve, toggleIsolation, solo, next, blocked }
}
