import { useStudioPhraseOverrides } from './useStudioPhraseOverrides'
import { computed, shallowRef, watch, type ComputedRef } from 'vue'
import { SAMPLE_MIN_LENGTH } from '@shared/mixtapeSampleClips'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { useStudioLoopRegion } from './useStudioLoopRegion'
import { buildMixtapeTrackCueMarkers } from './mixtapeTrackCueMarkers'
import { studioTrackPhrases } from './studioTrackPhrases'
import { copyStudioRange } from './sampleClipboard'
import { buildSelectionClip } from './mixtapeSamplePlacement'

type Phrase = ReturnType<typeof studioTrackPhrases>[number]

export function useStudioPhraseEditing(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  region: ReturnType<typeof useStudioLoopRegion>,
  trackId: ComputedRef<string>,
  showTrack: () => void
) {
  const overrides = useStudioPhraseOverrides(mix, ui)
  const selection = shallowRef<{ id: string; phrase: Phrase }>()
  const item = computed(() => mix.laneTracks.value.flat().find((i) => i.track.id === trackId.value))
  const phrases = computed(() =>
    item.value
      ? studioTrackPhrases(
          item.value.track,
          mix.resolveTrackSourceDurationSeconds(item.value.track)
        )
      : []
  )
  const selected = computed(() => {
    const saved = selection.value
    if (!saved || saved.id !== trackId.value) return undefined
    return phrases.value.find(
      (p) =>
        p.start === saved.phrase.start && p.end === saved.phrase.end && p.kind === saved.phrase.kind
    )
  })
  watch(
    [mix.mixtapePlaylistId, trackId],
    () => {
      selection.value = undefined
    },
    { flush: 'sync' }
  )
  function select(id: string, phrase: Phrase) {
    showTrack()
    mix.arrangementSelection.value = new Set([id])
    const row = item.value
    if (row?.track.id !== id) return
    selection.value = { id, phrase }
    mix.transitionAudio.seek(row.startSec + phrase.start)
  }
  function bounds() {
    const row = item.value,
      phrase = selected.value
    return row && phrase && { start: row.startSec + phrase.start, end: row.startSec + phrase.end }
  }
  const listening = computed(() => {
    const value = bounds(),
      current = region.range.value
    return !!(
      region.active.value &&
      value &&
      current &&
      value.start === current.start &&
      value.end === current.end
    )
  })
  function listen() {
    const value = bounds()
    if (!value) return
    if (listening.value) region.toggle()
    else region.listenTo(value)
  }
  function loopPhrase(id: string, phrase: Phrase) {
    select(id, phrase)
    listen()
  }
  const canExtract = computed(() => {
    const row = item.value,
      phrase = selected.value
    return !!(
      row &&
      phrase &&
      phrase.end - phrase.start >= SAMPLE_MIN_LENGTH &&
      !row.track.fileMissing &&
      !mix.outputRunning.value &&
      !mix.sampleClips.failed.value &&
      !ui.sampleSelectionProps(row).busy
    )
  })
  function extract(action: 'sample' | 'export') {
    const row = item.value,
      phrase = selected.value
    if (!row || !phrase || !canExtract.value) return
    const clip = buildSelectionClip(row, phrase, 'full')
    const handlers = ui.sampleSelectionProps(row)
    if (action === 'sample') handlers.onCreate(clip)
    else handlers.onExport(clip)
  }
  function copy(event?: ClipboardEvent) {
    if (
      event &&
      (!(event.target instanceof Element) ||
        event.defaultPrevented ||
        !event.target.closest('.phrase-rail,.phrase-actions') ||
        event.target.closest('input,textarea,select,[contenteditable=true]') ||
        window.getSelection()?.toString())
    )
      return
    const row = item.value,
      phrase = selected.value
    if (row && phrase && canExtract.value)
      return copyStudioRange(
        mix.mixtapePlaylistId.value,
        buildSelectionClip(row, phrase, 'full'),
        event
      )
  }
  async function duplicate() {
    const row = item.value,
      p = selected.value
    if (row && p && canExtract.value) await ui.trackEdits.duplicate(row, p.start, p.end)
  }
  function cut() {
    if (copy()) void splice()
  }
  async function splice() {
    const row = item.value,
      p = selected.value
    if (row && p && canExtract.value && (await ui.trackEdits.splice(row, p.start, p.end)))
      selection.value = undefined
  }
  function keydown(event: KeyboardEvent) {
    if (event.target instanceof Element && event.target.closest('[data-phrase-edge]')) return
    const modifier = event.ctrlKey || event.metaKey
    const action = modifier
      ? event.code === 'KeyD'
        ? duplicate
        : event.code === 'KeyX'
          ? cut
          : undefined
      : ['Delete', 'Backspace'].includes(event.key)
        ? splice
        : undefined
    if (
      selected.value &&
      action &&
      !event.defaultPrevented &&
      !event.isComposing &&
      !event.altKey &&
      !event.shiftKey &&
      event.target instanceof Element &&
      event.target.closest('.track-inspector,.phrase-rail') &&
      !event.target.closest('input,select,textarea,[contenteditable=true]') &&
      !document.querySelector('[aria-modal=true], :popover-open')
    ) {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) void action()
      return
    }
    const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    const cue = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
    const phrase = !event.altKey && event.shiftKey && (event.ctrlKey || event.metaKey)
    if (
      !direction ||
      (!cue && !phrase) ||
      event.defaultPrevented ||
      event.isComposing ||
      !(event.target instanceof Element) ||
      !event.target.closest('.timeline, .track-inspector') ||
      event.target.closest('input,textarea,select,[role=combobox],[contenteditable=true]') ||
      document.querySelector('[aria-modal=true], :popover-open')
    )
      return
    const row = item.value
    if (!row) return
    event.preventDefault()
    event.stopPropagation()
    const local = mix.playheadSec.value - row.startSec
    const ahead = (sec: number) => direction * (sec - local) > 0.001
    if (phrase) {
      const markers = phrases.value
      const hit =
        direction > 0
          ? markers.find((p) => ahead(p.start))
          : [...markers].reverse().find((p) => ahead(p.start))
      if (hit) select(row.track.id, hit)
    } else {
      const markers = buildMixtapeTrackCueMarkers({
        track: row.track,
        sourceDurationSec: mix.resolveTrackSourceDurationSeconds(row.track),
        pxPerSec: 1
      })
        .map((m) => m.localSec)
        .filter((s) => s < mix.resolveTrackDurationSeconds(row.track) && ahead(s))
      if (markers.length) {
        selection.value = undefined
        mix.transitionAudio.seek(
          row.startSec + (direction > 0 ? Math.min(...markers) : Math.max(...markers))
        )
      }
    }
  }
  return {
    overrides,
    selected,
    select,
    loopPhrase,
    listening,
    listen,
    canExtract,
    extract,
    copy,
    cut,
    duplicate,
    splice,
    keydown
  }
}
