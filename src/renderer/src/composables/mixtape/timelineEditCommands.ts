import { placeSampleAt, toggleSampleLink, sampleLinkTarget } from './mixtapeSampleLinks'
import { sampleClipLength, sampleSourceDuration } from './timelineSampleClips'
import { nextTick } from 'vue'
import { type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { useMixtape } from '../useMixtape'
import type { useTransitionAudition } from './useTransitionAudition'
import { fitTimelineProject } from './timelineRangeZoom'

const textField = 'input, textarea, [contenteditable=true], [role=combobox], select'
export function createTimelineEditCommands(
  mix: ReturnType<typeof useMixtape>,
  audition: ReturnType<typeof useTransitionAudition>,
  save: (clip: MixtapeSampleClip | null, id?: string) => Promise<boolean>,
  busy: () => boolean
) {
  function nativeTarget(target: EventTarget | null) {
    return (
      !(target instanceof Element) ||
      !!target.closest(textField) ||
      !!document.querySelector('[aria-modal="true"]')
    )
  }
  async function insertCopy(clip: MixtapeSampleClip, time: number, sourceStart: number) {
    const copy = { ...placeSampleAt(clip, time, sourceStart), id: crypto.randomUUID() }
    if (!(await save(copy))) return
    await nextTick()
    mix.timelineRootRef.value
      ?.querySelector<HTMLElement>(`[data-sample-id="${copy.id}"] .sample-clip__body`)
      ?.focus({ preventScroll: true })
  }
  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.altKey || nativeTarget(event.target))
      return
    const target = event.target as Element
    const key = event.key.toLowerCase()
    const modifier = event.metaKey || event.ctrlKey
    const sampleId = target.closest<HTMLElement>('[data-sample-id]')?.dataset.sampleId
    if (sampleId && !event.shiftKey && ((modifier && key === 'd') || (!modifier && key === 'l'))) {
      const clip = mix.sampleClips.clips.value.find((item) => item.id === sampleId)
      const source =
        clip && sampleLinkTarget(clip, mix.laneTracks.value.flat(), mix.resolveTrackDurationSeconds)
      if (!clip || (!source && (key === 'l' || !clip.externalSource))) return
      event.preventDefault()
      if (event.repeat || busy()) return
      if (key === 'l' && source) void save(toggleSampleLink(clip, source.startSec, source.track.id))
      else
        void insertCopy(
          clip,
          clip.startSec +
            sampleClipLength(
              clip,
              source ? sampleSourceDuration(source.track, mix.resolveTrackDurationSeconds, clip) : 0
            ),
          source?.startSec ?? 0
        )
      return
    }
    if (modifier) return
    if (target.closest('button,[role=slider],[role=button]')) return
    if ((key === ' ' || event.code === 'Space') && audition.session.value) {
      event.preventDefault()
      if (!event.repeat) audition.toggle()
    } else if (key === 'f' && !event.shiftKey) {
      event.preventDefault()
      if (!event.repeat) mix.handleToggleFollowPlayhead()
    } else if (key === '+' || key === '=' || key === '-') {
      event.preventDefault()
      mix.setZoomValue(mix.renderZoomLevel.value * (key === '-' ? 1 / 1.5 : 1.5))
      mix.applyRenderZoomImmediate()
    } else if (key === '0' && !event.shiftKey) {
      event.preventDefault()
      void fitTimelineProject(mix)
    }
  }
  return { keydown }
}
