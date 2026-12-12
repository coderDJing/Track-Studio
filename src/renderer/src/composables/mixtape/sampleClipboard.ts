import { nextTick, type Ref } from 'vue'
import { readMixtapeSampleClips, type ArrangementChanges } from '@shared/mixtapeSampleClips'
import type { useMixtape } from '../useMixtape'
import {
  placeSampleAt,
  sampleSourceStarts,
  sampleAnchorId,
  linkIncomingSample
} from './mixtapeSampleLinks'
import { masterClock } from './timelineBeatNavigation'

const format = 'application/x-track-studio-sample'

export function copyStudioRange(
  project: string,
  clip: ReturnType<typeof readMixtapeSampleClips>[number],
  event?: ClipboardEvent
) {
  if (!project) return false
  function write(copy: ClipboardEvent) {
    if (!copy.clipboardData) return false
    copy.clipboardData.setData(format, JSON.stringify({ project, clips: [clip] }))
    copy.preventDefault()
    return true
  }
  if (event) return write(event)
  // Chromium fires a trusted clipboard event synchronously for a user-initiated menu command.
  let copied = false
  const transfer = (copy: ClipboardEvent) => {
    copied = write(copy)
    if (copied) copy.stopImmediatePropagation()
  }
  document.addEventListener('copy', transfer, true)
  try {
    document.execCommand('copy')
  } finally {
    document.removeEventListener('copy', transfer, true)
  }
  return copied
}

export function createSampleClipboard(
  mix: ReturnType<typeof useMixtape>,
  selection: Ref<Set<string>>,
  position: () => boolean,
  lanes: () => ReadonlyMap<string, number>,
  busy: () => boolean,
  commit: (change: ArrangementChanges) => Promise<boolean>
) {
  async function clipboard(event: ClipboardEvent) {
    const data = event.clipboardData
    const target = event.target
    if (
      !data ||
      busy() ||
      !(target instanceof Element) ||
      event.defaultPrevented ||
      target.closest('input,textarea,[contenteditable=true],[role=combobox],select') ||
      document.querySelector('[aria-modal="true"]')
    )
      return
    const project = mix.mixtapePlaylistId.value
    if (!project) return
    const clock = masterClock()
    if (event.type === 'paste') {
      const raw = data.getData(format)
      if (!raw) return
      let payload: unknown
      try {
        payload = JSON.parse(raw)
      } catch {
        return
      }
      if (
        !payload ||
        typeof payload !== 'object' ||
        !('project' in payload) ||
        payload.project !== project
      )
        return
      // Earlier versions wrote a single clip.
      const originals = 'clips' in payload ? payload.clips : 'clip' in payload ? [payload.clip] : []
      if (!Array.isArray(originals)) return
      const clips = readMixtapeSampleClips(originals)
      if (!clips.length || clips.length !== originals.length) return
      const starts = sampleSourceStarts(mix.laneTracks.value.flat())
      if (clips.some((c) => !c.externalSource && !starts.has(c.trackId))) return
      const first = Math.min(...clips.map((c) => c.startSec))
      const at = mix.playheadSec.value
      const beats: unknown = 'beats' in payload ? payload.beats : null
      const hasBeats =
        Array.isArray(beats) &&
        beats.length === clips.length &&
        beats.every((b) => typeof b === 'number' && Number.isFinite(b) && b >= 0)
      const copies = clips.map((clip, i) => {
        const time =
          clock && hasBeats ? clock.timeAt(clock.beatAt(at) + beats[i]) : at + clip.startSec - first
        const copy = {
          ...placeSampleAt(clip, time, starts.get(sampleAnchorId(clip)) ?? 0),
          id: crypto.randomUUID()
        }
        return linkIncomingSample(
          copy,
          mix.laneTracks.value.flat(),
          mix.resolveTrackDurationSeconds
        )
      })
      event.preventDefault()
      if (
        !(await commit({
          positions: [],
          samples: copies.map((after) => ({ id: after.id, before: null, after }))
        }))
      )
        return
      await nextTick()
      if (mix.mixtapePlaylistId.value !== project) return
      if (position()) selection.value = new Set(copies.map((c) => 'sample:' + c.id))
      if (copies.length === 1) {
        mix.timelineRootRef.value
          ?.querySelector<HTMLElement>(`[data-sample-id="${copies[0].id}"] .sample-clip__body`)
          ?.focus({ preventScroll: true })
      } else mix.timelineRootRef.value?.focus({ preventScroll: true })
      return
    }
    const id = target.closest<HTMLElement>('[data-sample-id]')?.dataset.sampleId
    const selected = selection.value
    const useGroup =
      selected.size &&
      (position() || [...selected].every((key) => key.startsWith('sample:'))) &&
      (!id || selected.has('sample:' + id))
    const clips = mix.sampleClips.clips.value.filter((c) =>
      useGroup ? selected.has('sample:' + c.id) : c.id === id
    )
    if (!clips.length) return
    const first = Math.min(...clips.map((c) => c.startSec))
    data.setData(
      format,
      JSON.stringify({
        project,
        clips: clips.map((c) => ({ ...c, laneIndex: c.laneIndex ?? lanes().get(c.id) })),
        beats: clock && clips.map((c) => clock.beatAt(c.startSec) - clock.beatAt(first))
      })
    )
    event.preventDefault()
    if (event.type !== 'cut') return
    const ids = new Set(clips.map((c) => c.id))
    const raw = mix.sampleClips.rawClips.value.filter((c) => ids.has(c.id))
    if (raw.length !== clips.length) return
    if (
      await commit({
        positions: [],
        samples: raw.map((before) => ({ id: before.id, before, after: null }))
      })
    ) {
      selection.value = new Set(
        [...selected].filter((key) => !key.startsWith('sample:') || !ids.has(key.slice(7)))
      )
      mix.timelineRootRef.value?.focus({ preventScroll: true })
    }
  }
  return clipboard
}
