import { computed, onBeforeUnmount, reactive, ref, watch, type InjectionKey } from 'vue'
import { resolveSongHotCueDisplayColor, resolveSongHotCueDisplayLabel } from '@shared/hotCues'
import { resolveSongMemoryCueDisplayColor, songMemoryCueKey } from '@shared/memoryCues'
import { cueShiftBounds, offsetCues } from '@shared/cueShift'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import type { HorizontalBrowseModeShellWaveformStackModel } from '@renderer/components/horizontalBrowseModeShellWaveformStackTypes'

export function useCueShift(model: HorizontalBrowseModeShellWaveformStackModel) {
  const runtime = useRuntimeStore()
  const edit = model.audioEdit
  const { hotCues, memoryCues, planDurationSec, clips } = edit.session
  const referenceId = ref('')
  const input = ref('0')
  const ms = computed(() =>
    /^[+-]?\d+$/.test(input.value) && Number.isSafeInteger(Number(input.value))
      ? Number(input.value)
      : null
  )
  const markers = computed(() => [
    ...hotCues.value.map((cue) => ({
      ...cue,
      id: 'hot-' + cue.slot,
      label: 'Hot Cue ' + resolveSongHotCueDisplayLabel(cue),
      color: resolveSongHotCueDisplayColor(cue)
    })),
    ...memoryCues.value.map((cue, i) => ({
      ...cue,
      id: 'memory-' + songMemoryCueKey(cue),
      label: 'Memory ' + (i + 1),
      color: resolveSongMemoryCueDisplayColor(cue)
    }))
  ])
  const reference = computed(() => markers.value.find((cue) => cue.id === referenceId.value))
  const active = computed(() => !!referenceId.value)
  const available = computed(() => model.isEditMode.value && edit.writable.value)
  const bounds = computed(() => cueShiftBounds(markers.value, planDurationSec.value))
  const error = computed(() => {
    if (ms.value === null) return t('audioEdit.shiftInteger')
    const b = bounds.value
    if (!b) return ''
    if (ms.value < b.minMs)
      return t('audioEdit.shiftBeforeStart', { cue: b.earliest.label, ms: Math.abs(b.minMs) })
    if (ms.value > b.maxMs)
      return t('audioEdit.shiftAfterEnd', {
        cue: b.latest.label + (b.latest.isLoop ? ' Loop' : ''),
        ms: b.maxMs
      })
    return ''
  })
  const canApply = computed(
    () => !!reference.value && !!ms.value && !error.value && available.value && !edit.saving.value
  )
  let generation = 0
  const close = () => {
    generation++
    referenceId.value = ''
    input.value = '0'
    edit.playback.stopCuePreview()
  }
  const select = async (id: string) => {
    const cue = markers.value.find((item) => item.id === id)
    if (!cue || !available.value || edit.saving.value) return
    referenceId.value = id
    const token = ++generation
    edit.playback.stopCuePreview()
    await edit.pauseForCueShift()
    if (token === generation) await edit.handleSeek(cue.sec + (ms.value ?? 0) / 1000)
  }
  const open = () => {
    if (active.value) return close()
    const now = edit.displaySeconds.value
    const nearest = markers.value.reduce<(typeof markers.value)[number] | undefined>(
      (best, cue) => (!best || Math.abs(cue.sec - now) < Math.abs(best.sec - now) ? cue : best),
      undefined
    )
    if (nearest) void select(nearest.id)
  }
  const audition = (shifted: boolean) => {
    const cue = reference.value
    if (!cue || (shifted && error.value)) return
    const point = cue.sec + (shifted ? (ms.value ?? 0) / 1000 : 0)
    // Keep the cue 200 ms into both previews, even at the edges of the track.
    return edit.playback.auditionCue(point - 0.2, 1)
  }
  const apply = () => {
    if (canApply.value && ms.value != null && edit.session.shiftCues(ms.value)) {
      edit.subMode.value = 'audio'
      close()
    }
  }
  const onKey = (event: KeyboardEvent) => {
    if (
      active.value &&
      event.key === 'Escape' &&
      !event.defaultPrevented &&
      !event.isComposing &&
      event.keyCode !== 229 &&
      !event.repeat &&
      runtime.openConfirmDialogCount === 0
    ) {
      event.preventDefault()
      event.stopImmediatePropagation()
      close()
    }
  }
  if (typeof window !== 'undefined') window.addEventListener('keydown', onKey, true)
  onBeforeUnmount(() => {
    if (typeof window !== 'undefined') window.removeEventListener('keydown', onKey, true)
    close()
  })
  watch(
    [
      () => model.topDeckSong.value?.filePath,
      available,
      hotCues,
      memoryCues,
      clips,
      planDurationSec,
      () => model.topDeckSong.value?.hotCues,
      () => model.topDeckSong.value?.memoryCues,
      edit.saveOpen,
      edit.leaveOpen,
      edit.saving,
      edit.subMode
    ],
    () => {
      if (active.value) close()
    },
    { flush: 'sync' }
  )
  watch(input, () => edit.playback.stopCuePreview(), { flush: 'sync' })
  return reactive({
    active,
    available,
    reference,
    ms,
    bounds,
    input,
    setInput: (value: string) => {
      input.value = value
    },
    error,
    canApply,
    open,
    close,
    apply,
    audition,
    select,
    count: computed(() => markers.value.length),
    canAudition: computed(() => edit.playback.ready.value && !edit.displayPlaying.value),
    previewHot: computed(() => offsetCues(hotCues.value, ms.value ?? 0)),
    previewMemory: computed(() => offsetCues(memoryCues.value, ms.value ?? 0))
  })
}
export type CueShift = ReturnType<typeof useCueShift>
export const cueShiftKey: InjectionKey<CueShift> = Symbol('cueShift')
