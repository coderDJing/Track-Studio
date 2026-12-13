import { computed, onMounted, onScopeDispose, watch } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { useMixtapeStudioUi } from './useMixtapeStudioUi'
import type { useStudioPhraseEditing } from './useStudioPhraseEditing'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { clearStudioCurves } from './studioClearCurves'
import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM } from './gainEnvelope'

export async function clearTrackAutomation(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  studio: ReturnType<typeof useMixtapeStudioUi>,
  item: import('./types').TimelineTrackLayout,
  bounds: { start: number; end: number } | undefined,
  notify: (message: string) => void
) {
  const { selectedEnvelopePoint } = ui.envelopeEditor
  const track = item.track
  const snap =
    bounds &&
    buildTrackRuntimeTempoSnapshot({
      track: { ...track, startSec: item.startSec },
      sourceDurationSec: mix.resolveTrackSourceDurationSeconds(track)
    })
  const changes = clearStudioCurves(
    track,
    snap && bounds
      ? {
          localStartSec: bounds.start,
          localEndSec: bounds.end,
          baseDurationSec: snap.baseDurationSec,
          loopSegments: snap.timeMapInput.loopSegments,
          cuts: snap.timeMapInput.localCuts
        }
      : undefined
  )
  if (!changes.length) {
    ui.showToast(mix.t('mixtape.studio.noCurves'))
    return
  }
  if (await studio.applyChanges(changes)) {
    if (selectedEnvelopePoint.value?.trackId === track.id) selectedEnvelopePoint.value = null
    ui.showToast(mix.t('mixtape.studio.curvesCleared', { track: mix.resolveTrackTitle(track) }))
  } else notify(mix.t('mixtape.studio.clearFailed'))
}

export function useStudioClearCurves(
  props: {
    mix: ReturnType<typeof useMixtape>
    ui: ReturnType<typeof useMixtapePageUi>
    studio: ReturnType<typeof useMixtapeStudioUi>
    phraseEdit: ReturnType<typeof useStudioPhraseEditing>
    selectedTrackId: string
  },
  notify: (message: string) => void
) {
  const runtime = useRuntimeStore()
  const { mix, ui, studio } = props
  const { envelopeRange, selectedEnvelopePoint } = ui.envelopeEditor
  const inSong = computed(() => studio.studioPanel.value === 'track')
  const active = computed(() => inSong.value || studio.studioPanel.value === 'transition')
  const visible = (id: string) =>
    inSong.value
      ? id === props.selectedTrackId
      : studio.studioTransition.value?.items.some((i) => i.track.id === id)
  watch(
    () => [
      studio.studioPanel.value,
      studio.studioTransition.value?.items.map((i) => i.track.id).join(),
      props.selectedTrackId
    ],
    () => {
      if (envelopeRange.value && !visible(envelopeRange.value.trackId)) envelopeRange.value = null
      if (selectedEnvelopePoint.value && !visible(selectedEnvelopePoint.value.trackId))
        selectedEnvelopePoint.value = null
    }
  )
  const audioSelection = ui.trackSplits.active
  const range = computed(() => {
    const audio = audioSelection.value
    if (audio) return { trackId: audio.id, ...audio.span }
    const r = envelopeRange.value
    if (r && r.end > r.start && visible(r.trackId) && ui.showEnvelopeCurve.value) return r
    const phrase = inSong.value && props.phraseEdit.selected.value
    return phrase
      ? { trackId: props.selectedTrackId, start: phrase.start, end: phrase.end }
      : undefined
  })
  const target = computed(() => {
    if (audioSelection.value)
      return mix.laneTracks.value.flat().find((item) => item.track.id === audioSelection.value?.id)
    if (!active.value) return
    const selected = mix.arrangementSelection.value
    const id = inSong.value
      ? props.selectedTrackId
      : (ui.showEnvelopeCurve.value && selectedEnvelopePoint.value?.trackId) ||
        range.value?.trackId ||
        (selected.size === 1 ? [...selected][0] : undefined)
    if (!id || !visible(id)) return
    return mix.laneTracks.value.flat().find((i) => i.track.id === id)
  })
  const available = computed(() => {
    const track = target.value?.track
    return (
      !!track &&
      Object.values(MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM).some((field) => track[field]?.length)
    )
  })
  const busy = computed(
    () =>
      studio.presetBusy.value ||
      !!studio.deckKnobs.pending.value ||
      studio.recorder.busy.value ||
      studio.recorder.armed.value ||
      studio.fxRecorder.active.value ||
      ui.trackSplits.disabled.value ||
      !!ui.audition.session.value?.trackOverrides ||
      mix.autoGainBusy.value ||
      mix.mixtapeItemsLoading.value ||
      mix.bpmAnalysisActive.value
  )
  const actions = computed(() =>
    [true, false].map((partial) => {
      const item = target.value
      const bounds = range.value
      const noRange = partial && (!bounds || bounds.trackId !== item?.track.id)
      const label = partial ? 'clearCurveRange' : 'clearSong'
      const hint = !item
        ? mix.t('mixtape.studio.chooseCurveTrack')
        : noRange
          ? mix.t('mixtape.studio.chooseCurveRange')
          : mix.t('mixtape.studio.' + label + 'Hint', {
              track: mix.resolveTrackTitle(item.track),
              start: bounds?.start.toFixed(2),
              end: bounds?.end.toFixed(2)
            })
      return {
        partial,
        label,
        hint,
        disabled: noRange || !available.value || busy.value,
        chord: partial ? 'Mod+Alt+Backspace' : 'Mod+Backspace'
      }
    })
  )
  async function clear(partial: boolean) {
    const item = target.value
    if (!item || actions.value.find((a) => a.partial === partial)?.disabled) return
    return clearTrackAutomation(mix, ui, studio, item, partial ? range.value : undefined, notify)
  }
  function keydown(e: KeyboardEvent) {
    if (
      e.defaultPrevented ||
      e.isComposing ||
      !(e.ctrlKey || e.metaKey) ||
      e.shiftKey ||
      e.key !== 'Backspace' ||
      (audioSelection.value
        ? !(e.target instanceof Element && e.target.closest('.sample-selection'))
        : !active.value) ||
      runtime.confirmShow ||
      mix.beatAlignDialogVisible.value ||
      mix.outputDialogVisible.value ||
      mix.chapterDialogVisible.value ||
      mix.autoGainDialogVisible.value ||
      document.querySelector('[aria-modal="true"],.dialog-visible,:popover-open') ||
      (e.target instanceof Element &&
        e.target.closest(
          '.sample-clip,input,textarea,select,[contenteditable=true],[role=dialog],[role=combobox]'
        ))
    )
      return
    e.preventDefault()
    if (!e.repeat) void clear(e.altKey)
  }
  onMounted(() => window.addEventListener('keydown', keydown, true))
  onScopeDispose(() => window.removeEventListener('keydown', keydown, true))
  return { actions, clear }
}
